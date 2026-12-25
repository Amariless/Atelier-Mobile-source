// ui.js — Configuración: estado del proyecto + auto-actualización.
//
// Sin Play Store de por medio -- "actualizar" acá compara la versión
// instalada contra el último Release de GitHub (ver update.rs) y, si hay
// una más nueva, la DESCARGA nosotros mismos (ver
// download_and_install_update en update.rs) y le pide al sistema que la
// instale (ver installer.rs, FileProvider + Intent por JNI) -- Android
// igual va a pedir confirmación humana para instalar (no hay forma de
// saltarse eso, ni con esta app ni con ninguna otra fuera de una store),
// pero al menos no hace falta salir al navegador ni volver a abrir el
// archivo a mano.
registerRenderer("settings", {
    render(tool, area) {
        const wrap = el("div", { className: "st-wrap" });
        area.appendChild(wrap);

        // NUEVO (selector de carpeta nativo, pedido del usuario): las
        // herramientas que necesitan una carpeta ya no la piden con un
        // campo de texto propio -- se eligen acá, con el picker nativo de
        // Android (ctx.pickFolder(), ver main.js), y quedan listadas en
        // una sola tarjeta. Array-driven a propósito: sumar una carpeta
        // más (ej. cuando se fusionen Lector de PDF/Libros) es agregar
        // una entrada acá, no repetir el bloque entero.
        // NUEVO (bug real reportado por el usuario): antes había 2 entradas
        // acá ("...--PDF" y "...--Libros") con carpetas independientes --
        // el usuario configuró una sola pensando que aplicaba a las 2
        // pestañas de Lector de Documentos (que se presenta como UNA sola
        // herramienta) y la pestaña Libros seguía apuntando a su carpeta
        // default vacía. Ahora es una sola entrada -- ver epub.rs, donde
        // book_get_config ya lee siempre la carpeta compartida de pdf.rs
        // en vez de tener la suya propia.
        const FOLDERS = [
            { key: "music", label: "Descargar Música", get: () => invoke("dl_get_config"), set: (folder) => invoke("dl_set_config", { folder }) },
            { key: "pdf", label: "Lector de Documentos (PDF y Libros)", get: () => invoke("pdf_get_config"), set: (folder) => invoke("pdf_set_config", { folder }) },
            // NUEVO (pedido del usuario -- Creador de Texturas): mismo
            // patrón que Música/PDF, ver textures.rs (textures_get_config/
            // textures_set_config).
            { key: "texturas", label: "Creador de Texturas", get: () => invoke("textures_get_config"), set: (folder) => invoke("textures_set_config", { folder }) },
        ];

        wrap.innerHTML = `
            <div class="st-card">
                <div class="st-card-title">Carpetas</div>
                <div class="st-folder-list"></div>
            </div>
            <div class="st-card">
                <div class="st-card-title">Idioma</div>
                <select id="st-language" aria-label="Idioma"></select>
                <p class="st-update-msg">La app se recarga para aplicar el idioma.</p>
            </div>
            <div class="st-card">
                <div class="st-card-title">Versión</div>
                <div class="st-version" id="st-current-version">…</div>
                <button id="st-update-btn" class="primary">Buscar actualizaciones</button>
                <div class="st-progress hidden" id="st-progress"><div class="st-progress-bar" id="st-progress-bar"></div></div>
                <p class="st-update-msg" id="st-update-msg"></p>
            </div>
        `;

        // Idioma: "Automático" sigue al sistema (y si no lo tenemos, inglés).
        // Los nombres de los idiomas van sin traducir (translate="no") para
        // que cualquiera encuentre el suyo aunque la app esté en otro.
        const I18n = window.AtelierI18n;
        const langSel = wrap.querySelector("#st-language");
        langSel.appendChild(el("option", { value: "auto", textContent: `${I18n.t("Automático")} (${I18n.autoName})`, selected: I18n.choice === "auto" }));
        Object.entries(I18n.languages).forEach(([code, name]) => {
            langSel.appendChild(el("option", { value: code, textContent: name, selected: I18n.choice === code }));
        });
        langSel.querySelectorAll("option").forEach((o, i) => { if (i > 0) o.setAttribute("translate", "no"); });
        langSel.onchange = () => {
            I18n.set(langSel.value);
            location.reload();
        };

        const folderList = wrap.querySelector(".st-folder-list");
        const pathElByKey = {};
        FOLDERS.forEach(f => {
            const row = el("div", { className: "st-folder-row" });
            row.innerHTML = `
                <div class="st-folder-info">
                    <div class="st-folder-label">${f.label}</div>
                    <div class="st-folder-path">…</div>
                </div>
                <button class="st-folder-btn">Cambiar</button>`;
            const pathEl = row.querySelector(".st-folder-path");
            pathElByKey[f.key] = pathEl;
            const btn = row.querySelector(".st-folder-btn");
            f.get().then(cfg => { pathEl.textContent = cfg.folder; }).catch(() => { pathEl.textContent = "?"; });
            btn.onclick = async () => {
                btn.disabled = true;
                const original = btn.textContent;
                btn.textContent = "Elegí una carpeta…";
                const path = await ctx.pickFolder(f.key);
                btn.textContent = original;
                btn.disabled = false;
                if (!path) return; // canceló, o no se pudo resolver la carpeta elegida
                try {
                    await f.set(path);
                    pathEl.textContent = path;
                } catch (e) { alert("No se pudo guardar la carpeta: " + e); }
            };
            folderList.appendChild(row);
        });

        // NUEVO -- ver la nota grande en main.js/FolderPicker.kt: si el
        // proceso de la app se reinició a mitad del picker nativo (pasa
        // de verdad, confirmado en vivo), el resultado quedó pendiente
        // del lado Kotlin sin que nadie lo consuma todavía. Al entrar a
        // esta pantalla se revisa una vez si quedó algo así, y si
        // corresponde a una de las carpetas de acá arriba, se aplica
        // solo -- el usuario no debería tener que volver a elegir la
        // carpeta de nuevo por un reinicio que no fue su culpa.
        ctx.checkPendingFolderPick().then(res => {
            if (!res || !res.path) return;
            const f = FOLDERS.find(x => x.key === res.key);
            const pathEl = pathElByKey[res.key];
            if (!f || !pathEl) return;
            f.set(res.path).then(() => { pathEl.textContent = res.path; }).catch(e => alert("No se pudo guardar la carpeta: " + e));
        });

        const btn = wrap.querySelector("#st-update-btn");
        const msg = wrap.querySelector("#st-update-msg");
        const versionEl = wrap.querySelector("#st-current-version");
        const progressWrap = wrap.querySelector("#st-progress");
        const progressBar = wrap.querySelector("#st-progress-bar");

        function fmtMb(bytes) {
            return (bytes / (1024 * 1024)).toFixed(1);
        }

        async function downloadAndInstall(info) {
            btn.disabled = true;
            progressWrap.classList.remove("hidden");
            progressBar.style.width = "0%";
            msg.textContent = "Descargando…";
            msg.className = "st-update-msg";

            let unlisten = null;
            try {
                unlisten = await window.__TAURI__.event.listen("update-download-progress", (e) => {
                    const { downloaded, total, percent } = e.payload;
                    if (percent != null) {
                        progressBar.style.width = `${percent.toFixed(0)}%`;
                        msg.textContent = total
                            ? `Descargando… ${fmtMb(downloaded)} MB / ${fmtMb(total)} MB (${percent.toFixed(0)}%)`
                            : `Descargando… ${fmtMb(downloaded)} MB`;
                    }
                });
                await invoke("download_and_install_update", { url: info.apk_url });
                msg.textContent = "Listo -- confirmá la instalación en el diálogo del sistema.";
                msg.classList.add("st-update-msg--new");
            } catch (e) {
                msg.textContent = "Error al descargar/instalar: " + e;
                msg.classList.add("st-update-msg--error");
            } finally {
                if (unlisten) unlisten();
                progressWrap.classList.add("hidden");
                btn.disabled = false;
                btn.textContent = "Buscar actualizaciones";
                btn.onclick = checkUpdate;
            }
        }

        async function checkUpdate() {
            btn.disabled = true;
            const original = btn.textContent;
            btn.textContent = "Buscando...";
            msg.textContent = "";
            msg.className = "st-update-msg";
            try {
                const info = await invoke("check_for_update");
                versionEl.textContent = `v${info.current_version}`;
                msg.textContent = info.message;
                if (info.is_newer && info.apk_url) {
                    msg.classList.add("st-update-msg--new");
                    btn.textContent = `Descargar e instalar v${info.latest_version}`;
                    btn.disabled = false;
                    btn.onclick = () => downloadAndInstall(info);
                } else {
                    btn.textContent = original;
                    btn.disabled = false;
                    btn.onclick = checkUpdate;
                }
            } catch (e) {
                msg.textContent = "Error: " + e;
                msg.classList.add("st-update-msg--error");
                btn.textContent = original;
                btn.disabled = false;
            }
        }

        btn.onclick = checkUpdate;

        // Versión instalada visible de entrada, sin esperar al primer
        // chequeo -- checkUpdate() la vuelve a pisar con el mismo valor
        // (viene de env!("CARGO_PKG_VERSION"), no hace falta duplicar la
        // constante acá).
        invoke("check_for_update").then(info => {
            versionEl.textContent = `v${info.current_version}`;
        }).catch(() => {});
    },
    onOutput() {},
    onDone() {},
});
