// ui-kit.js — componentes interactivos del sistema de diseño (F2).
//
// Sheet (bottom sheet con drag-to-dismiss + inercia), dialog (alertas y
// confirmaciones), toast y haptics. Reemplaza: los sheets ad-hoc
// duplicados en 3 tools, los diálogos de renombrar duplicados, y los
// alert()/confirm() nativos de JS (que en el WebView de Android dependen
// de que el WebChromeClient de wry los implemente -- si no, confirm()
// devuelve false SIN mostrar nada: "¿seguro que querés borrar?" se
// convertía en borrar sin preguntar).
//
// La física la hace GSAP (Draggable + InertiaPlugin): arrastrar un sheet
// hacia abajo pesa lo que tiene que pesar, y al soltar decide entre
// cerrar o volver a su lugar según distancia Y velocidad del gesto.
//
// Contrato: todo se expone en window._toolCtx desde main.js; las tools
// usan ctx.toast()/ctx.confirmDialog()/ctx.showSheet().

import { pushBack } from "./back.js";

const { invoke } = window.__TAURI__.core;

const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ── Haptics ────────────────────────────────────────────
// El comando Rust/Kotlin se agrega en F2c; hasta entonces (o si el
// dispositivo no vibra) esto es un no-op silencioso -- ningún call-site
// tiene que saber cuál de los dos casos es.
export function haptic(kind = "light") {
    try { invoke("haptic_feedback", { kind }).catch(() => {}); } catch (e) { /* no-op */ }
}

// ── Toast ──────────────────────────────────────────────
function toastStack() {
    let stack = document.getElementById("ui-toasts");
    if (!stack) {
        stack = document.createElement("div");
        stack.id = "ui-toasts";
        stack.className = "ui-toasts";
        stack.setAttribute("role", "status"); // los avisos se leen solos con TalkBack
        stack.setAttribute("aria-live", "polite");
        document.body.appendChild(stack);
    }
    return stack;
}

export function toast(message, { type = "", duration = 2400 } = {}) {
    const stack = toastStack();
    const el = document.createElement("div");
    el.className = "ui-toast" + (type ? ` ui-toast--${type}` : "");
    el.textContent = message;
    stack.appendChild(el);
    // Con reduced-motion: sin timeline (aparece y se va directo) -- no
    // depender de que el ticker de GSAP corra para limpiar el nodo.
    if (REDUCED_MOTION) {
        const t = setTimeout(() => el.remove(), duration);
        return () => { clearTimeout(t); el.remove(); };
    }
    const tl = gsap.timeline();
    tl.from(el, { y: 24, opacity: 0, duration: 0.32, ease: "back.out(1.4)" });
    tl.to(el, {
        y: 14, opacity: 0, duration: 0.22, ease: "power2.in", delay: Math.max(0.6, duration / 1000),
        onComplete: () => el.remove(),
    });
    return () => { tl.kill(); el.remove(); };
}

