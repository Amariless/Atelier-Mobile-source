// ui.js — Escáner de Documentos (F4a).
//
// Captura: ML Kit Document Scanner (UI nativa) hace la detección de bordes,
// el recorte, la corrección de perspectiva y la multi-página -- ver
// MainActivity.launchDocumentScanner + ScanBridge.kt + scanner.rs.
//
// Acá: previsualización de páginas, FILTROS por página (original / escala
// de grises / blanco puro / nitidez con intensidad), reordenar, borrar y
// EXPORT a PDF multipágina (scanner_export_pdf arma el PDF en Rust con las
// páginas ya procesadas como JPEG).
//
// Filtros implementados en canvas 2D (getImageData/putImageData). El
// procesado corre a una resolución de display acotada (MAX_SIDE) para no
// arrastrar píxeles de 3000px por filtro; el export usa esa misma
// resolución.
const MAX_SIDE = 1600;

function applyFilterToCanvas(srcCanvas, filter, intensity) {
    const w = srcCanvas.width, h = srcCanvas.height;
    const ctx = srcCanvas.getContext("2d");
    if (filter === "original") return srcCanvas;
    const data = ctx.getImageData(0, 0, w, h);
    const px = data.data;

    if (filter === "grayscale") {
        for (let i = 0; i < px.length; i += 4) {
            const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
            px[i] = px[i + 1] = px[i + 2] = g;
        }
    } else if (filter === "blanco") {
        // "Blanco puro": gris + umbral suave. intensity 0..1 sube el umbral
        // (más agresivo) y aclara lo que queda debajo.
        const threshold = 120 + intensity * 80;
        const shadowScale = 0.35 + (1 - intensity) * 0.25;
        for (let i = 0; i < px.length; i += 4) {
            const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
            const v = g > threshold ? 255 : g * shadowScale;
            px[i] = px[i + 1] = px[i + 2] = v;
        }
    } else if (filter === "nitidez") {
        // Convolución sharpen 3x3, factor según intensity (0..1 -> 0..1).
        const factor = intensity;
        const k = [-1, -1, -1, -1, 9, -1, -1, -1, -1];
        const src = new Uint8ClampedArray(px);
        const w = data.width, h = data.height;
        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                for (let c = 0; c < 3; c++) {
                    let acc = 0;
                    for (let ky = -1; ky <= 1; ky++) {
                        for (let kx = -1; kx <= 1; kx++) {
                            const idx = ((y + ky) * w + (x + kx)) * 4 + c;
                            acc += src[idx] * k[(ky + 1) * 3 + (kx + 1)];
                        }
                    }
                    const oi = (y * w + x) * 4 + c;
                    const base = src[oi];
                    px[oi] = Math.max(0, Math.min(255, base + (acc - base) * factor));
                }
            }
        }
    }

    ctx.putImageData(data, 0, 0);
    return srcCanvas;
}

// ── Handler de share (F4): un documento/imagen compartido se puede
// escanear como página (se abre la tool y se añade a la cola).
ctx.registerShareHandler({
    id: "escanerodocs",
    label: "Escanear documento",
    icon: "doc",
    tool: "escanerodocs",
    match: (items) => items.some(i => (i.files || []).length > 0),
    onItems: () => { /* la tool al abrirse toma los archivos pendientes vía consumePendingShareItems */ },
});

let pendingShareFilesForScanner = [];

