// ui.js — Leer después (F4b).
//
// Cola de enlaces compartidos desde otras apps, agrupados por la app de
// origen (si se conoce por el referrer) o por el dominio del sitio.
// Lectura offline best-effort: links_fetch baja la página y extrae el
// texto; si falla, el link abre en el navegador (opener) sin romper nada.
registerRenderer("leerdespues", {
    render(tool, area) {
        const root = el("div", { className: "ldp-root" });
        area.appendChild(root);

        const S = {
            view: "list",       // list | reader
            links: [],
            loading: true,
            current: null,      // link abierto
            fetchBusy: false,
            fetched: null,      // { title, text } del fetch recién hecho
        };

        function groupKey(l) { return l.app || l.domain || "sitio"; }
        function fmtWhen(ms) {
            const d = new Date(ms);
            const today = new Date();
            const sameDay = d.toDateString() === today.toDateString();
            return sameDay ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                : d.toLocaleDateString() + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        }

        async function loadList() {
            S.links = await invoke("links_list").catch(() => []);
        }

        function renderList() {
            root.innerHTML = "";
            if (S.loading) { root.appendChild(el("div", { className: "ui-empty", textContent: "Cargando..." })); return; }
            if (!S.links.length) {
                const empty = el("div", { className: "ui-empty" });
                empty.appendChild(el("div", { textContent: "Todavía no guardaste ningún enlace." }));
                empty.appendChild(el("p", { className: "ldp-note", textContent: "Compartí un link desde cualquier app y elegí \"Leer después\"." }));
                root.appendChild(empty);
                return;
            }

            // Agrupar por app/dominio manteniendo el orden de aparición.
            const groups = [];
            const byKey = new Map();
            S.links.forEach(l => {
                const k = groupKey(l);
                if (!byKey.has(k)) { byKey.set(k, []); groups.push(k); }
                byKey.get(k).push(l);
            });

            groups.forEach(key => {
                const list = byKey.get(key);
                const group = el("div", { className: "ldp-group" });
                const title = el("div", { className: "ldp-group-title" });
                title.appendChild(el("span", { textContent: key }));
                const unread = list.filter(l => !l.read).length;
                if (unread) title.appendChild(el("span", { className: "ldp-group-count", textContent: String(unread) }));
                group.appendChild(title);
                list.forEach(l => group.appendChild(renderItem(l)));
                root.appendChild(group);
            });
            if (window.autoAnimate) window.autoAnimate(root);
        }

        function renderItem(l) {
            const row = el("div", { className: "ldp-item" + (l.read ? " ldp-item--read" : "") });
            row.appendChild(el("span", { className: "ldp-item-dot" }));
            const info = el("div", { className: "ldp-item-info" });
            info.append(
                el("div", { className: "ldp-item-title", textContent: l.title }),
                el("div", { className: "ldp-item-sub", textContent: `${l.domain} · ${fmtWhen(l.createdAt)}${l.offlineText ? " · sin conexión" : ""}` })
            );
            row.appendChild(info);
            const actions = el("div", { className: "ldp-item-actions" });
            const open = el("button", { className: "ui-btn ui-btn--sm", textContent: "Abrir" });
            open.onclick = (e) => { e.stopPropagation(); openLink(l); };
            actions.appendChild(open);
            const del = el("button", { className: "ui-btn ui-btn--sm ui-btn--danger-tonal", innerHTML: window.AlejoIcons.glyph("trash", 15), ariaLabel: "Quitar de la cola" });
            del.onclick = async (e) => {
                e.stopPropagation();
                const ok = await ctx.confirmDialog({ message: `¿Quitar "${l.title}" de la cola?`, confirmLabel: "Quitar", danger: true });
                if (!ok) return;
                await invoke("links_delete", { id: l.id });
                await loadList();
                renderList();
            };
            actions.appendChild(del);
            row.appendChild(actions);
            row.onclick = () => openLink(l);
            return row;
        }

        async function openLink(l) {
            // Si hay texto offline guardado, lo mostramos directo.
            if (l.offlineText) { showReader(l.title, l.offlineText); return; }
            // Intento de lectura offline (baja y extrae); si falla, abre
            // en el navegador y marca leído igual.
            S.fetchBusy = true;
            root.innerHTML = "";
            root.appendChild(el("div", { className: "ui-empty", textContent: "Cargando la página..." }));
            try {
                const content = await invoke("links_fetch", { id: l.id });
                await invoke("links_save_content", { id: l.id, title: content.title, text: content.text });
                await loadList();
                showReader(content.title, content.text);
            } catch (e) {
                ctx.toast("No se pudo cargar offline — abriendo en el navegador", { type: "" });
                await invoke("links_mark_read", { id: l.id, read: true }).catch(() => {});
                openInBrowser(l.url);
                await loadList();
                renderList();
            }
            S.fetchBusy = false;
        }

        function openInBrowser(url) {
            try {
                const opener = window.__TAURI__.opener || window.__TAURI__?.plugin?.opener;
                if (opener?.openUrl) opener.openUrl(url);
                else invoke("plugin:opener|open_url", { url });
            } catch (e) { /* sin opener: no abrimos */ }
        }

        function showReader(title, text) {
            S.view = "reader";
            root.innerHTML = "";
            const wrap = el("div", { className: "ldp-reader" });
            const back = el("button", { className: "ui-btn ui-btn--ghost ui-btn--sm", textContent: "← Cola" });
            back.onclick = () => history.back();
            wrap.appendChild(back);
            wrap.appendChild(el("div", { className: "ldp-reader-title", textContent: title }));
            wrap.appendChild(el("div", { className: "ldp-reader-text", textContent: text }));
            root.appendChild(wrap);
            ctx.pushBack(() => { S.view = "list"; renderList(); });
        }

        (async () => {
            await loadList();
            S.loading = false;
            renderList();
        })();
    },
    onOutput() {},
    onDone() {},
});

// ── Handler de share (F4): compartir un link desde cualquier app ──────
ctx.registerShareHandler({
    id: "leerdespues",
    label: "Leer después",
    icon: "bookmark",
    tool: "leerdespues",
    match: (items) => items.some(i => /\bhttps?:\/\//i.test(i.text || "")),
    onItems: async (items) => {
        let added = 0;
        let fallo = null;
        for (const item of items) {
            const url = (item.text || "").match(/https?:\/\/[^\s]+/)?.[0]?.replace(/[.,;)]+$/, "");
            if (!url) continue;
            try { await invoke("links_add", { url, appLabel: item.app || "", title: "" }); added++; } catch (e) { fallo = e; }
        }
        if (added) ctx.toast(added === 1 ? "Guardado para leer después" : `${added} enlaces guardados`, { type: "success" });
        if (fallo !== null) ctx.toast(`No se pudo guardar el enlace: ${fallo?.message || fallo}`, { type: "error", duration: 6000 });
    },
});