// ── Sheet (bottom sheet) ───────────────────────────────
// opts: { title, body: Node|string, actions: [{label, danger, onTap}],
//         items: [{label, icon, danger, onTap}], onClose }
// Devuelve { close() }.
export function showSheet({ title = "", body = null, actions = [], items = [], onClose = null } = {}) {
    const backdrop = document.createElement("div");
    backdrop.className = "ui-sheet-backdrop";
    const sheet = document.createElement("div");
    sheet.className = "ui-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", title || "Menú");

    const grab = document.createElement("div");
    grab.className = "ui-sheet-grab";
    sheet.appendChild(grab);

    if (title) {
        const h = document.createElement("div");
        h.className = "ui-sheet-header";
        h.textContent = title;
        sheet.appendChild(h);
    }

    if (body || items.length) {
        const bodyEl = document.createElement("div");
        bodyEl.className = "ui-sheet-body";
        if (body) bodyEl.appendChild(typeof body === "string" ? document.createTextNode(body) : body);
        for (const item of items) {
            const b = document.createElement("button");
            b.className = "ui-sheet-item" + (item.danger ? " ui-sheet-item--danger" : "");
            b.type = "button";
            if (item.icon) b.innerHTML = window.AlejoIcons ? window.AlejoIcons.glyph(item.icon, 20) : "";
            b.appendChild(document.createTextNode(item.label));
            b.onclick = () => { close(); item.onTap?.(); };
            bodyEl.appendChild(b);
        }
        sheet.appendChild(bodyEl);
    }

    if (actions.length) {
        const row = document.createElement("div");
        row.className = "ui-sheet-actions";
        for (const a of actions) {
            const b = document.createElement("button");
            b.className = "ui-btn ui-btn--block " + (a.danger ? "ui-btn--danger-tonal" : a.primary ? "ui-btn--primary" : "");
            b.type = "button";
            b.textContent = a.label;
            b.onclick = () => { close(); a.onTap?.(); };
            row.appendChild(b);
        }
        sheet.appendChild(row);
    }

    backdrop.appendChild(sheet);
    document.body.appendChild(backdrop);

    let closed = false;
    const releaseBack = pushBack(() => close(), { global: true });
    function close(viaDrag = false) {
        if (closed) return;
        closed = true;
        releaseBack();
        draggable?.kill();
        if (REDUCED_MOTION) { backdrop.remove(); onClose?.(); return; }
        const tl = gsap.timeline({ onComplete: () => { backdrop.remove(); onClose?.(); } });
        tl.to(sheet, { y: sheet.offsetHeight + 40, duration: viaDrag ? 0.22 : 0.3, ease: "power2.in" }, 0);
        tl.to(backdrop, { opacity: 0, duration: 0.25, ease: "power2.in" }, 0);
    }

    // Backdrop: tocar afuera cierra (el sheet en sí no propaga).
    backdrop.addEventListener("pointerdown", (e) => { if (e.target === backdrop) close(); });
    sheet.addEventListener("pointerdown", (e) => e.stopPropagation());

    // Drag-to-dismiss: SOLO por el grabber/header -- así nunca compite
    // con el scroll del body (patrón estándar; el gesto para "cerrar" es
    // explícito y el scroll queda 100% nativo). La decisión al soltar
    // combina POSICIÓN (pasó 1/3 de la altura) y VELOCIDAD (flick):
    // un flick corto hacia abajo también cierra, como en un sheet nativo.
    const dragZone = [grab, ...sheet.querySelectorAll(".ui-sheet-header")];
    let draggable = null;
    if (window.Draggable && !REDUCED_MOTION) {
        let t0 = 0, y0 = 0;
        draggable = window.Draggable.create(sheet, {
            type: "y",
            trigger: dragZone,
            bounds: { minY: 0, maxY: window.innerHeight },
            allowNativeTouchScrolling: false,
            onPress: function () { t0 = performance.now(); y0 = this.y; },
            onDragStart: () => { backdrop.style.transition = "none"; },
            onDrag: function () {
                const pct = Math.max(0, Math.min(1, this.y / (sheet.offsetHeight || 1)));
                backdrop.style.background = `rgba(0,0,0,${0.45 * (1 - pct)})`;
            },
            onDragEnd: function () {
                backdrop.style.transition = "";
                const dt = Math.max(1, performance.now() - t0);
                const velocity = ((this.y - y0) / dt) * 1000; // px/s hacia abajo
                const thrown = this.y > sheet.offsetHeight * 0.33 || velocity > 900;
                if (thrown) { close(true); return; }
                gsap.to(sheet, { y: 0, duration: 0.42, ease: "back.out(1.2)" });
                gsap.to(backdrop, { backgroundColor: "rgba(0,0,0,0.45)", duration: 0.25 });
            },
        })[0];
    }

    if (!REDUCED_MOTION) {
        gsap.fromTo(sheet, { y: "100%" }, { y: 0, duration: 0.48, ease: "power3.out" });
        gsap.fromTo(backdrop, { opacity: 0 }, { opacity: 1, duration: 0.3 });
    }

    // Foco al primer control (accesibilidad básica).
    requestAnimationFrame(() => {
        sheet.querySelector("button")?.focus?.({ preventScroll: true });
    });

    return { close, el: sheet };
}

