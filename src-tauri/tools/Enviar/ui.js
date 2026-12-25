// ui.js — Enviar a la PC (F4c).
//
// Sin servidor: escribe archivos en una carpeta que Syncthing ya
// sincroniza con la PC (ver push.rs). Tres caminos de entrada:
//  1. Compartir desde otra app -> el selector global del shell llama al
//     handler registrado acá abajo (to_pc/ directo, con toast, 0 toques
//     extra).
//  2. Escribir/pegar un texto o link en la pestaña "Enviar".
//  3. Tocar una foto elegida con el picker nativo de carpetas/archivos.
// La pestaña "Recibidos" lista from_pc/ (lo que sueltes en la PC).
//
// Nombres fechados legibles en la PC: env_2026-10-02_14-30-12_titulo.ext
registerRenderer("enviar", {
    render(tool, area) {
        const root = el("div", { className: "ep-root" });
        area.appendChild(root);

        const S = {
            tab: "send",       // send | inbox
            config: null,      // { folder, deviceName }
            sent: [],
            received: [],
            draft: "",
            busy: false,
        };

        function fmtWhen(ms) {
            const d = new Date(ms);
            return d.toLocaleDateString() + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        }
        function fmtBytes(n) {
            if (!n && n !== 0) return "";
            const units = ["B", "KB", "MB", "GB"];
            let i = 0, v = n;
            while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
            return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
        }
        function isImage(name) { return /\.(png|jpe?g|webp|gif)$/i.test(name || ""); }
        function stampName(base) {
            const d = new Date();
            const p = (n) => String(n).padStart(2, "0");
            const ts = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
            return base ? `env_${ts}_${base}` : `env_${ts}`;
        }

        // ── Envío (compartido por las 3 entradas) ──────────────
        async function sendText(text, sourceApp = "") {
            const name = stampName(text.replace(/^https?:\/\//, "").split(/[\s/?#]/)[0]?.slice(0, 40));
            const fileName = await invoke("push_send_text", { name, text: String(text).trim(), sourceApp });
            return fileName;
        }
        async function sendFiles(paths, label = "") {
            const names = [];
            for (const p of paths) {
                const base = p.split("/").pop() || "";
                names.push(await invoke("push_send_file", { srcPath: p, name: stampName(label || base) }));
            }
            return names;
        }

        // ── Gate de configuración ──────────────────────────────
        function renderGate() {
            root.innerHTML = "";
            const gate = el("div", { className: "ui-gate" });
            gate.appendChild(el("p", {
                textContent: "Elegí la carpeta que Syncthing sincroniza con tu PC (por ejemplo, Compartida). " +
                    "Los envíos van a to_pc/ y lo que copies en from_pc/ en la PC aparece en Recibidos.",
            }));
            const pick = el("button", { className: "ui-btn ui-btn--primary", textContent: "Elegir carpeta" });
            pick.onclick = async () => {
                const path = await ctx.pickFolder("push");
                if (!path) return;
                await invoke("push_set_config", { folder: path, deviceName: S.config?.deviceName || "teléfono" });
                await loadConfig();
                renderView();
            };
            gate.appendChild(pick);
            root.appendChild(gate);
        }

        // ── Lista de enviados / recibidos ──────────────────────
        function renderItem(f, kind) {
            const row = el("div", { className: "ep-item" });
            if (isImage(f.name)) {
                const img = el("img", { className: "ep-item-thumb", alt: "" });
                img.src = window.__TAURI__.core.convertFileSrc(f.path);
                img.onerror = () => { img.replaceWith(el("div", { className: "ep-item-thumb", textContent: "IMG" })); };
                row.appendChild(img);
            } else {
                row.appendChild(el("div", { className: "ep-item-thumb", innerHTML: window.AlejoIcons.glyph("doc", 18) }));
            }
            const info = el("div", { className: "ep-item-info" });
            info.append(
                el("div", { className: "ep-item-name", textContent: f.name }),
                el("div", { className: "ep-item-sub", textContent: `${fmtBytes(f.sizeBytes)} · ${fmtWhen(f.modifiedAt)}` })
            );
            row.appendChild(info);

            const actions = el("div", { className: "ep-item-actions" });
            const openBtn = el("button", { className: "ui-btn ui-btn--sm", textContent: "Abrir" });
            openBtn.onclick = async () => {
                try {
                    const opener = window.__TAURI__.opener || window.__TAURI__?.plugin?.opener;
                    if (opener?.openPath) await opener.openPath(f.path);
                    else await invoke("plugin:opener|open_path", { path: f.path });
                } catch (e) { ctx.toast(String(e), { type: "error" }); }
            };
            actions.appendChild(openBtn);
            if (kind === "received") {
                const del = el("button", { className: "ui-btn ui-btn--sm ui-btn--danger-tonal", textContent: "Borrar" });
                del.onclick = async () => {
                    const ok = await ctx.confirmDialog({ message: `¿Borrar "${f.name}"?`, confirmLabel: "Borrar", danger: true });
                    if (!ok) return;
                    try { await invoke("push_delete_received", { name: f.name }); } catch (e) { ctx.toast(String(e), { type: "error" }); }
                    await loadLists();
                    renderView();
                };
                actions.appendChild(del);
            }
            row.appendChild(actions);
            return row;
        }

        function renderList(container, list, emptyMsg, kind) {
            if (!list.length) {
                container.appendChild(el("div", { className: "ui-empty", textContent: emptyMsg }));
                return;
            }
            const wrap = el("div", { className: "ep-list" });
            list.forEach(f => wrap.appendChild(renderItem(f, kind)));
            container.appendChild(wrap);
            // F2d: las listas animan altas/bajas solas.
            if (window.autoAnimate) window.autoAnimate(wrap);
        }

        // ── Pestañas ───────────────────────────────────────────
        function renderTabs() {
            const seg = el("div", { className: "ui-seg" });
            [["send", "Enviar"], ["inbox", "Recibidos"]].forEach(([key, label]) => {
                const b = el("button", {
                    className: "ui-seg-btn" + (S.tab === key ? " ui-seg-btn--active" : ""),
                    type: "button",
                    textContent: label,
                });
                b.onclick = async () => {
                    S.tab = key;
                    await loadLists();
                    renderView();
                };
                seg.appendChild(b);
            });
            return seg;
        }

        // ── Vista principal ────────────────────────────────────
        function renderView() {
            root.innerHTML = "";
            if (!S.config || !S.config.folder) { renderGate(); return; }
            root.appendChild(renderTabs());

            if (S.tab === "send") {
                const row = el("div", { className: "ep-row" });
                const inp = el("input", { type: "text", placeholder: "Texto o link...", value: S.draft });
                inp.oninput = (e) => { S.draft = e.target.value; };
                inp.onkeydown = (e) => { if (e.key === "Enter") doSend(); };
                const btn = el("button", { className: "ui-btn ui-btn--primary ep-send-btn", textContent: "Enviar" });
                btn.onclick = doSend;
                row.append(inp, btn);
                root.appendChild(row);

                const hint = el("p", { className: "ep-hint", textContent: "También podés COMPARTIR cualquier cosa desde otra app y elegir \"Enviar a la PC\"." });
                root.appendChild(hint);

                const sentTitle = el("div", { className: "ep-item-sub", textContent: "Enviados recientes" });
                root.appendChild(sentTitle);
                renderList(root, S.sent.slice(0, 12), "Todavía no enviaste nada.", "sent");
            } else {
                const refresh = el("button", { className: "ui-btn ui-btn--sm", textContent: "↻ Actualizar" });
                refresh.onclick = async () => { await loadLists(); renderView(); };
                root.appendChild(refresh);
                const hint = el("p", { className: "ep-hint", textContent: `Lo que aparezca en from_pc/ de la carpeta en la PC (${S.config.folder}) se lista acá.` });
                root.appendChild(hint);
                renderList(root, S.received, "No hay nada recibido todavía.", "received");
            }
        }

        async function doSend() {
            const text = S.draft.trim();
            if (!text || S.busy) return;
            S.busy = true;
            try {
                await sendText(text, "");
                ctx.haptic("light");
                ctx.toast("Enviado a la PC", { type: "success" });
                S.draft = "";
            } catch (e) {
                ctx.toast(String(e), { type: "error" });
            }
            S.busy = false;
            await loadLists();
            renderView();
        }

        async function loadConfig() {
            try { S.config = await invoke("push_get_config"); } catch (e) { S.config = null; }
        }
        async function loadLists() {
            if (!S.config || !S.config.folder) return;
            try { S.sent = await invoke("push_list_sent"); } catch (e) { S.sent = []; }
            try { S.received = await invoke("push_list_received"); } catch (e) { S.received = []; }
        }

        (async () => {
            await loadConfig();
            await loadLists();
            renderView();
        })();

        // Refresco de recibidos al volver a la app (Syncthing deja caer
        // lo nuevo de fondo) -- con guard de visibilidad del contenedor.
        const onVis = () => { if (document.visibilityState === "visible" && area.style.display !== "none") { loadLists().then(renderView); } };
        document.addEventListener("visibilitychange", onVis);
        this.__epOnLeave = () => document.removeEventListener("visibilitychange", onVis);
    },
    onLeave() { try { this.__epOnLeave?.(); } catch (e) {} },
    onOutput() {},
    onDone() {},
});

// ── Handler de share (F4): compartir desde cualquier app ──────────
// Match SIEMPRE (cualquier contenido sirve para mandar a la PC) -- si
// además hay un link, el sheet también ofrecerá "Descargar música"
// (registrado por esa tool) y "Leer después".
ctx.registerShareHandler({
    id: "enviar",
    label: "Enviar a la PC",
    icon: "arrowUp",
    tool: "enviar",
    match: () => true,
    onItems: async (items) => {
        const cfg = await invoke("push_get_config");
        if (!cfg || !cfg.folder) {
            ctx.toast("Configurá la carpeta en Enviar a la PC", { type: "error" });
            return;
        }
        let sent = 0;
        let fallo = null;
        const d = new Date();
        const p = (n) => String(n).padStart(2, "0");
        const ts = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
        for (const item of items) {
            for (const file of item.files || []) {
                const base = file.split("/").pop() || "";
                try { await invoke("push_send_file", { srcPath: file, name: `env_${ts}_${base}` }); sent++; } catch (e) { fallo = e; }
            }
            const text = (item.text || "").trim();
            if (text) {
                const slug = text.replace(/^https?:\/\//, "").split(/[\s/?#]/)[0]?.slice(0, 40);
                try { await invoke("push_send_text", { name: `env_${ts}_${slug}`, text, sourceApp: item.app || "" }); sent++; } catch (e) { fallo = e; }
            }
        }
        if (sent > 0) ctx.toast(sent === 1 ? "Enviado a la PC" : `${sent} cosas enviadas a la PC`, { type: "success" });
        // Los items ya salieron de la cola de shares: si algo no se pudo
        // guardar (disco lleno, carpeta sin permiso), hay que decirlo.
        if (fallo !== null) ctx.toast(`No se pudo enviar a la PC: ${fallo?.message || fallo}`, { type: "error", duration: 6000 });
    },
});
