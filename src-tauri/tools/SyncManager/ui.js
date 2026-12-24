// ui.js — SyncManager mobile (cliente de Syncthing-Android).
//
// Persistente (ver tool.json: "persistent": true) -- igual que en
// escritorio, para que la sincronización siga viva de fondo si el usuario
// cambia de pestaña. A diferencia del escritorio, acá NO hay ningún
// binario que arrancar/parar: solo se guarda host+API Key (una vez) y de
// ahí en más es un cliente HTTP puro contra la app oficial de Syncthing.
// NUEVO (auditoría -- hallazgo MEDIO #6): varios templates de este archivo
// interpolan datos que vienen de OTROS DISPOSITIVOS en la red local (label
// de carpeta ofrecida, nombre de dispositivo, nombre de archivo en
// conflicto) directo en innerHTML -- un dispositivo Syncthing malicioso en
// la misma red podría anunciar, por ejemplo, un label de carpeta con HTML
// embebido y ejecutarlo en este WebView (que tiene invoke() disponible).
// Se escapan esos valores antes de interpolarlos, en vez de reescribir
// cada template a el()/textContent (cambio más grande, mismo resultado).
function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Estado a nivel de módulo (no local a render()) -- NUEVO (Hub con
// tarjetas en vivo, propuesta de diseño aprobada): getWidgetSummary(),
// más abajo, necesita leer el último estado ya cargado por refreshAll()
// desde AFUERA de render() (main.js lo llama para pintar la tarjeta del
// Hub) -- mismo motivo/patrón que S en LectorDocs/ui.js.
let S = null;

registerRenderer("syncmanager", {
    render(tool, area) {
        const root = el("div", { className: "sm-root" });
        area.appendChild(root);

        S = {
            config: { host: "http://127.0.0.1:8384", api_key: "" },
            status: null,
            folders: [],
            folderStatus: {},
            drafts: {}, // texto a medio escribir, sobrevive a los refrescos
            pending: {},
            devices: [],
            connections: {},
            qr: null,
            showQr: false,
            // NUEVO: conflictos de sincronización y archivos duplicados
            // (pedido del usuario -- las playlists se duplican en Poweramp
            // cuando Syncthing genera copias .sync-conflict-*). Requiere el
            // permiso "Acceso a todos los archivos" para leer la carpeta real
            // que sincroniza Syncthing-Android (ver storage.rs).
            hasStorageAccess: null, // null = todavía no se consultó
            showMaint: false,
            conflicts: null,
            duplicates: null,
            maintBusy: false,
            maintError: "",
            // NUEVO (F3 -- bug reportado "Connection refused"): resultado
            // de sync_diagnose cuando el status falla ("not_installed" /
            // "not_running" / "unreachable") -- permite una pantalla de
            // guía en vez del dump crudo del error.
            diagnose: null,
            retryBusy: false,
        };

        function fmtBytes(n) {
            if (!n && n !== 0) return "";
            const units = ["B", "KB", "MB", "GB", "TB"];
            let i = 0, v = n;
            while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
            return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
        }

        async function loadConfig() {
            S.config = await invoke("sync_get_config");
        }

        async function refreshAll() {
            if (!S.config || !S.config.api_key) { renderView(); return; }
            S.status = await invoke("sync_status");
            if (S.status.connected) {
                S.diagnose = null;
                const [folders, pending, devices, connections] = await Promise.all([
                    invoke("sync_get_folders").catch(() => []),
                    invoke("sync_pending_folders").catch(() => ({})),
                    invoke("sync_get_devices").catch(() => []),
                    invoke("sync_connections").catch(() => ({ connections: {} })),
                ]);
                S.folders = folders || [];
                S.pending = pending || {};
                S.devices = devices || [];
                S.connections = (connections && connections.connections) || {};
                S.folders.forEach(f => {
                    invoke("sync_get_folder_status", { id: f.id })
                        .then(st => { S.folderStatus[f.id] = st; renderView(); })
                        .catch(() => {});
                });
            } else {
                // NUEVO (F3): distinguir no-instalado / parado / corriendo-
                // pero-mudo para poder guiar al usuario (ver renderDisconnected).
                try { S.diagnose = await invoke("sync_diagnose"); } catch (e) { S.diagnose = null; }
            }
            renderView();
        }

        // ── Pantalla de conexión (sin API Key todavía) ──────────
        function renderConnectForm() {
            root.innerHTML = "";
            const wrap = el("div", { className: "sm-connect" });
            wrap.innerHTML = `
                <p class="sm-lead">Conectá con Syncthing en este teléfono</p>
                <p class="sm-hint"><b>1.</b> Abrí la app de <b>Syncthing</b> y dejala corriendo (su servicio se
                detiene si la cerrás del todo).<br>
                <b>2.</b> Ahí: Ajustes → Interfaz Web → copiá el <b>API Key</b>.<br>
                <b>3.</b> Pegalo acá abajo y tocá Conectar.</p>
            `;
            // NUEVO (F3): si Syncthing está instalado, ofrecer abrirlo
            // directo desde acá (mismo diagnóstico que la pantalla de
            // desconexión; si no está instalado, abre su ficha de tienda).
            const openBtn = el("button", { textContent: "Abrir Syncthing" });
            openBtn.onclick = async () => {
                try { await invoke("sync_launch_syncthing"); }
                catch (e) { ctx.toast(String(e), { type: "error" }); }
            };
            wrap.appendChild(openBtn);
            const hostRow = el("div", { className: "input-row" });
            const hostInp = el("input", { type: "text", id: "sm-host", value: S.drafts.host ?? ((S.config && S.config.host) || "http://127.0.0.1:8384") });
            hostRow.append(lbl("Dirección", "sm-host"), hostInp);

            const keyRow = el("div", { className: "input-row" });
            const keyInp = el("input", { type: "text", id: "sm-key", placeholder: "API Key", value: S.drafts.key ?? "" });
            hostInp.oninput = () => { S.drafts.host = hostInp.value; };
            keyInp.oninput = () => { S.drafts.key = keyInp.value; };
            keyRow.append(lbl("API Key", "sm-key"), keyInp);

            const err = el("p", { className: "sm-error hidden" });

            const btn = el("button", { className: "primary", textContent: "Conectar" });
            btn.onclick = async () => {
                if (!keyInp.value.trim()) { keyInp.focus(); return; }
                btn.disabled = true; btn.textContent = "Conectando...";
                err.classList.add("hidden");
                try {
                    await invoke("sync_set_config", { host: hostInp.value.trim(), apiKey: keyInp.value.trim() });
                    await loadConfig();
                    await refreshAll();
                    if (!S.status || !S.status.connected) {
                        err.textContent = (S.status && S.status.error) || "No se pudo conectar";
                        err.classList.remove("hidden");
                    }
                } catch (e) {
                    err.textContent = String(e);
                    err.classList.remove("hidden");
                } finally {
                    btn.disabled = false; btn.textContent = "Conectar";
                }
            };

            wrap.append(hostRow, keyRow, err, btn);
            root.appendChild(wrap);
        }

        // ── Estado de conexión ───────────────────────────────────
        function renderStatusCard() {
            const st = S.status;
            const ok = !!(st && st.connected);
            const card = el("div", { className: "sm-card sm-status" });
            card.innerHTML = ok
                ? `<div class="sm-status-dot ok"></div>
                   <div><div class="sm-status-title">Conectado</div>
                   <div class="sm-status-sub">Syncthing ${escapeHtml(st.version || "")}</div></div>`
                : `<div class="sm-status-dot bad"></div>
                   <div><div class="sm-status-title">Sin conexión</div>
                   <div class="sm-status-sub">${escapeHtml((st && st.error) || "Revisá que Syncthing esté abierto")}</div></div>`;
            return card;
        }

        // ── Carpetas ofrecidas por otros dispositivos ───────────
        function renderPending() {
            const ids = Object.keys(S.pending || {});
            if (!ids.length) return null;
            const wrap = el("div", { className: "sm-section" });
            wrap.appendChild(el("div", { className: "sm-section-title", textContent: "Carpetas ofrecidas" }));
            ids.forEach(id => {
                const offeredBy = (S.pending[id] && S.pending[id].offeredBy) || {};
                Object.entries(offeredBy).forEach(([deviceId, info]) => {
                    const label = (info && info.label) || id;
                    const suggestedPath = `/storage/emulated/0/Syncthing/${label}`;
                    const row = el("div", { className: "sm-card sm-pending" });
                    row.innerHTML = `
                        <div class="sm-pending-name">${window.AlejoIcons ? window.AlejoIcons.glyph("folder", 16) : ""} ${escapeHtml(label)}</div>
                        <div class="sm-pending-sub">ofrecida por ${escapeHtml(deviceId.slice(0, 7))}…</div>
                        <div class="input-row"><input type="text" class="sm-accept-path" aria-label="Carpeta en este teléfono" value="${escapeHtml(suggestedPath)}"></div>
                        <div class="sm-row-actions">
                          <button class="sm-accept-btn primary">Aceptar</button>
                          <button class="sm-dismiss-btn">Ignorar</button>
                        </div>`;
                    const pathInp = row.querySelector(".sm-accept-path");
                    const draftKey = `${id}:${deviceId}`;
                    if (draftKey in S.drafts) pathInp.value = S.drafts[draftKey];
                    pathInp.oninput = () => { S.drafts[draftKey] = pathInp.value; };
                    row.querySelector(".sm-accept-btn").onclick = async (e) => {
                        const path = row.querySelector(".sm-accept-path").value.trim();
                        e.target.disabled = true;
                        try { await invoke("sync_accept_pending_folder", { id, path, label, deviceId }); await refreshAll(); }
                        catch (err) { alert("Error: " + err); e.target.disabled = false; }
                    };
                    row.querySelector(".sm-dismiss-btn").onclick = async (e) => {
                        e.target.disabled = true;
                        try { await invoke("sync_dismiss_pending_folder", { id, label, deviceId }); await refreshAll(); }
                        catch (err) { alert("Error: " + err); e.target.disabled = false; }
                    };
                    wrap.appendChild(row);
                });
            });
            return wrap;
        }

        // ── Carpetas sincronizadas ───────────────────────────────
        function renderFolders() {
            const wrap = el("div", { className: "sm-section" });
            wrap.appendChild(el("div", { className: "sm-section-title", textContent: `Carpetas (${S.folders.length})` }));
            if (!S.folders.length) {
                wrap.appendChild(el("p", { className: "sm-empty", textContent: "Sin carpetas configuradas todavía -- agregalas desde la app de Syncthing." }));
                return wrap;
            }
            S.folders.forEach(f => {
                const stt = S.folderStatus[f.id];
                const state = f.paused ? "Pausada" : ((stt && stt.state) || "…");
                const row = el("div", { className: "sm-card sm-folder" });
                row.innerHTML = `
                    <div class="sm-folder-main">
                        <div class="sm-folder-name">${window.AlejoIcons ? window.AlejoIcons.glyph("folder", 16) : ""} ${escapeHtml(f.label || f.id)}</div>
                        <div class="sm-folder-sub">${escapeHtml(state)}${stt ? " · " + fmtBytes(stt.globalBytes) : ""}</div>
                    </div>`;
                const actions = el("div", { className: "sm-row-actions" });
                const pauseBtn = el("button", { textContent: f.paused ? "Reanudar" : "Pausar" });
                pauseBtn.onclick = async () => {
                    pauseBtn.disabled = true;
                    try { await invoke("sync_set_folder_paused", { id: f.id, paused: !f.paused }); await refreshAll(); }
                    catch (e) { alert("Error: " + e); pauseBtn.disabled = false; }
                };
                const scanBtn = el("button", { textContent: "Reescanear" });
                scanBtn.onclick = async () => {
                    scanBtn.disabled = true;
                    try { await invoke("sync_rescan_folder", { id: f.id }); } catch (e) { alert("Error: " + e); }
                    scanBtn.disabled = false;
                };
                actions.append(pauseBtn, scanBtn);
                row.appendChild(actions);

                // NUEVO: "Recibir solamente" -- pedido del usuario para que
                // los cambios hechos a mano en el celular (o los que hace
                // Poweramp al tocar los archivos) dejen de mandarse de vuelta
                // al resto de los dispositivos y de generar conflictos. Con
                // este modo el celular solo recibe, nunca sube ediciones
                // locales -- el PC sigue siendo la fuente de verdad.
                const modeRow = el("div", { className: "sm-folder-mode" });
                const isReceiveOnly = f.type === "receiveonly";
                modeRow.innerHTML = `
                    <label class="sm-switch-row">
                        <span>Recibir solamente <span class="sm-hint-inline">(los cambios en el cel no se suben, evita conflictos)</span></span>
                        <input type="checkbox" class="sm-receiveonly-toggle" ${isReceiveOnly ? "checked" : ""}>
                    </label>`;
                const toggle = modeRow.querySelector(".sm-receiveonly-toggle");
                toggle.onchange = async () => {
                    toggle.disabled = true;
                    try {
                        await invoke("sync_set_folder_type", { id: f.id, folderType: toggle.checked ? "receiveonly" : "sendreceive" });
                        await refreshAll();
                    } catch (e) {
                        alert("Error: " + e);
                        toggle.checked = !toggle.checked;
                        toggle.disabled = false;
                    }
                };
                row.appendChild(modeRow);

                wrap.appendChild(row);
            });
            return wrap;
        }

        // ── Mantenimiento: conflictos y duplicados ──────────────
        function fmtDate(secs) {
            if (!secs) return "";
            try { return new Date(secs * 1000).toLocaleString(); } catch { return ""; }
        }

        async function ensureStorageAccess() {
            try { S.hasStorageAccess = await invoke("sync_check_storage_permission"); }
            catch { S.hasStorageAccess = false; }
        }

        async function loadMaint() {
            S.maintBusy = true; S.maintError = ""; renderView();
            try {
                await ensureStorageAccess();
                if (!S.hasStorageAccess) {
                    S.conflicts = null; S.duplicates = null;
                    return;
                }
                const [conflicts, duplicates] = await Promise.all([
                    invoke("sync_list_conflicts"),
                    invoke("sync_find_duplicate_files"),
                ]);
                S.conflicts = conflicts || [];
                S.duplicates = duplicates || [];
            } catch (e) {
                S.maintError = String(e);
            } finally {
                S.maintBusy = false; renderView();
            }
        }

        async function toggleMaint() {
            S.showMaint = !S.showMaint;
            if (S.showMaint && S.conflicts === null && S.duplicates === null) {
                await loadMaint();
            } else {
                renderView();
            }
        }

        function renderConflictGroup(g) {
            const card = el("div", { className: "sm-card sm-conflict" });
            const head = el("div", { className: "sm-conflict-head" });
            head.innerHTML = `<div class="sm-conflict-name">${window.AlejoIcons ? window.AlejoIcons.glyph("alert", 16) : ""} ${escapeHtml(g.file_name)}</div>
                <div class="sm-conflict-sub">${escapeHtml(g.folder_label)} · ${g.variants.length} versiones</div>`;
            card.appendChild(head);
            const list = el("div", { className: "sm-conflict-variants" });
            g.variants.forEach(v => {
                const row = el("div", { className: "sm-variant-row" });
                row.innerHTML = `
                    <div class="sm-variant-info">
                        <div>${v.is_original ? "Original" : escapeHtml(v.device_name || v.device_short_id || "conflicto")}</div>
                        <div class="sm-variant-sub">${fmtDate(v.modified_secs)} · ${fmtBytes(v.size_bytes)}</div>
                    </div>
                    <button class="sm-keep-btn">Quedarme con esta</button>`;
                row.querySelector(".sm-keep-btn").onclick = async (e) => {
                    const ok = await ctx.confirmDialog({ message: "Se va a aplicar esta versión y borrar las demás copias. ¿Continuar?", confirmLabel: "Continuar", danger: true });
                    if (!ok) return;
                    e.target.disabled = true;
                    try {
                        await invoke("sync_resolve_conflict", {
                            folderId: g.folder_id,
                            basePath: g.base_path,
                            keepPath: v.path,
                            allPaths: g.variants.map(x => x.path),
                        });
                        await loadMaint();
                    } catch (err) { alert("Error: " + err); e.target.disabled = false; }
                };
                list.appendChild(row);
            });
            card.appendChild(list);
            return card;
        }

        function renderDuplicateGroup(g) {
            const card = el("div", { className: "sm-card sm-conflict" });
            const head = el("div", { className: "sm-conflict-head" });
            head.innerHTML = `<div class="sm-conflict-name">${window.AlejoIcons ? window.AlejoIcons.glyph("copy", 16) : ""} Archivos duplicados</div>
                <div class="sm-conflict-sub">${escapeHtml(g.folder_label)} · ${g.paths.length} copias · ${fmtBytes(g.size_bytes)} c/u</div>`;
            card.appendChild(head);
            const list = el("div", { className: "sm-conflict-variants" });
            g.paths.forEach(p => {
                const name = p.split("/").pop();
                const row = el("div", { className: "sm-variant-row" });
                row.innerHTML = `
                    <div class="sm-variant-info">
                        <div>${escapeHtml(name)}</div>
                        <div class="sm-variant-sub">${escapeHtml(p)}</div>
                    </div>
                    <button class="sm-keep-btn">Quedarme con esta</button>`;
                row.querySelector(".sm-keep-btn").onclick = async (e) => {
                    const rest = g.paths.filter(x => x !== p);
                    const ok = await ctx.confirmDialog({ message: `Se van a borrar ${rest.length} copia(s), dejando solo esta. ¿Continuar?`, confirmLabel: "Continuar", danger: true });
                    if (!ok) return;
                    e.target.disabled = true;
                    try { await invoke("sync_delete_files", { paths: rest }); await loadMaint(); }
                    catch (err) { alert("Error: " + err); e.target.disabled = false; }
                };
                list.appendChild(row);
            });
            card.appendChild(list);
            return card;
        }

        function renderMaintSection() {
            const wrap = el("div", { className: "sm-section" });
            wrap.appendChild(el("div", { className: "sm-section-title", textContent: "Conflictos y duplicados" }));

            if (S.hasStorageAccess === false) {
                const permCard = el("div", { className: "sm-card sm-perm" });
                permCard.innerHTML = `
                    <div>
                        <div class="sm-status-title">Falta un permiso</div>
                        <div class="sm-status-sub">Para revisar archivos duplicados y conflictos de sincronización
                        hace falta darle a Atelier acceso a "Todos los archivos" -- Android lo pide así
                        desde la versión 11 para poder leer la carpeta que sincroniza Syncthing.</div>
                    </div>`;
                const btn = el("button", { className: "primary", textContent: "Dar permiso" });
                btn.onclick = async () => {
                    try { await invoke("sync_request_storage_permission"); } catch (e) { alert("Error: " + e); }
                };
                const wrap2 = el("div", { className: "sm-perm-wrap" });
                wrap2.append(permCard, btn);
                wrap.appendChild(wrap2);
                return wrap;
            }

            if (S.maintBusy) {
                wrap.appendChild(el("p", { className: "sm-empty", textContent: "Buscando..." }));
                return wrap;
            }
            if (S.maintError) {
                wrap.appendChild(el("p", { className: "sm-error", textContent: S.maintError }));
                return wrap;
            }

            const refreshRow = el("button", { textContent: "↻ Volver a buscar" });
            refreshRow.onclick = () => loadMaint();
            wrap.appendChild(refreshRow);

            const conflicts = S.conflicts || [];
            const duplicates = S.duplicates || [];
            if (!conflicts.length && !duplicates.length) {
                wrap.appendChild(el("p", { className: "sm-empty", textContent: "No se encontraron conflictos ni duplicados." }));
                return wrap;
            }
            conflicts.forEach(g => wrap.appendChild(renderConflictGroup(g)));
            duplicates.forEach(g => wrap.appendChild(renderDuplicateGroup(g)));
            return wrap;
        }

        // ── Dispositivos ─────────────────────────────────────────
        function renderDevices() {
            const others = S.devices.filter(d => d.deviceID !== (S.status && S.status.my_id));
            const wrap = el("div", { className: "sm-section" });
            wrap.appendChild(el("div", { className: "sm-section-title", textContent: `Dispositivos (${others.length})` }));
            others.forEach(d => {
                const conn = S.connections[d.deviceID];
                const online = !!(conn && conn.connected);
                const row = el("div", { className: "sm-card sm-device" });
                row.innerHTML = `
                    <div class="sm-device-dot ${online ? "ok" : ""}"></div>
                    <div><div class="sm-device-name">${escapeHtml(d.name || d.deviceID.slice(0, 7))}</div>
                    <div class="sm-device-sub">${online ? "Conectado" : "Desconectado"}</div></div>`;
                wrap.appendChild(row);
            });
            return wrap;
        }

        async function toggleQr() {
            S.showQr = !S.showQr;
            if (S.showQr && !S.qr) {
                try { S.qr = await invoke("sync_my_id_qr"); } catch (e) { S.qr = null; }
            }
            renderView();
        }

        // ── Vista principal (ya conectado) ───────────────────────
        function renderConnected() {
            root.innerHTML = "";
            const toolbar = el("div", { className: "sm-toolbar" });
            const refreshBtn = el("button", { textContent: "Actualizar" });
            refreshBtn.onclick = () => refreshAll();
            const qrBtn = el("button", { textContent: S.showQr ? "Ocultar QR" : "Emparejar (QR)" });
            qrBtn.onclick = toggleQr;
            const maintBtn = el("button", { textContent: S.showMaint ? "Ocultar" : "Duplicados" });
            maintBtn.onclick = toggleMaint;
            toolbar.append(refreshBtn, qrBtn, maintBtn);
            root.appendChild(toolbar);

            root.appendChild(renderStatusCard());

            if (S.showQr) {
                const qrWrap = el("div", { className: "sm-qr-wrap" });
                if (S.qr) {
                    qrWrap.innerHTML = S.qr;
                    if (S.status && S.status.my_id) qrWrap.appendChild(el("p", { className: "sm-qr-id", textContent: S.status.my_id }));
                } else {
                    qrWrap.textContent = "Generando...";
                }
                root.appendChild(qrWrap);
            }

            if (S.showMaint) {
                root.appendChild(renderMaintSection());
            }

            if (S.status && S.status.connected) {
                const pendingSection = renderPending();
                if (pendingSection) root.appendChild(pendingSection);
                root.appendChild(renderFolders());
                root.appendChild(renderDevices());
            }

            const forget = el("button", { className: "sm-forget", textContent: "Olvidar conexión" });
            forget.onclick = async () => {
                const ok = await ctx.confirmDialog({ message: "¿Olvidar el API Key guardado?", confirmLabel: "Olvidar", danger: true });
                if (!ok) return;
                await invoke("sync_set_config", { host: S.config.host, apiKey: "" });
                await loadConfig();
                renderView();
            };
            root.appendChild(forget);
        }

        // ── Pantalla de desconexión con diagnóstico (F3) ─────────
        // Reemplaza al "Sin conexión" con el dump crudo del error: el caso
        // reportado ("Connection refused") casi siempre es "la app de
        // Syncthing no está corriendo" -- esta pantalla lo detecta y da
        // los pasos exactos (abrir la app, esperar, reintentar).
        function renderDisconnected() {
            root.innerHTML = "";
            const wrap = el("div", { className: "sm-connect" });
            const d = S.diagnose;
            const kind = d ? d.kind : "unreachable";
            const title = kind === "not_installed" ? "Syncthing no está instalado"
                : kind === "not_running" ? "Syncthing no está corriendo"
                : "Sin conexión con Syncthing";
            const lead = el("p", { className: "sm-lead", textContent: title });
            const hint = el("p", { className: "sm-hint", textContent: d ? d.message : "Verificando..." });
            wrap.append(lead, hint);

            const actions = el("div", { className: "sm-row-actions" });

            if (kind === "not_installed") {
                const install = el("button", { className: "primary", textContent: "Instalar Syncthing" });
                install.onclick = async () => {
                    try { await invoke("sync_launch_syncthing"); }
                    catch (e) { ctx.toast(String(e), { type: "error" }); }
                };
                actions.appendChild(install);
            } else if (kind === "not_running") {
                const open = el("button", { className: "primary", textContent: "Abrir Syncthing" });
                open.onclick = async () => {
                    open.disabled = true;
                    try {
                        await invoke("sync_launch_syncthing");
                        ctx.toast("Abrila y esperá unos segundos -- reintento solo", { type: "" });
                        // El REST de Syncthing tarda unos segundos en
                        // levantar después de abrir la app: un reintento
                        // automático le ahorra al usuario el paso manual.
                        setTimeout(() => { refreshAll(); }, 4000);
                    } catch (e) {
                        ctx.toast(String(e), { type: "error" });
                    } finally {
                        setTimeout(() => { open.disabled = false; }, 4000);
                    }
                };
                actions.appendChild(open);
            }

            const retry = el("button", { textContent: S.retryBusy ? "Reintentando..." : "Reintentar ahora" });
            retry.onclick = async () => {
                if (S.retryBusy) return;
                S.retryBusy = true;
                renderDisconnected();
                await refreshAll();
                S.retryBusy = false;
            };
            actions.appendChild(retry);
            wrap.appendChild(actions);

            const details = el("p", { className: "sm-hint", textContent: `Dirección: ${(S.config && S.config.host) || ""}` });
            details.style.opacity = ".75";
            const forget = el("button", { textContent: "Cambiar dirección o API Key", className: "sm-forget" });
            forget.onclick = async () => {
                await invoke("sync_set_config", { host: S.config.host, apiKey: "" });
                await loadConfig();
                renderView();
            };
            wrap.append(details, forget);
            root.appendChild(wrap);
        }

        function renderView() {
            // El refresco de fondo no debe borrar el campo que se está editando.
            const active = document.activeElement;
            if (root.contains(active) && active.matches("input:not([type=checkbox]), textarea, select")) return;
            if (!S.config || !S.config.api_key) renderConnectForm();
            else if (S.status && !S.status.connected) renderDisconnected();
            else renderConnected();
        }

        (async () => {
            await loadConfig();
            renderView();
            await refreshAll();
            // NUEVO (auditoría -- hallazgo MEDIO #5): SyncManager es
            // persistente -- sin chequear si el contenedor está realmente
            // visible, este poll seguía pegándole a la API REST de
            // Syncthing cada 10s en segundo plano indefinidamente, aunque
            // el usuario nunca vuelva a abrir esta herramienta.
            setInterval(() => { if (S.config && S.config.api_key && area.style.display !== "none") refreshAll(); }, 10000);
        })();
    },
    onOutput() {},
    onDone() {},
    // NUEVO (Hub con tarjetas en vivo, propuesta de diseño aprobada): el
    // Hub llama esto (si existe) para pintar la tarjeta ancha de
    // Sincronización sin tener que abrir la herramienta -- reusa el
    // último S.status que refreshAll() ya cargó (cada 10s), no dispara
    // ningún request de red propio. null mientras todavía no cargó nada
    // (primera vez, antes del primer refreshAll) o si nunca se configuró
    // host/API key -- el Hub cae a una tarjeta compacta normal.
    getWidgetSummary() {
        if (!S || !S.config?.api_key) return null;
        if (!S.status) return { title: "Sincronización", subtitle: "Consultando..." };
        const summary = {
            title: "Sincronización",
            subtitle: S.status.connected ? "Al día" : (S.status.error || "Desconectado"),
        };
        // NUEVO (pedido del usuario -- widget del Hub con acción rápida):
        // solo se ofrece si ya hay carpetas conocidas (S.folders, cargado
        // por el refreshAll() de esta misma herramienta cada 10s) -- el
        // botón queda del lado del Hub, pero la acción en sí (qué invoke
        // llamar, qué carpetas están pausadas) la decide esta herramienta,
        // que es quien conoce ese estado.
        if (S.status.connected && S.folders?.length) {
            const allPaused = S.folders.every(f => f.paused);
            summary.actions = [{
                label: allPaused ? "Reanudar sync" : "Pausar sync",
                onTap: async () => {
                    try { await invoke("sync_set_all_paused", { paused: !allPaused }); }
                    catch (e) { /* el Hub no tiene dónde mostrar el error -- se verá reflejado (o no) en el próximo refresh */ }
                    await refreshAll();
                },
            }];
        }
        return summary;
    },
});