// ── Dialog (alert / confirm) ───────────────────────────
// opts: { title, message, confirmLabel, cancelLabel, danger }
// Devuelve Promise<boolean> (true = confirmado).
export function confirmDialog({ title = "", message = "", confirmLabel = "Aceptar", cancelLabel = "Cancelar", danger = false } = {}) {
    return new Promise((resolve) => {
        const backdrop = document.createElement("div");
        backdrop.className = "ui-dialog-backdrop";
        const dialog = document.createElement("div");
        dialog.className = "ui-dialog";
        dialog.setAttribute("role", "alertdialog");
        dialog.setAttribute("aria-modal", "true");
        dialog.setAttribute("aria-label", title || message);

        if (title) {
            const t = document.createElement("div");
            t.className = "ui-dialog-title";
            t.textContent = title;
            dialog.appendChild(t);
        }
        if (message) {
            const m = document.createElement("div");
            m.className = "ui-dialog-msg";
            m.textContent = message;
            dialog.appendChild(m);
        }
        const row = document.createElement("div");
        row.className = "ui-dialog-actions";
        const ok = document.createElement("button");
        ok.className = "ui-btn " + (danger ? "ui-btn--danger" : "ui-btn--primary");
        ok.type = "button";
        ok.textContent = confirmLabel;
        // cancelLabel === null/"" = alerta simple (un solo botón).
        if (cancelLabel) {
            const cancel = document.createElement("button");
            cancel.className = "ui-btn";
            cancel.type = "button";
            cancel.textContent = cancelLabel;
            cancel.onclick = () => { haptic("light"); finish(false); };
            row.appendChild(cancel);
        }
        row.appendChild(ok);
        dialog.appendChild(row);
        backdrop.appendChild(dialog);
        document.body.appendChild(backdrop);

        let settled = false;
        const releaseBack = pushBack(() => finish(false), { global: true });
        function finish(value) {
            if (settled) return;
            settled = true;
            releaseBack();
            // Resuelve ya, no al final de la animación: quien llama tiene que
            // volver a registrar su "atrás" antes de que llegue otro toque.
            resolve(value);
            if (REDUCED_MOTION) { backdrop.remove(); return; }
            backdrop.style.pointerEvents = "none";
            const tl = gsap.timeline({ onComplete: () => backdrop.remove() });
            tl.to(dialog, { scale: 0.92, opacity: 0, duration: 0.18, ease: "power2.in" }, 0);
            tl.to(backdrop, { opacity: 0, duration: 0.2, ease: "power2.in" }, 0);
        }
        // (el onclick del botón cancelar se asigna donde se crea, arriba)
        ok.onclick = () => { haptic(danger ? "warning" : "light"); finish(true); };
        backdrop.addEventListener("pointerdown", (e) => { if (e.target === backdrop) finish(false); });
        dialog.addEventListener("pointerdown", (e) => e.stopPropagation());

        if (!REDUCED_MOTION) {
            gsap.fromTo(dialog, { scale: 0.88, opacity: 0, y: 14 }, { scale: 1, opacity: 1, y: 0, duration: 0.42, ease: "back.out(1.5)" });
            gsap.fromTo(backdrop, { opacity: 0 }, { opacity: 1, duration: 0.25 });
        }
        requestAnimationFrame(() => ok.focus?.({ preventScroll: true }));
    });
}

export function alertDialog({ title = "", message = "", okLabel = "Entendido" } = {}) {
    return confirmDialog({ title, message, confirmLabel: okLabel, cancelLabel: null }).then(() => undefined);
}

// Firma compatible con los call-sites que hoy usan confirm()/alert()
// nativos: confirmNative-style async pero con el diálogo del sistema.
export const ui = { haptic, toast, showSheet, confirmDialog, alertDialog };
