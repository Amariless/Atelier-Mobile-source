// ui.js — Ideas rápidas (mobile).
//
// NO persistente (tool.json) -- la lista se vuelve a pedir a Rust cada vez
// que se entra, siempre desde el archivo guardado (ver notes.rs).
//
// NUEVO (pedido del usuario): categorías propias (nombre + color, creadas
// libremente por el usuario, ver notes_categories_* en notes.rs) y poder
// meter un dibujo simple en cualquier punto de una idea. Para esto último
// una nota deja de ser un textarea único y pasa a ser una secuencia de
// "bloques" (texto o dibujo) -- entre cada dos bloques hay un inserter
// (+) para agregar texto o un dibujo justo ahí, así el dibujo puede
// quedar intercalado entre dos párrafos y no solo pegado al final.
registerRenderer("ideasrapidas", {
    render(tool, area) {
        const root = el("div", { className: "nt-root" });
        area.appendChild(root);

        const CATEGORY_COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899", "#64748b", "#78350f"];

        const S = {
            view: "list", // list | edit | draw | categories
            notes: [],
            categories: [],
            activeCategory: null, // filtro de la lista, null = todas
            loading: true,
            editingId: null,
            editingBlocks: [], // [{type:"text",value}|{type:"drawing",dataUrl}]
            editingCategoryId: null,
            insertAt: null, // índice del inserter (+) abierto, o null
            newCatName: "",
            newCatColor: CATEGORY_COLORS[0],
            catError: "",
            draw: null, // { targetIndex, insertNew, dataUrl } mientras S.view === "draw"
            editingSnapshot: "", // firma de editingBlocks al abrir, para detectar cambios sin guardar
        };

        function fmtDate(ms) {
            const d = new Date(ms);
            const today = new Date();
            const sameDay = d.toDateString() === today.toDateString();
            const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            return sameDay ? time : d.toLocaleDateString() + " " + time;
        }

        function categoryById(id) { return S.categories.find(c => c.id === id) || null; }

        function previewText(note) {
            const t = (note.blocks || []).filter(b => b.type === "text").map(b => b.value).join(" ").trim();
            if (t) return t.length > 140 ? t.slice(0, 140) + "…" : t;
            return (note.blocks || []).some(b => b.type === "drawing") ? "(dibujo)" : "(idea vacía)";
        }

        async function loadAll() {
            S.loading = true;
            renderView();
            try {
                const [notes, cats] = await Promise.all([invoke("notes_list"), invoke("notes_categories_list")]);
                S.notes = notes;
                S.categories = cats;
            } catch (e) {
                S.notes = []; S.categories = [];
                // Sin esto la lista salía vacía ("todavía no hay ideas") aunque el archivo
                // estuviera ahí, resguardado por estar ilegible: el usuario creía haberlas perdido.
                ctx.toast("No se pudieron leer tus ideas: " + (e?.message || e), { type: "error", duration: 9000 });
            }
            S.loading = false;
            renderView();
            if (!S.restoredOnce) { S.restoredOnce = true; restoreDraft(); }
        }

        // ── Borrador a prueba de cierres ────────────────────────────────
        // Android puede matar la app en segundo plano mientras escribís: lo
        // que está en pantalla vive solo en memoria hasta tocar "Guardar".
        // Se copia a localStorage (cada cambio, y al ocultarse la app) y se
        // recupera al volver a abrir la herramienta.
        const DRAFT_KEY = "atelier-idea-draft";
        let draftTimer = null;
        function saveDraft() {
            clearTimeout(draftTimer);
            draftTimer = null;
            if (S.view !== "edit" && S.view !== "draw") return;
            try {
                if (blocksSignature() === S.editingSnapshot) { localStorage.removeItem(DRAFT_KEY); return; }
                localStorage.setItem(DRAFT_KEY, JSON.stringify({
                    id: S.editingId, blocks: S.editingBlocks, categoryId: S.editingCategoryId, snapshot: S.editingSnapshot,
                }));
            } catch (e) { /* cuota llena o sin storage: se sigue sin borrador */ }
        }
        function scheduleDraft() {
            if (draftTimer) return;
            draftTimer = setTimeout(saveDraft, 400);
        }
        function clearDraft() {
            clearTimeout(draftTimer);
            draftTimer = null;
            try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
        }
        const flushDraft = () => { if (!root.isConnected) { document.removeEventListener("visibilitychange", flushDraft); window.removeEventListener("pagehide", flushDraft); return; } if (document.visibilityState !== "visible" || draftTimer) saveDraft(); };
        document.addEventListener("visibilitychange", flushDraft);
        window.addEventListener("pagehide", flushDraft);

        function restoreDraft() {
            let d = null;
            try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch (e) {}
            if (!d || !Array.isArray(d.blocks) || !d.blocks.length) return;
            S.view = "edit";
            S.editingId = d.id || null;
            S.editingBlocks = d.blocks;
            S.editingCategoryId = d.categoryId || null;
            S.insertAt = null;
            S.editingSnapshot = typeof d.snapshot === "string" ? d.snapshot : "[]";
            renderView();
            ctx.pushBack(exitEdit);
            ctx.toast("Recuperé la idea que estabas escribiendo.", { type: "success" });
        }

        function openNew() {
            S.view = "edit";
            S.editingId = null;
            S.editingBlocks = [{ type: "text", value: "" }];
            S.editingCategoryId = S.activeCategory;
            S.insertAt = null;
            S.editingSnapshot = blocksSignature();
            renderView();
            // NUEVO (auditoría -- hallazgo GRAVE): esta tool nunca llamaba
            // ctx.pushBack() pese a tener sub-vistas propias (ver main.js,
            // pila de "atrás") -- el botón físico/gesto de Android
            // disparaba goBackToBase() directo y el borrador en edición se
            // perdía SIN AVISO. Ahora cada nivel apila su propio handler
            // (con confirmación si hay cambios sin guardar).
            ctx.pushBack(exitEdit);
        }

        function openEdit(note) {
            S.view = "edit";
            S.editingId = note.id;
            S.editingBlocks = (note.blocks && note.blocks.length) ? note.blocks.map(b => ({ ...b })) : [{ type: "text", value: "" }];
            S.editingCategoryId = note.categoryId || null;
            S.insertAt = null;
            S.editingSnapshot = blocksSignature();
            renderView();
            ctx.pushBack(exitEdit);
        }

        function hasContent() {
            return S.editingBlocks.some(b => (b.type === "text" && b.value.trim()) || b.type === "drawing");
        }

        // Firma de lo "realmente" editable (texto vacío de relleno no
        // cuenta) -- usada para saber si hay cambios sin guardar al salir.
        function blocksSignature() {
            return JSON.stringify(S.editingBlocks.filter(b => b.type === "drawing" || (b.value || "").trim() !== ""));
        }

        // Handler de "atrás" desde la vista de edición. Solo pregunta si el
        // usuario tocó algo de verdad (comparación contra el snapshot al
        // abrir); si cancela, se vuelve a apilar el handler (mismo patrón
        // de re-push que usa CreadorTexturas para sus confirmaciones).
        function exitEdit() {
            if (!root.isConnected) return; // el render de esta instancia ya se fue (handler huérfano)
            if (S.view !== "edit") return; // ya salió (guardado) -- nada que hacer
            if (blocksSignature() !== S.editingSnapshot) {
                ctx.confirmDialog({
                    title: "Descartar cambios",
                    message: "¿Descartar los cambios de esta idea?",
                    confirmLabel: "Descartar",
                    danger: true,
                }).then((ok) => {
                    if (!ok) { ctx.pushBack(exitEdit); return; }
                    clearDraft();
                    S.view = "list";
                    S.editingId = null;
                    S.editingBlocks = [];
                    renderView();
                });
                return;
            }
            clearDraft();
            S.view = "list";
            S.editingId = null;
            S.editingBlocks = [];
            renderView();
        }

        // Mismo patrón para el lienzo de dibujo (nivel más profundo).
        function enterDraw(draw) {
            S.draw = draw;
            S.view = "draw";
            renderView();
            ctx.pushBack(exitDraw);
        }

        function exitDraw() {
            if (!root.isConnected) return;
            if (S.view !== "draw") return; // ya salió ("Usar este dibujo")
            ctx.confirmDialog({
                title: "Descartar dibujo",
                message: "¿Descartar este dibujo?",
                confirmLabel: "Descartar",
                danger: true,
            }).then((ok) => {
                if (!ok) { ctx.pushBack(exitDraw); return; }
                S.draw = null;
                S.view = "edit";
                renderView();
            });
        }

        // Y para la vista de categorías, que también es una sub-vista.
        function enterCategories() {
            S.view = "categories";
            renderView();
            ctx.pushBack(exitCategories);
        }

        function exitCategories() {
            if (!root.isConnected) return;
            if (S.view !== "categories") return;
            S.view = "list";
            renderView();
        }

        async function saveNote() {
            if (!hasContent()) { clearDraft(); S.view = "list"; renderView(); history.back(); return; }
            // Bloques de texto vacíos entre dibujos no aportan nada -- se
            // sacan antes de guardar (pero se conserva al menos uno si todo
            // termina vacío, para no perder el orden si el usuario vuelve a
            // editar).
            const blocks = S.editingBlocks.filter(b => b.type === "drawing" || b.value.trim() !== "");
            try {
                await invoke("notes_save", { id: S.editingId, blocks, categoryId: S.editingCategoryId });
            } catch (e) { alert("Error: " + e); return; }
            clearDraft();
            S.view = "list";
            // Desapila el handler de exitEdit de la pila de "atrás" -- ya
            // no aplica (S.view !== "edit" lo hace no-op si llegara a
            // dispararse, pero lo correcto es sacarlo).
            history.back();
            await loadAll();
        }

        async function deleteNote(id, ev) {
            ev.stopPropagation();
            const ok = await ctx.confirmDialog({ title: "Borrar idea", message: "¿Borrar esta idea?", confirmLabel: "Borrar", danger: true });
            if (!ok) return;
            try { await invoke("notes_delete", { id }); } catch (e) { alert("Error: " + e); return; }
            await loadAll();
        }

        // ── Categorías ──
        async function createCategory() {
            S.catError = "";
            try {
                await invoke("notes_categories_save", { name: S.newCatName, color: S.newCatColor });
            } catch (e) { S.catError = String(e); renderView(); return; }
            S.newCatName = "";
            const cats = await invoke("notes_categories_list").catch(() => S.categories);
            S.categories = cats;
            renderView();
        }

        async function deleteCategory(id) {
            const ok = await ctx.confirmDialog({
                title: "Borrar categoría",
                message: "¿Borrar esta categoría? Las ideas que la tenían quedan sin categoría.",
                confirmLabel: "Borrar",
                danger: true,
            });
            if (!ok) return;
            try { await invoke("notes_categories_delete", { id }); } catch (e) { alert("Error: " + e); return; }
            if (S.activeCategory === id) S.activeCategory = null;
            await loadAll();
            S.view = "categories";
            renderView();
        }

        function renderCategoryChips(selectedId, onSelect, includeAll) {
            const wrap = el("div", { className: "nt-chip-row" });
            if (includeAll) {
                const allChip = el("button", { className: `nt-chip${selectedId == null ? " nt-chip--active" : ""}`, textContent: "Todas" });
                allChip.onclick = () => onSelect(null);
                wrap.appendChild(allChip);
            }
            S.categories.forEach(c => {
                // NUEVO (auditoría -- hallazgo MEDIO #7): c.name es un nombre
                // de categoría escrito por el usuario -- iba directo a
                // innerHTML sin escapar, a diferencia del resto de la app
                // que sí usa textContent para texto dinámico.
                const chip = el("button", { className: `nt-chip${selectedId === c.id ? " nt-chip--active" : ""}` });
                const dot = el("span", { className: "nt-chip-dot" });
                dot.style.background = c.color;
                chip.append(dot, document.createTextNode(c.name));
                chip.onclick = () => onSelect(c.id);
                wrap.appendChild(chip);
            });
            const addChip = el("button", { className: "nt-chip nt-chip--add", textContent: "+ Categoría" });
            addChip.onclick = () => { enterCategories(); };
            wrap.appendChild(addChip);
            return wrap;
        }

        function renderCategoriesView() {
            root.appendChild(el("div", { className: "nt-cat-title", textContent: "Categorías" }));

            const list = el("div", { className: "nt-cat-list" });
            if (!S.categories.length) {
                list.appendChild(el("p", { className: "nt-empty", textContent: "Todavía no creaste ninguna categoría." }));
            }
            S.categories.forEach(c => {
                const row = el("div", { className: "nt-cat-row" });
                const dot = el("span", { className: "nt-chip-dot" });
                dot.style.background = c.color;
                row.append(dot, el("span", { className: "nt-cat-name", textContent: c.name }));
                const delBtn = el("button", { className: "nt-cat-delete", innerHTML: window.AlejoIcons.glyph("trash", 16), ariaLabel: "Borrar categoría" });
                delBtn.onclick = () => deleteCategory(c.id);
                row.appendChild(delBtn);
                list.appendChild(row);
            });
            root.appendChild(list);

            const form = el("div", { className: "nt-cat-form" });
            const nameInp = el("input", { type: "text", placeholder: "Nombre de la categoría", value: S.newCatName, className: "nt-cat-name-inp" });
            nameInp.oninput = (e) => { S.newCatName = e.target.value; };
            form.appendChild(nameInp);

            const colorRow = el("div", { className: "nt-color-row" });
            CATEGORY_COLORS.forEach(color => {
                const dot = el("button", { className: `nt-color-dot${S.newCatColor === color ? " nt-color-dot--active" : ""}`, ariaLabel: `Color ${color}`, ariaPressed: S.newCatColor === color });
                dot.style.background = color;
                dot.onclick = () => { S.newCatColor = color; renderView(); };
                colorRow.appendChild(dot);
            });
            form.appendChild(colorRow);

            if (S.catError) form.appendChild(el("p", { className: "nt-error", textContent: S.catError }));

            const createBtn = el("button", { className: "primary", textContent: "Crear categoría" });
            createBtn.onclick = createCategory;
            form.appendChild(createBtn);
            root.appendChild(form);

            const backBtn = el("button", { className: "nt-back-btn", textContent: "Volver a las ideas" });
            backBtn.onclick = () => history.back();
            root.appendChild(backBtn);
        }

        // ── Lista ──
        function renderList() {
            const toolbar = el("div", { className: "nt-toolbar" });
            const newBtn = el("button", { className: "primary", textContent: "+ Nueva idea" });
            newBtn.onclick = openNew;
            toolbar.appendChild(newBtn);
            root.appendChild(toolbar);

            root.appendChild(renderCategoryChips(S.activeCategory, (id) => { S.activeCategory = id; renderView(); }, true));

            if (S.loading) {
                root.appendChild(el("p", { className: "nt-empty", textContent: "Cargando..." }));
                return;
            }
            const visible = S.activeCategory == null ? S.notes : S.notes.filter(n => n.categoryId === S.activeCategory);
            if (!visible.length) {
                root.appendChild(el("p", { className: "nt-empty", textContent: "Sin ideas guardadas todavía." }));
                return;
            }
            const list = el("div", { className: "nt-list" });
            visible.forEach(note => {
                const card = el("div", { className: "nt-card" });
                card.onclick = () => openEdit(note);
                const cat = categoryById(note.categoryId);
                card.innerHTML = `
                    <div class="nt-card-text"></div>
                    <div class="nt-card-footer">
                        <span class="nt-card-tags"></span>
                        <span class="nt-card-date"></span>
                        <button class="nt-delete-btn" title="Borrar">${window.AlejoIcons.glyph("trash", 16)}</button>
                    </div>`;
                card.querySelector(".nt-card-text").textContent = previewText(note);
                if (cat) {
                    const tag = card.querySelector(".nt-card-tags");
                    const dot = el("span", { className: "nt-chip-dot" });
                    dot.style.background = cat.color;
                    tag.append(dot, document.createTextNode(cat.name));
                }
                card.querySelector(".nt-card-date").textContent = fmtDate(note.updatedAt);
                card.querySelector(".nt-delete-btn").onclick = (ev) => deleteNote(note.id, ev);
                list.appendChild(card);
            });
            root.appendChild(list);
        }

        // ── Editor de bloques ──
        function autoGrow(ta) {
            ta.style.height = "auto";
            ta.style.height = ta.scrollHeight + "px";
        }

        function renderInserter(index) {
            const wrap = el("div", { className: "nt-inserter" });
            if (S.insertAt === index) {
                const textBtn = el("button", { textContent: "Texto" });
                textBtn.onclick = () => {
                    S.editingBlocks.splice(index, 0, { type: "text", value: "" });
                    S.insertAt = null;
                    renderView();
                };
                const drawBtn = el("button", { textContent: "Dibujo" });
                drawBtn.onclick = () => {
                    enterDraw({ targetIndex: index, insertNew: true, dataUrl: null });
                };
                const cancelBtn = el("button", { className: "nt-inserter-cancel", innerHTML: window.AlejoIcons.glyph("close", 14), ariaLabel: "Cancelar" });
                cancelBtn.onclick = () => { S.insertAt = null; renderView(); };
                wrap.append(textBtn, drawBtn, cancelBtn);
            } else {
                const plusBtn = el("button", { className: "nt-inserter-plus", textContent: "+", ariaLabel: "Agregar un bloque acá" });
                plusBtn.onclick = () => { S.insertAt = index; renderView(); };
                wrap.appendChild(plusBtn);
            }
            return wrap;
        }

        function renderEdit() {
            root.appendChild(el("div", { className: "nt-cat-title", textContent: "Categoría" }));
            root.appendChild(renderCategoryChips(S.editingCategoryId, (id) => { S.editingCategoryId = id; renderView(); }, true));

            const blocksWrap = el("div", { className: "nt-blocks" });
            blocksWrap.appendChild(renderInserter(0));
            S.editingBlocks.forEach((block, i) => {
                if (block.type === "text") {
                    const ta = el("textarea", { className: "nt-block-textarea", value: block.value, placeholder: "Escribí tu idea..." });
                    ta.oninput = (e) => { block.value = e.target.value; autoGrow(ta); scheduleDraft(); };
                    blocksWrap.appendChild(ta);
                    setTimeout(() => autoGrow(ta), 0);
                    if (S.editingBlocks.length > 1) {
                        const rmRow = el("div", { className: "nt-block-remove-row" });
                        const rmBtn = el("button", { className: "nt-block-remove", textContent: "Quitar este bloque de texto" });
                        rmBtn.onclick = () => { S.editingBlocks.splice(i, 1); renderView(); };
                        rmRow.appendChild(rmBtn);
                        blocksWrap.appendChild(rmRow);
                    }
                } else {
                    const drawWrap = el("div", { className: "nt-block-drawing" });
                    drawWrap.appendChild(el("img", { className: "nt-block-drawing-img", src: block.dataUrl }));
                    const actions = el("div", { className: "nt-block-drawing-actions" });
                    const editBtn = el("button", { textContent: "Editar dibujo" });
                    editBtn.onclick = () => {
                        enterDraw({ targetIndex: i, insertNew: false, dataUrl: block.dataUrl });
                    };
                    const rmBtn = el("button", { className: "nt-block-remove", innerHTML: window.AlejoIcons.glyph("trash", 16), ariaLabel: "Quitar este dibujo" });
                    rmBtn.onclick = () => { S.editingBlocks.splice(i, 1); renderView(); };
                    actions.append(editBtn, rmBtn);
                    drawWrap.appendChild(actions);
                    blocksWrap.appendChild(drawWrap);
                }
                blocksWrap.appendChild(renderInserter(i + 1));
            });
            root.appendChild(blocksWrap);

            const actions = el("div", { className: "sm-row-actions" });
            const saveBtn = el("button", { className: "primary", textContent: "Guardar" });
            saveBtn.onclick = saveNote;
            const cancelBtn = el("button", { textContent: "Cancelar" });
            // Un solo camino real de "retroceder" (mismo criterio que
            // main.js): el botón NO cierra la vista directo, pide
            // history.back() y exitEdit() -- que confirma si hay cambios
            // sin guardar -- es quien la cierra.
            cancelBtn.onclick = () => history.back();
            actions.append(saveBtn, cancelBtn);
            root.appendChild(actions);
        }

        // ── Lienzo de dibujo simple ──
        function renderDraw() {
            const CANVAS_W = 640, CANVAS_H = 420;
            const DRAW_COLORS = ["#111111", "#ef4444", "#3b82f6", "#22c55e", "#f59e0b", "#ffffff"];
            const drawState = { color: DRAW_COLORS[0], size: 6, strokes: [], currentStroke: null, baseImage: null };

            const wrap = el("div", { className: "nt-draw" });
            const canvas = el("canvas", { className: "nt-draw-canvas", width: CANVAS_W, height: CANVAS_H });
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

            function redraw() {
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
                // NUEVO (auditoría -- hallazgo GRAVE, "editar un dibujo lo
                // borra al primer trazo"): el dibujo original se pintaba UNA
                // sola vez al cargar la imagen, pero redraw() -- que corre en
                // CADA pointermove -- repintaba fondo blanco + solo los
                // trazos NUEVOS: el original desaparecía al primer toque y
                // ni "Deshacer trazo" lo recuperaba, así que guardar pisaba
                // el dibujo anterior con uno vacío. Ahora la imagen original
                // vive en drawState.baseImage y redraw() la repinta primero,
                // debajo de los trazos nuevos.
                if (drawState.baseImage) ctx.drawImage(drawState.baseImage, 0, 0, CANVAS_W, CANVAS_H);
                for (const stroke of drawState.strokes) {
                    if (stroke.points.length < 2) continue;
                    ctx.strokeStyle = stroke.color;
                    ctx.lineWidth = stroke.size;
                    ctx.lineCap = "round";
                    ctx.lineJoin = "round";
                    ctx.beginPath();
                    ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
                    for (let i = 1; i < stroke.points.length; i++) ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
                    ctx.stroke();
                }
            }

            if (S.draw.dataUrl) {
                const img = new Image();
                img.onload = () => {
                    drawState.baseImage = img;
                    redraw();
                };
                img.src = S.draw.dataUrl;
            }

            function posFromEvent(e) {
                const rect = canvas.getBoundingClientRect();
                const scaleX = CANVAS_W / rect.width, scaleY = CANVAS_H / rect.height;
                return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
            }

            canvas.onpointerdown = (e) => {
                canvas.setPointerCapture(e.pointerId);
                drawState.currentStroke = { color: drawState.color, size: drawState.size, points: [posFromEvent(e)] };
                drawState.strokes.push(drawState.currentStroke);
            };
            canvas.onpointermove = (e) => {
                if (!drawState.currentStroke) return;
                drawState.currentStroke.points.push(posFromEvent(e));
                redraw();
            };
            const endStroke = () => { drawState.currentStroke = null; };
            canvas.onpointerup = endStroke;
            canvas.onpointercancel = endStroke;
            canvas.onpointerleave = endStroke;

            wrap.appendChild(canvas);

            const colorRow = el("div", { className: "nt-color-row" });
            DRAW_COLORS.forEach(color => {
                const dot = el("button", { className: "nt-color-dot", ariaLabel: `Color ${color}`, ariaPressed: drawState.color === color });
                dot.style.background = color;
                if (color === "#ffffff") dot.style.border = "1px solid var(--border)";
                dot.onclick = () => { drawState.color = color; renderPicked(); };
                colorRow.appendChild(dot);
            });
            function renderPicked() {
                colorRow.querySelectorAll(".nt-color-dot").forEach((d, i) => d.classList.toggle("nt-color-dot--active", DRAW_COLORS[i] === drawState.color));
                sizeRow.querySelectorAll(".nt-size-btn").forEach(b => b.classList.toggle("nt-size-btn--active", Number(b.dataset.size) === drawState.size));
            }
            wrap.appendChild(colorRow);

            const sizeRow = el("div", { className: "nt-size-row" });
            [["Fino", 3], ["Medio", 7], ["Grueso", 14]].forEach(([label, size]) => {
                const btn = el("button", { className: "nt-size-btn", textContent: label });
                btn.dataset.size = String(size);
                btn.onclick = () => { drawState.size = size; renderPicked(); };
                sizeRow.appendChild(btn);
            });
            wrap.appendChild(sizeRow);
            renderPicked();

            const toolActions = el("div", { className: "sm-row-actions" });
            const undoBtn = el("button", { textContent: "Deshacer trazo" });
            undoBtn.onclick = () => { drawState.strokes.pop(); redraw(); };
            const clearBtn = el("button", { textContent: "Borrar todo" });
            clearBtn.onclick = () => { drawState.strokes = []; redraw(); };
            toolActions.append(undoBtn, clearBtn);
            wrap.appendChild(toolActions);

            const finalActions = el("div", { className: "sm-row-actions" });
            const saveBtn = el("button", { className: "primary", textContent: "Usar este dibujo" });
            saveBtn.onclick = () => {
                const dataUrl = canvas.toDataURL("image/png");
                const block = { type: "drawing", dataUrl };
                if (S.draw.insertNew) S.editingBlocks.splice(S.draw.targetIndex, 0, block);
                else S.editingBlocks[S.draw.targetIndex] = block;
                S.draw = null;
                S.view = "edit";
                renderView();
                // Desapila exitDraw (ya no aplica: S.view !== "draw").
                history.back();
            };
            const cancelBtn = el("button", { textContent: "Cancelar" });
            // history.back() -> exitDraw() confirma el descarte.
            cancelBtn.onclick = () => history.back();
            finalActions.append(saveBtn, cancelBtn);
            wrap.appendChild(finalActions);

            root.appendChild(wrap);
        }

        function renderView() {
            root.innerHTML = "";
            if (S.view === "list") renderList();
            else if (S.view === "edit") { saveDraft(); renderEdit(); }
            else if (S.view === "draw") renderDraw();
            else if (S.view === "categories") renderCategoriesView();
        }

        loadAll();
    },
    onOutput() {},
    onDone() {},
});
