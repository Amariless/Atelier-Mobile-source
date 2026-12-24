// ui.js — Lector de Documentos (mobile): PDF + Libros (EPUB) fusionados.
//
// Antes eran 2 herramientas separadas (Lector de PDF / Lector de Libros,
// ver su historial) -- el usuario pidió fusionarlas en una sola con 2
// pestañas (mismo patrón que el escritorio usa para familias de
// herramientas relacionadas) y de paso rehacer el lector entero:
//   - Miniatura de la primera página (o la última leída) en la lista.
//   - Menú contextual por archivo (mantener presionado, o el botón "⋮"):
//     renombrar / borrar / propiedades.
//   - Lector a pantalla completa: la barra de arriba de la app se oculta
//     (ver ctx.setChromeHidden en main.js) y el lector muestra su propia
//     barra flotante que aparece/desaparece con un toque en el contenido.
//   - SIN botones de anterior/siguiente -- cambiar de página es scrollear
//     con el dedo, nada más. Para PDF hay 2 controles (íconos, ver
//     lector-icons.js -- bajados de internet a pedido del usuario):
//     orientación (vertical/horizontal) y modo (paginado/scroll continuo).
//   - Zoom por doble toque sobre la página (ver attachDoubleTapZoom).
//   - Carga de páginas "ventaneada": no se renderizan las 300 páginas de
//     un PDF de una -- solo la visible + un margen chico alrededor (ver
//     IntersectionObserver en openPdfReader), y las que quedan lejos se
//     liberan de nuevo a placeholder para no acumular memoria. Esto es la
//     parte de "la carga de página es lenta, optimizala" del pedido.
//
// La carpeta de cada pestaña se configura en Configuración (selector de
// carpeta nativo, ver Settings/ui.js) -- esta herramienta ya NO tiene su
// propio campo de texto para editarla, solo la muestra.
//
// Estado a nivel de módulo (no local a render()) -- mismo motivo que los
// lectores viejos: onLeave necesita poder cerrar la sesión abierta y
// devolver la app-bar aunque el usuario salga con la flecha de "volver".
let S = null;
// A diferencia del resto del estado (que vive en S y se reinicia cada vez
// que render() corre de nuevo), esto necesita sobrevivir esa reinicialización:
// checkDeepLink() puede correr y dejar acá una URI pendiente ANTES de que
// selectTool() dispare render() (que pisa S entero con un objeto nuevo) --
// si esto viviera en S, se perdería al toque en ese mismo pisado.
let pendingPdfUriFromDeepLink = null;

// NUEVO (auditoría -- hallazgo CRÍTICO #1): el XHTML de un capítulo de
// .epub viene de un archivo que el usuario importa (descargado, recibido
// por "Abrir con...", sincronizado por Syncthing) -- no es contenido de
// confianza. Antes se insertaba tal cual vía innerHTML, así que un epub
// armado a mano con <script>/onerror=/javascript: se ejecutaba directo en
// este WebView (que tiene invoke() disponible). Se limpia con el propio
// parser del navegador (más robusto que regex sobre el string) antes de
// insertarlo: se remueven los tags peligrosos enteros, todos los
// atributos "on*" (onerror, onclick, ...) de cualquier tag, y cualquier
// href/src que arranque con "javascript:".
//
// NUEVO (auditoría #2 -- bypass mXSS por <noscript>): faltaba quitar
// <noscript>. DOMParser (sin scripting) parsea su contenido como markup
// normal, pero al re-serializar con doc.body.innerHTML un atributo tipo
// title="</noscript><img src=x onerror=...>" sale con los < sin escapar
// (el serializador HTML solo escapa &, nbsp y ") -- y al asignar ESE
// string vía innerHTML al documento VIVO (con scripting), el </noscript>
// cierra el elemento de verdad y el <img onerror> se convierte en nodo
// real. Es el mismo vector que cubre NOSCRIPT_RE del lado Rust (epub.rs).
function sanitizeChapterHtml(html) {
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    doc.querySelectorAll("script, noscript, iframe, object, embed, link, meta, base, form").forEach(node => node.remove());
    doc.querySelectorAll("*").forEach(node => {
        for (const attr of Array.from(node.attributes)) {
            const name = attr.name.toLowerCase();
            const value = attr.value.trim().toLowerCase();
            if (name.startsWith("on") || ((name === "href" || name === "src" || name === "xlink:href") && value.startsWith("javascript:"))) {
                node.removeAttribute(attr.name);
            }
        }
    });
    return doc.body.innerHTML;
}