registerRenderer("escanerodocs", {
    render(tool, area) {
        const root = el("div", { className: "esc-root" });
        area.appendChild(root);

        const S = {
            pages: [],       // { path, name, canvas (procesado), imgSrc }
            filter: "original",
            intensity: 0.5,
            saved: true, // false = hay páginas sin exportar
            busy: false,
            exporting: false,
        };

        const FILTERS = [
            ["original", "Original"],
            ["grayscale", "Grises"],
            ["blanco", "Blanco puro"],
            ["nitidez", "Nitidez"],
        ];

        async function loadImageToCanvas(path) {
            const img = new Image();
            img.src = window.__TAURI__.core.convertFileSrc(path);
            await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
            const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
            const canvas = el("canvas");
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
            return { img, canvas };
        }

        async function addPages(paths) {
            for (const p of paths) {
                try {
                    const { img, canvas } = await loadImageToCanvas(p);
                    S.pages.push({ path: p, name: p.split("/").pop(), img, canvas });
                } catch (e) { /* página ilegible */ }
            }
            S.saved = false;
            reprocessAll();
            renderView();
        }

        // Reaplica el filtro actual sobre TODAS las páginas (el canvas
        // base se mantiene: se re-dibuja desde img cada vez).
        function reprocessAll() {
            for (const pg of S.pages) {
                const c = pg.canvas;
                c.getContext("2d").drawImage(pg.img, 0, 0, c.width, c.height);
                applyFilterToCanvas(c, S.filter, S.intensity);
            }
        }

        function setFilter(f, intensity) {
            S.filter = f;
            S.saved = false;
            S.intensity = intensity;
            reprocessAll();
            renderView();
        }

        // Si Android cierra la app mientras se escanea o antes de exportar, las
        // páginas (archivos que ML Kit dejó en la caché) siguen en disco pero la
        // lista en memoria se pierde. Se guarda qué páginas había y, al volver a
        // abrir la herramienta, se recuperan.
        const PENDING_KEY = "atelier-scan-pending";
        function persistPending() {
            try {
                if (!S.saved && S.pages.length) {
                    localStorage.setItem(PENDING_KEY, JSON.stringify({ paths: S.pages.map(p => p.path), filter: S.filter, intensity: S.intensity }));
                } else localStorage.removeItem(PENDING_KEY);
            } catch (e) { /* sin almacenamiento: se pierde solo la recuperación */ }
        }
        async function restorePending() {
            let saved = null;
            try { saved = JSON.parse(localStorage.getItem(PENDING_KEY) || "null"); } catch (e) {}
            const paths = saved && Array.isArray(saved.paths) ? [...saved.paths] : [];
            if (saved) {
                if (FILTERS.some(([key]) => key === saved.filter)) S.filter = saved.filter;
                if (typeof saved.intensity === "number") S.intensity = saved.intensity;
            }
            // Si Android cerró la app con el escáner abierto, el resultado quedó
            // esperando del lado nativo: se recoge una vez.
            try {
                const res = await invoke("scan_poll");
                if (res && res.ready && res.key === "scanner") paths.push(...(res.pages || []).filter(p => !paths.includes(p)));
            } catch (e) { /* sin puente nativo */ }
            if (!paths.length) return;
            await addPages(paths);
            if (S.pages.length) ctx.toast(`Recuperé ${S.pages.length} página(s) del escaneo anterior.`);
            else persistPending();
        }

        // ── Escaneo ────────────────────────────────────────────
        async function doScan() {
            if (S.busy) return;
            S.busy = true;
            renderView();
            try {
                await invoke("scan_start", { key: "scanner" });
                // Poll hasta 90s (el usuario navega la UI de ML Kit).
                let pages = null;
                for (let i = 0; i < 450; i++) {
                    await new Promise(r => setTimeout(r, 200));
                    const res = await invoke("scan_poll");
                    if (res && res.ready) { pages = res.pages || []; break; }
                }
                if (pages && pages.length) {
                    await addPages(pages);
                    ctx.haptic("success");
                }
            } catch (e) {
                ctx.toast(String(e), { type: "error" });
            }
            S.busy = false;
            renderView();
        }

        // ── Export PDF ─────────────────────────────────────────
        async function exportPdf() {
            if (S.exporting || !S.pages.length) return;
            if (!(await ensureFolder())) return;
            S.exporting = true;
            renderView();
            try {
                const pages = [];
                for (const pg of S.pages) {
                    const dataBase64 = await new Promise((res) => {
                        pg.canvas.toBlob(async (blob) => {
                            if (!blob) { res(""); return; }
                            const buf = await blob.arrayBuffer();
                            const bytes = new Uint8Array(buf);
                            let bin = "";
                            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
                            res(btoa(bin));
                        }, "image/jpeg", 0.85);
                    });
                    pages.push({ dataBase64, width: pg.canvas.width, height: pg.canvas.height });
                }
                const name = "escaneo_" + new Date().toLocaleDateString("sv");
                const path = await invoke("scanner_export_pdf", { name, pages });
                S.saved = true;
                ctx.haptic("success");
                ctx.toast("PDF guardado", { type: "success" });
                // Ofrecer abrir/compartir.
                ctx.showSheet({
                    title: "PDF guardado",
                    items: [
                        { label: "Abrir", icon: "doc", onTap: () => openPath(path) },
                        { label: "Listo", icon: "check", onTap: () => {} },
                    ],
                });
            } catch (e) {
                ctx.toast(String(e), { type: "error" });
            }
            S.exporting = false;
            renderView();
        }

        function openPath(path) {
            try {
                const opener = window.__TAURI__.opener || window.__TAURI__?.plugin?.opener;
                if (opener?.openPath) opener.openPath(path);
                else invoke("plugin:opener|open_path", { path });
            } catch (e) { ctx.toast(String(e), { type: "error" }); }
        }

        async function movePage(idx, dir) {
            const j = idx + dir;
            if (j < 0 || j >= S.pages.length) return;
            [S.pages[idx], S.pages[j]] = [S.pages[j], S.pages[idx]];
            S.saved = false;
            renderView();
        }

        async function removePage(idx) {
            const ok = await ctx.confirmDialog({ message: `¿Quitar la página ${idx + 1}?`, confirmLabel: "Quitar", danger: true });
            if (!ok) return;
            S.pages.splice(idx, 1);
            S.saved = false;
            renderView();
        }

        async function ensureFolder() {
            const cfg = await invoke("scanner_get_config");
            if (cfg && cfg.folder) return true;
            const path = await ctx.pickFolder("scanner");
            if (!path) return false;
            await invoke("scanner_set_config", { folder: path });
            return true;
        }

        function renderPage(pg, idx) {
            const card = el("div", { className: "esc-page" });
            const head = el("div", { className: "esc-page-head" });
            head.appendChild(el("span", { className: "esc-page-num", textContent: `Página ${idx + 1}` }));
            head.appendChild(el("span", { className: "esc-page-spacer" }));
            const up = el("button", { className: "ui-btn ui-btn--sm", textContent: "↑", ariaLabel: "Mover arriba" });
            up.onclick = () => movePage(idx, -1);
            const down = el("button", { className: "ui-btn ui-btn--sm", textContent: "↓", ariaLabel: "Mover abajo" });
            down.onclick = () => movePage(idx, 1);
            const del = el("button", { className: "ui-btn ui-btn--sm ui-btn--danger-tonal", innerHTML: window.AlejoIcons.glyph("trash", 14), ariaLabel: "Quitar página" });
            del.onclick = () => removePage(idx);
            head.append(up, down, del);
            card.appendChild(head);

            const img = el("img", { alt: `Página ${idx + 1}` });
            img.src = pg.canvas.toDataURL("image/jpeg", 0.9);
            card.appendChild(img);
            return card;
        }

        // Las páginas viven solo en memoria: salir sin exportar las pierde.
        async function leaveWithPages() {
            const ok = await ctx.confirmDialog({ title: "Descartar escaneo", message: `Hay ${S.pages.length} página(s) sin exportar a PDF.`, confirmLabel: "Descartar", cancelLabel: "Seguir", danger: true });
            if (!ok) { renderView(); return; }
            S.pages = [];
            persistPending();
            history.back();
        }

        function renderView() {
            root.innerHTML = "";
            persistPending();
            ctx.syncBack(root, "escaner:paginas", !S.saved && S.pages.length > 0, leaveWithPages);
            const scanBtn = el("button", { className: "ui-btn ui-btn--primary ui-btn--block", textContent: S.busy ? "Escaneando..." : "Escanear documento" });
            scanBtn.disabled = S.busy;
            scanBtn.onclick = doScan;
            root.appendChild(scanBtn);

            if (!S.pages.length) {
                const empty = el("div", { className: "ui-empty" });
                empty.appendChild(el("div", { textContent: "Todavía no escaneaste nada." }));
                empty.appendChild(el("p", { className: "esc-note", textContent: "ML Kit detecta los bordes, endereza la hoja y te deja sacar varias páginas de una." }));
                root.appendChild(empty);
                return;
            }

            // Filtros globales.
            const filters = el("div", { className: "esc-filters" });
            filters.appendChild(el("div", { className: "esc-filter-label", textContent: "Filtro" }));
            const chips = el("div", { className: "esc-chips" });
            FILTERS.forEach(([key, label]) => {
                const chip = el("button", { className: "ui-chip" + (S.filter === key ? " ui-chip--active" : ""), textContent: label });
                chip.onclick = () => setFilter(key, S.intensity);
                chips.appendChild(chip);
            });
            filters.appendChild(chips);
            if (S.filter !== "original") {
                const label = el("div", { className: "esc-filter-label", textContent: `Intensidad (${Math.round(S.intensity * 100)}%)` });
                const slider = el("input", { type: "range", min: "0", max: "1", step: "0.05", value: String(S.intensity), ariaLabel: "Intensidad" });
                slider.oninput = (e) => { label.textContent = `Intensidad (${Math.round(e.target.value * 100)}%)`; };
                // Re-renderizar recrea el slider: solo al soltar.
                slider.onchange = (e) => setFilter(S.filter, parseFloat(e.target.value));
                filters.append(label, slider);
            }
            root.appendChild(filters);

            const pages = el("div", { className: "esc-pages" });
            S.pages.forEach((pg, i) => pages.appendChild(renderPage(pg, i)));
            root.appendChild(pages);

            const exportBtn = el("button", { className: "ui-btn ui-btn--primary ui-btn--block", textContent: S.exporting ? "Exportando..." : "Exportar PDF" });
            exportBtn.disabled = S.exporting;
            exportBtn.onclick = exportPdf;
            root.appendChild(exportBtn);
        }

        (async () => {
            // Archivos compartidos pendientes (handler de share de arriba):
            // se procesan como páginas al abrir la tool.
            const files = (ctx.consumePendingShareItems?.() || [])
                .flatMap(i => i.files || [])
                .filter(f => /\.(png|jpe?g|webp)$/i.test(f));
            if (files.length) await addPages(files);
            else await restorePending();
            renderView();
        })();
    },
    onOutput() {},
    onDone() {},
});