registerRenderer("lectordocs", {
    render(tool, area) {
        const root = el("div", { className: "ld-root" });
        area.appendChild(root);

        S = {
            tab: "pdf", // pdf | books
            pdf: { folder: "", files: [], loading: false, error: "", hasStorageAccess: null },
            books: { folder: "", files: [], loading: false, error: "", hasStorageAccess: null, fontSize: 18 },
            view: "list", // list | reader
            reader: null,
            openingReader: false, // evita que un doble-tap sobre una fila abra 2 sesiones en paralelo
            menu: null,          // { format, file } -- hoja de acciones abierta
            renameDialog: null,  // { format, file }
            propsDialog: null,   // { format, file }
        };

        const thumbEls = {}; // path -> nodo .ld-item-thumb (para actualizar sin re-renderizar toda la lista)

        function fmtBytes(n) {
            if (!n && n !== 0) return "";
            const units = ["B", "KB", "MB", "GB"];
            let i = 0, v = n;
            while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
            return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
        }
        function fmtDate(ms) {
            if (!ms) return "";
            return new Date(ms).toLocaleDateString([], { day: "2-digit", month: "2-digit", year: "numeric" });
        }

        // ── Gesto de "mantener presionado" (equivalente táctil de
        // click-derecho, pedido del usuario) -- el botón "⋮" de cada fila
        // hace lo mismo con un toque normal, así el menú siempre es
        // alcanzable aunque el usuario no descubra el long-press. ──
        function attachLongPress(elm, onLongPress) {
            let timer = null, startX = 0, startY = 0, moved = false, fired = false;
            elm.addEventListener("pointerdown", (e) => {
                moved = false; fired = false; startX = e.clientX; startY = e.clientY;
                timer = setTimeout(() => { if (!moved) { fired = true; onLongPress(); } }, 480);
            });
            const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
            elm.addEventListener("pointermove", (e) => {
                if (Math.hypot(e.clientX - startX, e.clientY - startY) > 12) { moved = true; cancel(); }
            });
            elm.addEventListener("pointerup", cancel);
            elm.addEventListener("pointercancel", cancel);
            // Si el long-press ya disparó el menú, el "click" que el
            // navegador dispara igual al soltar el dedo NO debe además
            // abrir el lector (row.onclick) -- se intercepta en fase de
            // captura, así corre antes sin importar el orden en que se
            // hayan registrado los handlers.
            elm.addEventListener("click", (e) => {
                if (fired) { e.stopPropagation(); e.preventDefault(); fired = false; }
            }, true);
        }

        // ── Carga de datos por pestaña ──
        async function ensureStorageAccess(bucket) {
            try { bucket.hasStorageAccess = await invoke("sync_check_storage_permission"); }
            catch { bucket.hasStorageAccess = false; }
        }

        async function loadPdfList() {
            const b = S.pdf;
            b.loading = true; b.error = ""; renderView();
            try { const cfg = await invoke("pdf_get_config"); b.folder = cfg.folder; } catch (e) { /* keep previous */ }
            await ensureStorageAccess(b);
            if (b.hasStorageAccess) {
                try { b.files = await invoke("pdf_list_folder", { folder: b.folder }); }
                catch (e) { b.error = String(e); b.files = []; }
            }
            b.loading = false;
            renderView();
            if (S.tab === "pdf") loadThumbnailsSequentially("pdf", b.files);
        }

        async function loadBooksList() {
            const b = S.books;
            b.loading = true; b.error = ""; renderView();
            try { const cfg = await invoke("book_get_config"); b.folder = cfg.folder; b.fontSize = cfg.fontSize; } catch (e) { /* keep previous */ }
            await ensureStorageAccess(b);
            if (b.hasStorageAccess) {
                try {
                    b.files = await invoke("book_list_folder", { folder: b.folder });
                    // NUEVO (pedido del usuario -- marcar un libro como
                    // "Estoy leyendo" para verlo primero en la lista): el
                    // progreso guardado (book_get_progress) ya se pedía por
                    // archivo para otras cosas en otras herramientas -- acá
                    // se pide en paralelo (no son muchos archivos, y es una
                    // simple lectura de JSON, no algo pesado como una
                    // miniatura) solo para saber cuál está marcado.
                    await Promise.all(b.files.map(async (f) => {
                        try { const prog = await invoke("book_get_progress", { path: f.path }); f.currentlyReading = !!prog?.currentlyReading; }
                        catch (e) { f.currentlyReading = false; }
                    }));
                    b.files.sort((a, c) => (c.currentlyReading ? 1 : 0) - (a.currentlyReading ? 1 : 0));
                } catch (e) { b.error = String(e); b.files = []; }
            }
            b.loading = false;
            renderView();
            if (S.tab === "books") loadThumbnailsSequentially("books", b.files);
        }

        async function toggleCurrentlyReading(file) {
            closeFileMenu();
            const next = !file.currentlyReading;
            try { await invoke("book_set_currently_reading", { path: file.path, value: next }); }
            catch (e) { alert("No se pudo actualizar: " + e); return; }
            await loadBooksList();
        }

        // Miniaturas: una por vez (no en paralelo -- evita saturar el
        // puente JNI de golpe con decenas de renders si la carpeta tiene
        // muchos archivos) y parcheadas directo en el DOM ya existente
        // (thumbEls[path]) en vez de volver a dibujar toda la lista por
        // cada una -- eso sí sería el tipo de re-render destructivo que ya
        // causó bugs de foco en otras herramientas (ver sliders). El
        // resultado queda cacheado en el propio objeto del archivo
        // (f._thumbHtml) -- volver a esta pestaña más tarde (o cambiar de
        // pestaña y volver) pinta la miniatura de una sin tener que volver
        // a pedirla.
        async function loadThumbnailsSequentially(format, files) {
            for (const f of files) {
                if (S.tab !== format || S.view !== "list") return; // el usuario ya se fue de acá
                if (f._thumbHtml) continue; // ya se cargó antes
                const target = thumbEls[f.path];
                if (!target) continue;
                try {
                    if (format === "pdf") {
                        const prog = await invoke("pdf_get_progress", { path: f.path }).catch(() => null);
                        const pageIndex = prog?.pageIndex || 0;
                        const png = await invoke("pdf_get_thumbnail", { path: f.path, pageIndex, maxWidth: 160 });
                        f._thumbHtml = `<img class="ld-item-thumb-img" src="data:image/png;base64,${png}">`;
                    } else {
                        const preview = await invoke("book_get_preview", { path: f.path });
                        const safe = (preview.snippet || "").replace(/[<>&]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]));
                        f._thumbHtml = `<div class="ld-item-thumb-text">${safe}</div>`;
                    }
                    if (S.tab === format && S.view === "list" && thumbEls[f.path]) thumbEls[f.path].innerHTML = f._thumbHtml;
                } catch (e) { /* sin miniatura, se queda con el ícono genérico -- no es grave */ }
            }
        }

        // ── Menú de archivo (renombrar / borrar / propiedades) ──
        function openFileMenu(format, file) { S.menu = { format, file }; renderView(); }
        function closeFileMenu() { S.menu = null; renderView(); }

        async function deleteFile(format, file) {
            closeFileMenu();
            const ok = await ctx.confirmDialog({
                title: "Borrar archivo",
                message: `¿Borrar "${file.name}"? Esta acción no se puede deshacer.`,
                confirmLabel: "Borrar",
                danger: true,
            });
            if (!ok) return;
            try {
                await invoke(format === "pdf" ? "pdf_delete_file" : "book_delete_file", { path: file.path });
            } catch (e) { alert("No se pudo borrar: " + e); return; }
            if (format === "pdf") await loadPdfList(); else await loadBooksList();
        }

        function openRenameDialog(format, file) { S.menu = null; S.renameDialog = { format, file }; renderView(); }
        async function submitRename(inputEl) {
            const { format, file } = S.renameDialog;
            const newName = inputEl.value.trim();
            S.renameDialog = null;
            if (!newName || newName === file.name) { renderView(); return; }
            try {
                await invoke(format === "pdf" ? "pdf_rename_file" : "book_rename_file", { path: file.path, newName });
            } catch (e) { alert("No se pudo renombrar: " + e); }
            if (format === "pdf") await loadPdfList(); else await loadBooksList();
        }

        function openPropsDialog(format, file) { S.menu = null; S.propsDialog = { format, file }; renderView(); }

        function renderSheetAndDialogs() {
            if (S.menu) {
                const { format, file } = S.menu;
                const overlay = el("div", { className: "ld-overlay" });
                overlay.onclick = (e) => { if (e.target === overlay) closeFileMenu(); };
                const sheet = el("div", { className: "ld-sheet" });
                sheet.appendChild(el("div", { className: "ld-sheet-title", textContent: file.name }));
                // NUEVO (pedido del usuario, solo aplica a Libros -- un PDF
                // no tiene este concepto): marcar/desmarcar "Estoy leyendo".
                if (format === "books") {
                    const readingBtn = el("button", { className: "ld-sheet-btn", textContent: file.currentlyReading ? "Ya no lo estoy leyendo" : "Marcar como que estoy leyendo" });
                    readingBtn.onclick = () => toggleCurrentlyReading(file);
                    sheet.appendChild(readingBtn);
                }
                const renameBtn = el("button", { className: "ld-sheet-btn", textContent: "Renombrar" });
                renameBtn.onclick = () => openRenameDialog(format, file);
                const propsBtn = el("button", { className: "ld-sheet-btn", textContent: "Propiedades" });
                propsBtn.onclick = () => openPropsDialog(format, file);
                const deleteBtn = el("button", { className: "ld-sheet-btn ld-sheet-btn--danger", textContent: "Borrar" });
                deleteBtn.onclick = () => deleteFile(format, file);
                const cancelBtn = el("button", { className: "ld-sheet-btn ld-sheet-cancel", textContent: "Cancelar" });
                cancelBtn.onclick = closeFileMenu;
                sheet.append(renameBtn, propsBtn, deleteBtn, cancelBtn);
                overlay.appendChild(sheet);
                root.appendChild(overlay);
            }

            if (S.renameDialog) {
                const { file } = S.renameDialog;
                const overlay = el("div", { className: "ld-overlay" });
                const dialog = el("div", { className: "ld-dialog" });
                dialog.appendChild(el("div", { className: "ld-dialog-title", textContent: "Renombrar" }));
                const inp = el("input", { type: "text", className: "ld-dialog-input", value: file.name, ariaLabel: "Nombre" });
                dialog.appendChild(inp);
                const actions = el("div", { className: "ld-dialog-actions" });
                const saveBtn = el("button", { className: "primary", textContent: "Guardar" });
                saveBtn.onclick = () => submitRename(inp);
                const cancelBtn = el("button", { textContent: "Cancelar" });
                cancelBtn.onclick = () => { S.renameDialog = null; renderView(); };
                actions.append(saveBtn, cancelBtn);
                dialog.appendChild(actions);
                overlay.appendChild(dialog);
                root.appendChild(overlay);
                setTimeout(() => { inp.focus(); inp.select(); }, 0);
            }

            if (S.propsDialog) {
                const { file } = S.propsDialog;
                const overlay = el("div", { className: "ld-overlay" });
                overlay.onclick = (e) => { if (e.target === overlay) { S.propsDialog = null; renderView(); } };
                const dialog = el("div", { className: "ld-dialog" });
                dialog.appendChild(el("div", { className: "ld-dialog-title", textContent: "Propiedades" }));
                const rows = [
                    ["Nombre", file.name],
                    ["Tamaño", fmtBytes(file.sizeBytes)],
                    ["Modificado", fmtDate(file.modifiedAt)],
                    ["Ruta", file.path],
                ];
                rows.forEach(([label, value]) => {
                    const row = el("div", { className: "ld-props-row" });
                    row.appendChild(el("div", { className: "ld-props-label", textContent: label }));
                    row.appendChild(el("div", { className: "ld-props-value", textContent: value || "—" }));
                    dialog.appendChild(row);
                });
                const closeBtn = el("button", { className: "primary", textContent: "Cerrar" });
                closeBtn.onclick = () => { S.propsDialog = null; renderView(); };
                dialog.appendChild(closeBtn);
                overlay.appendChild(dialog);
                root.appendChild(overlay);
            }
        }

        // ── Lista de archivos ──
        function renderFileRow(format, f) {
            const open = () => (format === "pdf" ? openPdfReader(f) : openBookReader(f));
            const row = el("div", { className: "ld-item", role: "button", tabIndex: 0 });
            row.onclick = open;
            row.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
            attachLongPress(row, () => openFileMenu(format, f));

            const thumb = el("div", { className: "ld-item-thumb" });
            thumb.innerHTML = f._thumbHtml || window.AlejoIcons.glyph("doc", 22);
            thumbEls[f.path] = thumb;

            const main = el("div", { className: "ld-item-main" });
            if (format === "books" && f.currentlyReading) {
                main.appendChild(el("div", { className: "ld-item-badge", textContent: "Leyendo ahora" }));
            }
            main.appendChild(el("div", { className: "ld-item-name", textContent: f.name }));
            main.appendChild(el("div", { className: "ld-item-sub", textContent: `${fmtBytes(f.sizeBytes)}${f.modifiedAt ? " · " + fmtDate(f.modifiedAt) : ""}` }));

            const dots = el("button", { className: "ld-item-dots", innerHTML: window.AlejoIcons.glyph("dots", 18), ariaLabel: "Más opciones" });
            dots.onclick = (e) => { e.stopPropagation(); openFileMenu(format, f); };

            row.append(thumb, main, dots);
            return row;
        }

        const TAB_KEYS = ["pdf", "books"];
        function renderList() {
            const tabs = el("div", { className: "ld-tabs" });
            [["pdf", "PDF"], ["books", "Libros"]].forEach(([key, label]) => {
                const btn = el("button", { className: `ld-tab${S.tab === key ? " ld-tab--active" : ""}`, textContent: label });
                btn.onclick = () => {
                    S.tab = key;
                    renderView();
                    loadThumbnailsSequentially(key, key === "pdf" ? S.pdf.files : S.books.files);
                };
                tabs.appendChild(btn);
            });
            root.appendChild(tabs);

            // NUEVO (pedido del usuario -- deslizar para cambiar de pestaña,
            // no solo tocarla arriba): todo lo que sigue va DENTRO de este
            // contenedor (no directo en root) para poder engancharle el
            // gesto de swipe sin que compita con los botones de la barra de
            // tabs -- ver enableTabSwipe en main.js.
            const content = el("div", { className: "ld-tab-content" });
            root.appendChild(content);
            ctx.enableTabSwipe(content, {
                getIndex: () => TAB_KEYS.indexOf(S.tab),
                setIndex: (i) => {
                    S.tab = TAB_KEYS[i];
                    renderView();
                    loadThumbnailsSequentially(S.tab, S.tab === "pdf" ? S.pdf.files : S.books.files);
                },
                count: TAB_KEYS.length,
            });

            const b = S.tab === "pdf" ? S.pdf : S.books;
            content.appendChild(el("div", { className: "ld-folder-label", textContent: b.folder || "…" }));

            // NUEVO: el usuario preguntó "no entiendo cómo convertir mis
            // libros en .epub, los tengo como PDF" -- la respuesta real es
            // que NO hace falta convertir nada: esta pestaña es solo para
            // archivos .epub de verdad (más cómodos de leer porque el texto
            // se re-acomoda al ancho de pantalla), pero un libro que ya
            // tenés en PDF se lee directo desde la pestaña "PDF", con las
            // mismas funciones (zoom, separación entre páginas, etc.) --
            // convertir PDF a EPUB de verdad (reconstruir el texto en un
            // formato "fluido") es un problema con pérdida y sin una buena
            // solución genérica (ni las herramientas de escritorio hechas
            // para eso, como Calibre, lo logran bien siempre), así que no
            // tiene sentido meter acá un conversor que iba a dar resultados
            // mediocres -- mejor aclarar la duda en la propia UI.
            if (S.tab === "books") {
                content.appendChild(el("p", { className: "ld-tab-hint", textContent: "Esta pestaña es para archivos .epub. Si tenés un libro como PDF no hace falta convertirlo -- abrilo directo desde la pestaña \"PDF\", ahí arriba." }));
            }

            if (b.hasStorageAccess === false) {
                const permCard = el("div", { className: "ld-perm-card" });
                permCard.innerHTML = `
                    <div class="ld-status-title">Falta un permiso</div>
                    <div class="ld-status-sub">Para leer archivos guardados en el teléfono hace falta darle a Atelier acceso a "Todos los archivos".</div>`;
                const btn = el("button", { className: "primary", textContent: "Dar permiso" });
                btn.onclick = async () => { try { await invoke("sync_request_storage_permission"); } catch (e) { alert("Error: " + e); } };
                content.append(permCard, btn);
                return;
            }

            if (b.loading) { content.appendChild(el("p", { className: "ld-empty", textContent: "Buscando archivos..." })); return; }
            if (b.error) { content.appendChild(el("p", { className: "ld-error", textContent: b.error })); return; }
            if (!b.files.length) {
                content.appendChild(el("p", { className: "ld-empty", textContent: S.tab === "pdf" ? "Sin archivos .pdf en esta carpeta." : "Sin archivos .epub en esta carpeta." }));
                return;
            }

            const list = el("div", { className: "ld-list" });
            b.files.forEach(f => list.appendChild(renderFileRow(S.tab, f)));
            content.appendChild(list);
        }

        // ── Toque simple = mostrar/ocultar la barra flotante -- se activa
        // en pointerup solo si el gesto completo fue un toque de verdad
        // (poco movimiento, poco tiempo): un scroll real ya dispara
        // "pointercancel" del lado del navegador apenas se reconoce como
        // gesto de scroll (touch-action lo permite), así que ni siquiera
        // llega a este handler -- el umbral de movimiento es solo defensa
        // extra para navegadores que no cancelen. Usado tal cual por el
        // lector de libros (sin gesto de zoom con el que competir). ──
        function toggleReaderChrome(scopeEl) {
            const bar = scopeEl.querySelector(".ld-reader-bar");
            if (!bar) return;
            const hidden = bar.classList.toggle("ld-reader-bar--hidden");
            if (S.reader) S.reader.chromeVisible = !hidden;
        }
        function attachTapToggleChrome(containerEl, getReaderBar) {
            let downX = 0, downY = 0, downT = 0;
            containerEl.addEventListener("pointerdown", (e) => { downX = e.clientX; downY = e.clientY; downT = Date.now(); });
            containerEl.addEventListener("pointerup", (e) => {
                const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
                if (moved > 10 || Date.now() - downT > 300) return;
                if (e.target.closest(".ld-reader-bar")) return; // toques en la barra no la ocultan
                const bar = getReaderBar();
                if (bar) { const hidden = bar.classList.toggle("ld-reader-bar--hidden"); if (S.reader) S.reader.chromeVisible = !hidden; }
            });
        }

        // ── Gestos de una página de PDF: toque simple = mostrar/ocultar la
        // barra, doble toque = zoom fijo (~2.2x), y pellizco de 2 dedos =
        // zoom continuo real. Los tres compiten por el mismo puntero así
        // que van juntos acá. El zoom (sea doble-toque o pellizco) es
        // agrandar el ancho de la imagen en % y dejar que el scroll nativo
        // del slot (overflow:auto, ver CSS) haga de "paneo" con un dedo --
        // gratis, con inercia incluida. Se engancha UNA sola vez por slot
        // (ver renderPdfReader) y no por cada carga/descarte de imagen -- la
        // imagen de adentro se busca recién al toque, así que funciona sea
        // cual sea la página que haya en ese momento.
        //
        // NUEVO (pedido del usuario -- "algunas veces no deja hacer zoom,
        // solo con el doble tap"): antes NO había ningún manejo real de
        // pellizco de 2 dedos, solo el toggle de doble-toque a un ancho
        // fijo -- de ahí que "el zoom" pareciera fallar la mayor parte del
        // tiempo (cualquier intento de pellizco simplemente no hacía nada).
        // Acá se trackean los 2 punteros activos y se calcula un nivel de
        // zoom continuo a partir de cuánto cambia la distancia entre ellos,
        // reescalando el ancho de la imagen en vivo y ajustando el scroll
        // del slot para que el punto que queda entre los dedos se mantenga
        // aproximadamente fijo en pantalla (mismo truco que usan los
        // visores de imágenes con scroll nativo: reescalar + reproyectar
        // scrollLeft/scrollTop, sin reinventar el paneo con transforms).
        function attachPdfSlotGestures(slotEl, onSingleTap) {
            let downX = 0, downY = 0, downT = 0, pendingSingle = null;
            const MIN_SCALE = 1, MAX_SCALE = 3.2, DOUBLE_TAP_SCALE = 2.2;
            let scale = 1; // 1 = sin zoom
            const pointers = new Map(); // pointerId -> {x, y}
            let pinchStartDist = 0, pinchStartScale = 1;
            // NUEVO (bug real reportado por el usuario -- "el zoom funciona
            // fatal"): la versión anterior decidía si un pointerup era "el
            // fin de un pellizco" mirando pointers.size EN ESE MOMENTO --
            // pero un pellizco de 2 dedos genera DOS pointerup (uno por cada
            // dedo al levantarse). El PRIMERO ve size==2 todavía (correcto,
            // se ignora) pero para cuando llega el SEGUNDO, releasePointer
            // del primero ya bajó size a 1 -- ese chequeo daba "false" y el
            // código de abajo lo trataba como un toque suelto, a veces
            // dsiparando el toggle de doble-toque-zoom (reseteando/saltando
            // el nivel de zoom) justo al soltar los dedos del pellizco. Un
            // flag separado que se prende al llegar a 2 punteros y se apaga
            // recién cuando el ÚLTIMO puntero de ese gesto se levanta (no
            // apenas uno de los dos) cubre los dos pointerup del pellizco
            // por igual.
            let pinchActive = false;

            function currentImg() { return slotEl.querySelector(".ld-pdf-slot-img"); }

            function setScale(newScale, midClientX, midClientY) {
                const imgEl = currentImg();
                if (!imgEl) return;
                newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, newScale));
                const rect = slotEl.getBoundingClientRect();
                const midLocalX = (midClientX ?? rect.left + rect.width / 2) - rect.left;
                const midLocalY = (midClientY ?? rect.top + rect.height / 2) - rect.top;
                // Punto de contenido (en el espacio de píxeles ANTES de
                // reescalar) que hay debajo del centro del gesto.
                const contentX = slotEl.scrollLeft + midLocalX;
                const contentY = slotEl.scrollTop + midLocalY;
                const ratio = newScale / scale;
                scale = newScale;
                const zoomed = scale > 1.001;
                slotEl.classList.toggle("ld-pdf-slot--zoomed", zoomed);
                imgEl.classList.toggle("ld-pdf-slot-img--zoomed", zoomed);
                imgEl.style.width = zoomed ? `${scale * 100}%` : "";
                if (zoomed) {
                    slotEl.scrollLeft = contentX * ratio - midLocalX;
                    slotEl.scrollTop = contentY * ratio - midLocalY;
                } else {
                    slotEl.scrollLeft = 0; slotEl.scrollTop = 0;
                }
            }

            slotEl.addEventListener("pointerdown", (e) => {
                downX = e.clientX; downY = e.clientY; downT = Date.now();
                if (e.pointerType === "touch") {
                    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
                    if (pointers.size === 2) {
                        pinchActive = true;
                        // NUEVO: mientras dura el pellizco, este elemento
                        // maneja el toque entero por su cuenta -- sin esto
                        // el WebView puede interpretar el gesto de 2 dedos
                        // como algo propio (zoom nativo de página, aunque
                        // esté deshabilitado por el viewport, o el scroll
                        // nativo de un solo dedo que ya usa este mismo
                        // slot) y cancelar la secuencia a mitad de camino.
                        // Se restaura al soltar (ver releasePointer) para no
                        // romper el scroll nativo normal de un solo dedo.
                        slotEl.style.touchAction = "none";
                        if (pendingSingle) { clearTimeout(pendingSingle); pendingSingle = null; }
                        const pts = [...pointers.values()];
                        pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
                        pinchStartScale = scale;
                    }
                }
            });
            slotEl.addEventListener("pointermove", (e) => {
                if (!pointers.has(e.pointerId)) return;
                pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
                if (pointers.size === 2) {
                    e.preventDefault();
                    const pts = [...pointers.values()];
                    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
                    const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
                    setScale(pinchStartScale * (dist / pinchStartDist), mid.x, mid.y);
                }
            });
            function releasePointer(e) {
                pointers.delete(e.pointerId);
                if (pointers.size === 0) {
                    pinchActive = false;
                    slotEl.style.touchAction = "";
                }
            }
            slotEl.addEventListener("pointerup", (e) => {
                const wasPinching = pinchActive;
                releasePointer(e);
                if (wasPinching) return; // ningún dedo de un pellizco cuenta como "toque"
                const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
                if (moved > 10 || Date.now() - downT > 300) return; // fue un scroll, no un toque
                if (pendingSingle) {
                    clearTimeout(pendingSingle);
                    pendingSingle = null;
                    setScale(scale > 1.001 ? 1 : DOUBLE_TAP_SCALE, e.clientX, e.clientY);
                    return;
                }
                pendingSingle = setTimeout(() => { pendingSingle = null; onSingleTap(); }, 280);
            });
            slotEl.addEventListener("pointercancel", releasePointer);
        }

        // ══════════════════════════════════════════════════════════════
        //  LECTOR DE PDF
        // ══════════════════════════════════════════════════════════════
        async function openPdfReader(file) {
            if (S.openingReader) return; // doble-tap sobre la misma fila -- ya hay una apertura en curso
            S.openingReader = true;
            S.reader = {
                format: "pdf", file, sessionId: null, pageCount: 0,
                orientation: "vertical", mode: "continuous", pageGap: false,
                currentPage: 0, pages: {}, slotEls: {}, observer: null,
                chromeVisible: true, saveTimer: null, guessAspect: 1.4,
            };
            try {
                const res = await invoke("pdf_open", { pathOrUri: file.path });
                S.reader.sessionId = res.sessionId;
                S.reader.pageCount = res.pageCount;
                S.reader.file = { ...file, name: res.displayName || file.name };
                if (res.pageCount === 0) {
                    alert("El documento no tiene páginas o no se pudo leer.");
                    try { await invoke("pdf_close", { sessionId: res.sessionId }); } catch (e2) { /* best effort */ }
                    S.reader = null;
                    return;
                }
                let startPage = 0;
                if (!file.path.startsWith("content://")) {
                    try {
                        const prog = await invoke("pdf_get_progress", { path: file.path });
                        if (prog) startPage = Math.min(prog.pageIndex, res.pageCount - 1);
                    } catch (e) { /* sin progreso guardado */ }
                }
                S.reader.currentPage = startPage;
                S.view = "reader";
                ctx.setChromeHidden(true);
                ctx.pushBack(closeReader);
                renderView();
                requestAnimationFrame(() => scrollToPage(startPage));
            } catch (e) {
                alert(String(e));
                S.reader = null;
            } finally {
                S.openingReader = false;
            }
        }

        function scrollToPage(index) {
            const container = root.querySelector(".ld-pdf-scroll");
            const slot = S.reader?.slotEls?.[index];
            if (!container || !slot) return;
            if (S.reader.orientation === "vertical") container.scrollTop = slot.offsetTop;
            else container.scrollLeft = slot.offsetLeft;
        }

        async function loadPdfPage(index) {
            const r = S.reader;
            if (!r || r.pages[index]?.status === "loading" || r.pages[index]?.status === "ready") return;
            r.pages[index] = { status: "loading" };
            const maxWidth = Math.min(1400, Math.round((window.innerWidth || 400) * (window.devicePixelRatio || 1)));
            try {
                const res = await invoke("pdf_render_page", { sessionId: r.sessionId, pageIndex: index, maxWidth });
                if (S.reader !== r) return; // el lector ya se cerró
                r.pages[index] = { status: "ready", url: `data:image/png;base64,${res.png}` };
                if (res.width && res.height) r.guessAspect = res.height / res.width;
                const slot = r.slotEls[index];
                if (slot) {
                    // NUEVO (bug real reportado por el usuario -- "al hacer
                    // zoom no cubre toda la pantalla, se queda haciendo zoom
                    // dentro de su cuadro"): el placeholder de más arriba le
                    // pone a la SLOT un aspect-ratio ESTIMADO (con el ancho/
                    // alto de la última página cargada) para reservar
                    // espacio mientras esta imagen real llega -- pero ese
                    // aspect-ratio quedaba puesto para siempre (innerHTML="
                    // " no lo toca, es un estilo inline del propio slot), así
                    // que aunque la imagen real ya estuviera adentro, la caja
                    // seguía con el alto/ancho FORZADO del cálculo viejo. Con
                    // overflow:auto activado al hacer zoom, ese aspect-ratio
                    // seguía fijando el alto visible del "viewport" de
                    // scroll -- de ahí que el pellizco solo pudiera desplazar
                    // la imagen agrandada DENTRO de esa caja chica en vez de
                    // ocupar la pantalla entera. Al limpiarlo acá, la caja
                    // vuelve a medir lo que mide su contenido real (y la
                    // regla .ld-pdf-slot--zoomed de style.css puede forzarla
                    // a ocupar toda la pantalla mientras está en zoom, sin
                    // pelear contra un estilo inline que le gana en
                    // especificidad).
                    slot.style.aspectRatio = "";
                    slot.innerHTML = "";
                    slot.appendChild(el("img", { className: "ld-pdf-slot-img", src: r.pages[index].url }));
                }
                evictFarPages(index);
            } catch (e) {
                r.pages[index] = { status: "error" };
            }
        }

        // Libera las páginas que quedaron lejos de la actual -- volver a
        // ponerlas en placeholder (se recargan solas si el usuario
        // scrollea de vuelta hasta ahí) en vez de acumular decenas de PNG
        // en memoria a la vez. Ventana chica a propósito: es la parte
        // central del pedido "la carga de página es lenta, optimizala".
        function evictFarPages(aroundIndex) {
            const r = S.reader;
            if (!r) return;
            const WINDOW = 4;
            Object.keys(r.pages).forEach(k => {
                const i = Number(k);
                if (r.pages[i]?.status === "ready" && Math.abs(i - aroundIndex) > WINDOW) {
                    r.pages[i] = { status: "idle" };
                    const slot = r.slotEls[i];
                    if (slot) slot.innerHTML = `<div class="ld-pdf-slot-placeholder"></div>`;
                }
            });
        }

        function schedulePdfProgressSave() {
            const r = S.reader;
            if (!r || r.saveTimer) return;
            r.saveTimer = setTimeout(() => {
                r.saveTimer = null;
                if (!r.file.path.startsWith("content://")) {
                    invoke("pdf_set_progress", { path: r.file.path, pageIndex: r.currentPage, scrollFraction: 0 }).catch(() => {});
                }
            }, 500);
        }

        function setupPdfObserver(container) {
            const r = S.reader;
            const vertical = r.orientation === "vertical";
            r.observer = new IntersectionObserver((entries) => {
                let best = null;
                entries.forEach(entry => {
                    const idx = Number(entry.target.dataset.page);
                    if (entry.isIntersecting) {
                        loadPdfPage(idx);
                        if (!best || entry.intersectionRatio > best.ratio) best = { idx, ratio: entry.intersectionRatio };
                    }
                });
                if (best) {
                    r.currentPage = best.idx;
                    schedulePdfProgressSave();
                    updatePdfPageLabel();
                }
            }, { root: container, rootMargin: vertical ? "150% 0px 150% 0px" : "0px 150% 0px 150%", threshold: [0, 0.25, 0.5, 0.75, 1] });
        }

        function updatePdfPageLabel() {
            const lbl2 = root.querySelector(".ld-reader-page-label");
            if (lbl2 && S.reader) lbl2.textContent = `${S.reader.currentPage + 1} / ${S.reader.pageCount}`;
        }

        function renderPdfToolbar() {
            const r = S.reader;
            const bar = el("div", { className: "ld-reader-bar" });
            const backBtn = el("button", { className: "ld-reader-back", innerHTML: window.AlejoIcons.glyph("chevronLeft", 22), ariaLabel: "Volver" });
            backBtn.onclick = () => history.back();
            const title = el("div", { className: "ld-reader-title", textContent: r.file.name });
            bar.append(backBtn, title, el("span", { className: "ld-reader-page-label", textContent: `${r.currentPage + 1} / ${r.pageCount}` }));

            const controls = el("div", { className: "ld-reader-controls" });
            const orientGroup = el("div", { className: "ld-reader-toggle-group" });
            [["vertical", "orientationVertical", "Desplazar hacia abajo"], ["horizontal", "orientationHorizontal", "Desplazar hacia el costado"]].forEach(([val, icon, name]) => {
                const b = el("button", { className: `ld-reader-toggle${r.orientation === val ? " ld-reader-toggle--active" : ""}`, innerHTML: window.LectorIcons.glyph(icon, 18), ariaLabel: name, ariaPressed: r.orientation === val });
                b.onclick = () => { r.orientation = val; rebuildPdfReaderView(); };
                orientGroup.appendChild(b);
            });
            const modeGroup = el("div", { className: "ld-reader-toggle-group" });
            [["paginated", "modePaginated", "Una página a la vez"], ["continuous", "modeContinuous", "Todas las páginas seguidas"]].forEach(([val, icon, name]) => {
                const b = el("button", { className: `ld-reader-toggle${r.mode === val ? " ld-reader-toggle--active" : ""}`, innerHTML: window.LectorIcons.glyph(icon, 18), ariaLabel: name, ariaPressed: r.mode === val });
                b.onclick = () => { r.mode = val; rebuildPdfReaderView(); };
                modeGroup.appendChild(b);
            });
            // NUEVO: pedido del usuario -- toggle para agregar/quitar el
            // espacio visual entre páginas (antes no existía ninguna forma
            // de separarlas). Un solo botón (no un par de toggle como
            // orientación/modo) porque es un simple on/off, no una
            // elección entre dos modos exclusivos.
            const gapGroup = el("div", { className: "ld-reader-toggle-group" });
            const gapBtn = el("button", { className: `ld-reader-toggle${r.pageGap ? " ld-reader-toggle--active" : ""}`, innerHTML: window.LectorIcons.glyph(r.pageGap ? "spacingOn" : "spacingOff", 18), ariaLabel: "Espacio entre páginas", ariaPressed: !!r.pageGap });
            gapBtn.onclick = () => { r.pageGap = !r.pageGap; rebuildPdfReaderView(); };
            gapGroup.appendChild(gapBtn);

            controls.append(orientGroup, modeGroup, gapGroup);
            bar.appendChild(controls);
            return bar;
        }

        function rebuildPdfReaderView() {
            const keepPage = S.reader.currentPage;
            renderView();
            requestAnimationFrame(() => scrollToPage(keepPage));
        }

        function renderPdfReader() {
            const r = S.reader;
            const wrap = el("div", { className: "ld-reader" });
            wrap.appendChild(renderPdfToolbar());

            const scrollClasses = ["ld-pdf-scroll", r.orientation === "horizontal" ? "ld-pdf-scroll--horizontal" : "ld-pdf-scroll--vertical", r.mode === "paginated" ? "ld-pdf-scroll--paginated" : "ld-pdf-scroll--continuous"];
            if (r.pageGap) scrollClasses.push("ld-pdf-scroll--gap");
            const container = el("div", { className: scrollClasses.join(" ") });
            r.slotEls = {};
            const fragment = document.createDocumentFragment();
            for (let i = 0; i < r.pageCount; i++) {
                const slot = el("div", { className: "ld-pdf-slot" });
                slot.dataset.page = String(i);
                const cached = r.pages[i];
                if (cached?.status === "ready") {
                    slot.appendChild(el("img", { className: "ld-pdf-slot-img", src: cached.url }));
                } else {
                    // Alto/ancho de arranque estimado con el aspect-ratio de
                    // la última página que sí se cargó -- evita un salto de
                    // layout grande mientras la miniatura real llega.
                    slot.style.aspectRatio = `1 / ${r.guessAspect}`;
                    slot.innerHTML = `<div class="ld-pdf-slot-placeholder"></div>`;
                }
                attachPdfSlotGestures(slot, () => toggleReaderChrome(wrap));
                r.slotEls[i] = slot;
                fragment.appendChild(slot);
            }
            container.appendChild(fragment);
            wrap.appendChild(container);
            root.appendChild(wrap);

            setupPdfObserver(container);
            Object.values(r.slotEls).forEach(slot => r.observer.observe(slot));
            loadPdfPage(r.currentPage);
        }

        // ══════════════════════════════════════════════════════════════
        //  LECTOR DE LIBROS (EPUB) -- scroll continuo: los capítulos se
        //  van agregando al mismo contenedor a medida que el usuario se
        //  acerca al final del actual (estilo "scroll infinito"), en vez
        //  de que "pasar de capítulo" sea un botón -- mismo espíritu que
        //  el pedido de "sin botones de anterior/siguiente" del PDF.
        // ══════════════════════════════════════════════════════════════
        async function openBookReader(file) {
            if (S.openingReader) return; // doble-tap sobre la misma fila -- ya hay una apertura en curso
            S.openingReader = true;
            S.reader = {
                format: "book", file, sessionId: null, title: "", chapterCount: 0,
                chapterIndex: 0, chapterTitles: {}, appendedUpTo: -1, loadingNext: false,
                fontSize: S.books.fontSize, chromeVisible: true, showToc: false,
                saveTimer: null, observer: null, sectionEls: {},
            };
            try {
                const res = await invoke("book_open", { path: file.path });
                S.reader.sessionId = res.sessionId;
                S.reader.title = res.title;
                S.reader.chapterCount = res.chapterCount;
                if (res.chapterCount === 0) {
                    alert("El libro no tiene capítulos o no se pudo leer.");
                    try { await invoke("book_close", { sessionId: res.sessionId }); } catch (e2) { /* best effort */ }
                    S.reader = null;
                    return;
                }
                let startChapter = 0;
                try {
                    const prog = await invoke("book_get_progress", { path: file.path });
                    if (prog) startChapter = Math.min(prog.chapterIndex, res.chapterCount - 1);
                } catch (e) { /* sin progreso guardado */ }
                S.reader.chapterIndex = startChapter;
                S.view = "reader";
                ctx.setChromeHidden(true);
                ctx.pushBack(closeReader);
                renderView();
                await appendChapter(startChapter, true);
            } catch (e) {
                alert("No se pudo abrir el libro: " + e);
                S.reader = null;
            } finally {
                S.openingReader = false;
            }
        }

        async function appendChapter(index, isFirst) {
            const r = S.reader;
            if (!r || index >= r.chapterCount || r.appendedUpTo >= index) return;
            r.loadingNext = true;
            try {
                const res = await invoke("book_get_chapter", { sessionId: r.sessionId, chapterIndex: index });
                if (S.reader !== r) return;
                if (res.title) r.chapterTitles[index] = res.title;
                const contentEl = root.querySelector(".ld-book-content");
                if (contentEl) {
                    const section = el("section", { className: "ld-book-chapter" });
                    section.dataset.chapter = String(index);
                    // Los anchors del capítulo se interceptan (ver el
                    // delegado en setupBookObserver): un href relativo que
                    // saliera del shell navegaba el WebView entero fuera
                    // de la app.
                    section.innerHTML = sanitizeChapterHtml(res.html);
                    contentEl.appendChild(section);
                    r.sectionEls[index] = section;
                    if (r.observer) r.observer.observe(section);
                }
                r.appendedUpTo = index;
            } catch (e) {
                // NUEVO (auditoría): antes un capítulo que fallaba dejaba
                // appendedUpTo quieto y cada scroll cerca del final
                // re-lanzaba el MISMO invoke para siempre (re-leyendo el
                // zip entero), silenciando el resto del libro sin ningún
                // mensaje. Un capítulo corrupto es un fallo determinista
                // (misma lectura, mismo error): se avanza PAST él con una
                // marca visible, y los siguientes capítulos sí cargan.
                if (S.reader === r) {
                    r.appendedUpTo = index;
                    const contentEl = root.querySelector(".ld-book-content");
                    if (contentEl) {
                        const errSection = el("section", { className: "ld-book-chapter" });
                        errSection.dataset.chapter = String(index);
                        const p = el("p", { className: "ld-chapter-error", textContent: "(Este capítulo no se pudo mostrar — el archivo puede estar dañado.)" });
                        errSection.appendChild(p);
                        contentEl.appendChild(errSection);
                    }
                }
            }
            r.loadingNext = false;
        }

        function scheduleBookProgressSave() {
            const r = S.reader;
            if (!r || r.saveTimer) return;
            r.saveTimer = setTimeout(() => {
                r.saveTimer = null;
                invoke("book_set_progress", { path: r.file.path, chapterIndex: r.chapterIndex, scrollFraction: 0 }).catch(() => {});
            }, 500);
        }

        function setupBookObserver(scrollEl) {
            const r = S.reader;
            r.observer = new IntersectionObserver((entries) => {
                let best = null;
                entries.forEach(entry => {
                    const idx = Number(entry.target.dataset.chapter);
                    if (entry.isIntersecting && (!best || entry.intersectionRatio > best.ratio)) best = { idx, ratio: entry.intersectionRatio };
                });
                if (best) { r.chapterIndex = best.idx; scheduleBookProgressSave(); }
            }, { root: scrollEl, threshold: [0.1, 0.5] });

            scrollEl.addEventListener("scroll", () => {
                const nearEnd = scrollEl.scrollTop + scrollEl.clientHeight > scrollEl.scrollHeight - 600;
                if (nearEnd && !r.loadingNext) appendChapter(r.appendedUpTo + 1, false);
            });

            // NUEVO (auditoría): los <a> del EPUB quedaban vivos sin
            // interceptar -- un toque navegaba el WebView entero a una ruta
            // relativa fuera del shell (app en blanco). Se intercepta por
            // delegación en el contenedor de capítulos: links externos
            // http(s) van al opener del sistema (con fallback silencioso si
            // el permiso no alcanza) y los internos NO navegan (mapearlos a
            // capítulo/nota al pie es parte del backlog del Lector).
            scrollEl.addEventListener("click", (e) => {
                const a = e.target.closest && e.target.closest("a[href]");
                if (!a) return;
                const href = a.getAttribute("href") || "";
                e.preventDefault();
                if (/^https?:\/\//i.test(href)) {
                    try {
                        const opener = window.__TAURI__ && window.__TAURI__.opener;
                        if (opener && opener.openUrl) opener.openUrl(href);
                    } catch (err) { /* sin opener disponible: no navegamos, punto */ }
                }
            });
        }

        function jumpToChapter(index) {
            const r = S.reader;
            r.showToc = false;
            const contentEl = root.querySelector(".ld-book-content");
            if (contentEl) contentEl.innerHTML = "";
            r.sectionEls = {};
            r.appendedUpTo = -1;
            r.chapterIndex = index;
            renderView();
            appendChapter(index, true);
        }

        function renderBookToolbar() {
            const r = S.reader;
            const bar = el("div", { className: "ld-reader-bar" });
            const backBtn = el("button", { className: "ld-reader-back", innerHTML: window.AlejoIcons.glyph("chevronLeft", 22), ariaLabel: "Volver" });
            backBtn.onclick = () => history.back();
            const title = el("div", { className: "ld-reader-title", textContent: r.title });
            bar.append(backBtn, title);

            const controls = el("div", { className: "ld-reader-controls" });
            const smallerBtn = el("button", { className: "ld-reader-toggle", textContent: "A−", ariaLabel: "Texto más chico" });
            smallerBtn.onclick = () => { r.fontSize = Math.max(12, r.fontSize - 2); saveBookFontSize(); applyBookFontSize(); };
            const biggerBtn = el("button", { className: "ld-reader-toggle", textContent: "A+", ariaLabel: "Texto más grande" });
            biggerBtn.onclick = () => { r.fontSize = Math.min(32, r.fontSize + 2); saveBookFontSize(); applyBookFontSize(); };
            const tocBtn = el("button", { className: "ld-reader-toggle", innerHTML: window.LectorIcons.glyph("toc", 18), ariaLabel: "Índice", ariaExpanded: !!r.showToc });
            tocBtn.onclick = () => { r.showToc = !r.showToc; renderView(); };
            controls.append(smallerBtn, biggerBtn, tocBtn);
            bar.appendChild(controls);
            return bar;
        }

        function applyBookFontSize() {
            const contentEl = root.querySelector(".ld-book-content");
            if (contentEl) contentEl.style.fontSize = `${S.reader.fontSize}px`;
        }
        async function saveBookFontSize() {
            S.books.fontSize = S.reader.fontSize;
            try { await invoke("book_set_config", { folder: S.books.folder, fontSize: S.reader.fontSize }); } catch (e) { /* best effort */ }
        }

        function renderBookToc() {
            const wrap = el("div", { className: "ld-book-toc-overlay" });
            for (let i = 0; i < S.reader.chapterCount; i++) {
                const label = S.reader.chapterTitles[i] || `Capítulo ${i + 1}`;
                const item = el("button", { className: `ld-book-toc-item${i === S.reader.chapterIndex ? " ld-book-toc-item--active" : ""}`, textContent: label });
                item.onclick = () => jumpToChapter(i);
                wrap.appendChild(item);
            }
            return wrap;
        }

        function renderBookReader() {
            const r = S.reader;
            const wrap = el("div", { className: "ld-reader" });
            wrap.appendChild(renderBookToolbar());

            if (r.showToc) { wrap.appendChild(renderBookToc()); root.appendChild(wrap); return; }

            const scrollEl = el("div", { className: "ld-book-scroll" });
            const contentEl = el("div", { className: "ld-book-content" });
            contentEl.style.fontSize = `${r.fontSize}px`;
            scrollEl.appendChild(contentEl);
            wrap.appendChild(scrollEl);
            root.appendChild(wrap);

            setupBookObserver(scrollEl);
            attachTapToggleChrome(scrollEl, () => wrap.querySelector(".ld-reader-bar"));

            // Los capítulos ya agregados antes de este render (ej. al
            // cambiar el tamaño de letra) se vuelven a poner -- appendChapter
            // solo agrega los que faltan, r.sectionEls guarda el HTML ya
            // resuelto para no tener que volver a pedirlo a Rust.
            const already = { ...r.sectionEls };
            r.sectionEls = {};
            Object.keys(already).sort((a, b) => a - b).forEach(k => {
                const section = already[k];
                contentEl.appendChild(section);
                r.sectionEls[k] = section;
                r.observer.observe(section);
            });
        }

        // ══════════════════════════════════════════════════════════════
        //  CIERRE DEL LECTOR (ambos formatos)
        // ══════════════════════════════════════════════════════════════
        async function closeReader() {
            const r = S.reader;
            if (r?.observer) r.observer.disconnect();
            if (r?.saveTimer) { clearTimeout(r.saveTimer); r.saveTimer = null; }
            if (r?.sessionId) {
                try { await invoke(r.format === "pdf" ? "pdf_close" : "book_close", { sessionId: r.sessionId }); } catch (e) { /* best effort */ }
            }
            S.reader = null;
            S.view = "list";
            ctx.setChromeHidden(false);
            renderView();
        }

        // ══════════════════════════════════════════════════════════════
        //  DISPATCH
        // ══════════════════════════════════════════════════════════════
        function renderView() {
            root.innerHTML = "";
            if (S.view === "reader" && S.reader) {
                if (S.reader.format === "pdf") renderPdfReader(); else renderBookReader();
            } else {
                renderList();
            }
            renderSheetAndDialogs();
            ctx.syncBack(root, "lector:hoja", !!(S.menu || S.renameDialog || S.propsDialog), () => {
                S.menu = null; S.renameDialog = null; S.propsDialog = null;
                renderView();
            });
            ctx.syncBack(root, "lector:indice", !!(S.view === "reader" && S.reader?.showToc), () => { S.reader.showToc = false; renderView(); });
        }

        // NUEVO (pedido del usuario -- no arrancar con una carpeta elegida
        // sin que el usuario lo haya decidido): pdf_get_config ya no trae
        // un default hardcodeado (ver pdf.rs -- la misma carpeta la
        // comparte Libros, ver epub.rs). Si folder viene vacío, se pide
        // elegir carpeta ANTES de listar -- salvo que haya un "Abrir
        // con..." pendiente (deep link), que abre un archivo puntual por
        // URI y no depende en nada de la carpeta configurada.
        function renderFolderGate() {
            root.innerHTML = "";
            const gate = el("div", { className: "ld-folder-gate" });
            gate.appendChild(el("p", { className: "ld-folder-gate-txt", textContent: "Elegí dónde guardar tus PDF y libros." }));
            const btn = el("button", { className: "primary", textContent: "Elegir carpeta" });
            btn.onclick = async () => {
                const path = await ctx.pickFolder("pdf");
                if (!path) return;
                await invoke("pdf_set_config", { folder: path });
                await Promise.all([loadPdfList(), loadBooksList()]);
            };
            gate.appendChild(btn);
            root.appendChild(gate);
        }

        (async () => {
            // "Abrir con..." desde otra app -- ver la nota grande de
            // checkDeepLink() más abajo. Si hay algo pendiente, se abre
            // directo en el lector de PDF (bypass de la lista y de la
            // carpeta configurada), igual que el Lector de PDF viejo.
            let pendingUri = pendingPdfUriFromDeepLink || "";
            pendingPdfUriFromDeepLink = null;
            if (!pendingUri) { try { pendingUri = await invoke("pdf_take_pending_uri"); } catch (e) { /* no-op */ } }
            if (pendingUri) {
                const name = decodeURIComponent(pendingUri.split("/").pop() || "PDF");
                S.tab = "pdf";
                await openPdfReader({ path: pendingUri, name });
                return;
            }

            const cfg = await invoke("pdf_get_config").catch(() => ({ folder: "" }));
            if (!cfg.folder) { renderFolderGate(); return; }

            await Promise.all([loadPdfList(), loadBooksList()]);
        })();
    },
    onOutput() {},
    onDone() {},
    onLeave() {
        if (S?.reader) {
            if (S.reader.observer) S.reader.observer.disconnect();
            if (S.reader.saveTimer) clearTimeout(S.reader.saveTimer);
            if (S.reader.sessionId) {
                invoke(S.reader.format === "pdf" ? "pdf_close" : "book_close", { sessionId: S.reader.sessionId }).catch(() => {});
            }
        }
        window._toolCtx.setChromeHidden(false);
    },
    // Igual mecanismo genérico que tenía Lector de PDF (ver checkDeepLinks()
    // en main.js) -- pdf_take_pending_uri() consume el valor (lo borra del
    // lado Kotlin), así que se guarda para que el propio render(), más
    // arriba, lo use en vez de volver a pedirlo (lo encontraría vacío).
    async checkDeepLink() {
        try {
            const pendingUri = await invoke("pdf_take_pending_uri");
            if (pendingUri) {
                pendingPdfUriFromDeepLink = pendingUri;
                return true;
            }
        } catch (e) { /* no-op -- no es Android */ }
        return false;
    },
});

