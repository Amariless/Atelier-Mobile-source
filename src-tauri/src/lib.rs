// lib.rs — shell de Atelier.
//
// Mismo patrón de descubrimiento de herramientas que la app de escritorio
// (alejo-tools/src-tauri/src/lib.rs): cada carpeta en tools/ con un
// tool.json válido es una herramienta; ui.js/style.css opcionales se leen
// tal cual y se mandan al frontend como texto plano (ver get_tool_ui /
// get_tool_style, y loadToolUi en src/main.js).
//
// DIFERENCIA real con el escritorio: tools/ NO se lee del disco en tiempo
// de ejecución. En Android, lo que tauri.conf.json empaqueta como
// "resources" queda dentro de assets/ del APK -- no es un filesystem
// normal, std::fs no puede leerlo ahí (solo el AssetManager de Android,
// vía JNI). En vez de escribir código de lectura distinto por plataforma,
// tools/ se embebe DENTRO DEL BINARIO en tiempo de compilación con
// rust-embed -- funciona idéntico en dev (Windows) y en el APK final. El
// costo es que un cambio en tools/ requiere recompilar, no hay "hot
// reload" editando archivos con la app corriendo -- aceptable acá porque,
// a diferencia del escritorio, ninguna herramienta de esta app depende de
// que el usuario edite tools/ a mano.
//
// A propósito NO se portó (no aplica en Android, o es exclusivo de
// Windows en el original): el sistema de "run_tool" que shellea tool.py
// con Python (ninguna herramienta de la v1 mobile lo necesita —
// SyncManager/Descargar Música son comandos Rust/plugin nativos propios,
// invocados directo desde cada ui.js), rfd (sin soporte mobile), bandeja
// del sistema, autostart, ventana sin bordes.
use std::collections::HashMap;
use rust_embed::RustEmbed;
use serde::{Deserialize, Serialize};

mod camera;
mod clock;
mod collections;
mod downloader;
mod epub;
mod expenses;
mod favorites;
mod folder_picker;
mod haptic;
mod installer;
mod links;
mod notes;
mod pomodoro;
mod pdf;
mod push;
mod scanner;
mod scene_prompts;
mod share;
mod storage;
mod syncthing;
mod textures;
mod tls;
mod update;

#[derive(RustEmbed)]
#[folder = "tools/"]
struct ToolsAssets;

fn read_embedded(path: &str) -> Option<String> {
    ToolsAssets::get(path).and_then(|f| String::from_utf8(f.data.into_owned()).ok())
}

fn embedded_exists(path: &str) -> bool {
    ToolsAssets::get(path).is_some()
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ToolInfo {
    pub id:          String,
    pub name:        String,
    pub icon:        String,
    pub description: String,
    pub input:       String,
    pub has_style:   bool,
    pub has_ui:      bool,
    pub persistent:  bool,
}

#[tauri::command]
fn list_tools() -> Vec<ToolInfo> {
    let mut ids: Vec<String> = ToolsAssets::iter()
        .filter_map(|path| path.strip_suffix("/tool.json").map(|s| s.to_string()))
        .collect();
    ids.sort();
    ids.dedup();

    let mut tools = Vec::new();
    for id in ids {
        let Some(json_str) = read_embedded(&format!("{id}/tool.json")) else { continue };
        let Ok(json) = serde_json::from_str::<serde_json::Value>(&json_str) else { continue };

        tools.push(ToolInfo {
            has_style:   embedded_exists(&format!("{id}/style.css")),
            has_ui:      embedded_exists(&format!("{id}/ui.js")),
            name:        json["name"].as_str().unwrap_or("Sin nombre").to_string(),
            // NUEVO: el campo ya no se usa para nada visual -- el ícono de
            // cada herramienta ahora es un SVG con color asignado por
            // `input` (ver src/icons.js, pedido explícito del usuario de
            // no usar más emoji en la app). Se mantiene el campo en la
            // struct/JSON por compatibilidad con tool.json existentes,
            // pero vacío por default.
            icon:        json["icon"].as_str().unwrap_or("").to_string(),
            description: json["description"].as_str().unwrap_or("").to_string(),
            input:       json["input"].as_str().unwrap_or("text").to_string(),
            persistent:  json["persistent"].as_bool().unwrap_or(false),
            id,
        });
    }

    // Orden desde tools-order.json -- mismo formato que en escritorio
    // (números con gaps, "_always_last" para fijar una al final).
    let order_json: Option<serde_json::Value> = read_embedded("tools-order.json")
        .and_then(|s| serde_json::from_str(&s).ok());

    let order_map: HashMap<String, i64> = order_json
        .as_ref()
        .and_then(|v| v.as_object())
        .map(|obj| {
            obj.iter()
                .filter(|(k, _)| !k.starts_with('_'))
                .filter_map(|(k, v)| v.as_i64().map(|n| (k.clone(), n)))
                .collect()
        })
        .unwrap_or_default();

    let always_last = order_json
        .as_ref()
        .and_then(|v| v["_always_last"].as_str().map(|s| s.to_lowercase()))
        .unwrap_or_else(|| "settings".to_string());

    tools.sort_by(|a, b| {
        let a_last = a.id.to_lowercase() == always_last;
        let b_last = b.id.to_lowercase() == always_last;
        if a_last && !b_last { return std::cmp::Ordering::Greater; }
        if b_last && !a_last { return std::cmp::Ordering::Less; }
        match (order_map.get(&a.id), order_map.get(&b.id)) {
            (Some(oa), Some(ob)) if oa != ob => oa.cmp(ob),
            (Some(_), Some(_)) => a.name.cmp(&b.name),
            (Some(_), None)    => std::cmp::Ordering::Less,
            (None, Some(_))    => std::cmp::Ordering::Greater,
            (None, None)       => a.name.cmp(&b.name),
        }
    });
    tools
}

#[tauri::command]
fn get_tool_style(tool_id: String) -> String {
    read_embedded(&format!("{tool_id}/style.css")).unwrap_or_default()
}

#[tauri::command]
fn get_tool_ui(tool_id: String) -> String {
    let ui = read_embedded(&format!("{tool_id}/ui.js")).unwrap_or_default();
    // vocab-en.js (opcional, hoy solo el generador de escenas): el vocabulario
    // en inglés va delante de ui.js, en el mismo ámbito, para que lo vea.
    match read_embedded(&format!("{tool_id}/vocab-en.js")) {
        Some(vocab) => format!("{vocab}\n{ui}"),
        None => ui,
    }
}

/// themes.css opcional (tools/Settings/themes.css) -- si todavía no existe
/// ninguna herramienta de Configuración portada, simplemente no hay nada
/// que aplicar y el frontend sigue con los valores por defecto de
/// styles.css (ver _applyTheme-equivalente ausente a propósito en esta
/// primera versión: todavía no hay selector de tema).
#[tauri::command]
fn get_themes_css() -> String {
    read_embedded("Settings/themes.css").unwrap_or_default()
}

/// NUEVO (auditoría de seguridad): el scope del asset protocol ya NO es
/// ["**"] en tauri.conf.json (eso, combinado con MANAGE_EXTERNAL_STORAGE,
/// dejaba servir CUALQUIER archivo del teléfono por asset:// a partir de
/// una sola XSS en el webview). Se arma en runtime con SOLO los
/// directorios que la app realmente expone por asset://: los privados de
/// la app (cache: previews de música, captures; data/local-data) y las
/// carpetas que el usuario configuró (Música para el reproductor,
/// Texturas para las colecciones). Se vuelve a llamar cuando el usuario
/// cambia alguna de esas carpetas (dl_set_config / textures_set_config).
pub fn refresh_asset_scope(app: &tauri::AppHandle) {
    use tauri::Manager;

    let scope = app.asset_protocol_scope();
    let allow = |p: std::path::PathBuf| {
        // Carpeta sin configurar todavía ("" = default en ambos configs):
        // nada que permitir, el gate del frontend la pide primero.
        if p.as_os_str().is_empty() {
            return;
        }
        let _ = scope.allow_directory(&p, true);
    };
    if let Ok(p) = app.path().app_cache_dir() { allow(p); }
    if let Ok(p) = app.path().app_data_dir() { allow(p); }
    if let Ok(p) = app.path().app_local_data_dir() { allow(p); }
    allow(downloader::music_dir(app));
    allow(textures::textures_dir(app));
}

/// Limpieza de arranque: si quedó el .apk de una actualización anterior
/// (update.rs ya no lo borra a los 45 s -- ver comentario ahí -- porque
/// si el usuario tarda en aceptar el diálogo del instalador, la URI
/// content:// dejaba de resolver y la instalación fallaba sin
/// explicación), se elimina ahora: a esta altura o se instaló o ya no
/// sirve. El nombre es fijo, ver update_apk_path en update.rs.
fn cleanup_stale_update_apk(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Ok(dir) = app.path().app_cache_dir() {
        let _ = std::fs::remove_file(dir.join("atelier-update.apk"));
    }
}

/// Los caches de la app (páginas escaneadas, archivos compartidos, fotos de
/// la cámara, previews de música) nunca se vaciaban y con el uso llenaban el
/// disco. Al arrancar se borra, en segundo plano, lo que tenga más de 7 días.
fn prune_caches(app: &tauri::AppHandle) {
    use tauri::Manager;
    let Ok(cache) = app.path().app_cache_dir() else { return };
    std::thread::spawn(move || {
        let week = std::time::Duration::from_secs(7 * 24 * 3600);
        for d in ["scanner", "share_in", "camera_capture", "dl_preview"] {
            storage::prune_older_than(&cache.join(d), week);
        }
    });
}

// NUEVO (auditoría -- contrato roto latente): main.js invoca `run_tool` y
// `kill_tool` (el patrón de ESCRITORIO: shellear tool.py con Python, que
// acá a propósito no existe) pero nunca estuvieron registrados en el
// invoke_handler -- hoy es inofensivo porque ninguna tool mobile usa el
// renderer "text", pero una tool futura sin `input` (default "text")
// mostraría "command run_tool not found" en pantalla. Se registran como
// no-ops con error claro: si algo llega acá es que una tool espera un
// backend de subproceso que la app móvil no tiene.
#[tauri::command]
fn run_tool(_tool_id: String, _args: Vec<String>) -> Result<(), String> {
    Err("Esta herramienta no tiene backend de subproceso en la app móvil.".to_string())
}

#[tauri::command]
fn kill_tool(_tool_id: String) -> Result<(), String> {
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            refresh_asset_scope(app.handle());
            cleanup_stale_update_apk(app.handle());
            prune_caches(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_tools,
            get_tool_style,
            get_tool_ui,
            get_themes_css,
            run_tool,
            kill_tool,
            // Favoritos del Hub (además de las herramientas "persistent")
            favorites::favorites_list,
            favorites::favorites_set,
            // SyncManager (cliente de Syncthing-Android)
            syncthing::sync_get_config,
            syncthing::sync_set_config,
            syncthing::sync_status,
            syncthing::sync_get_folders,
            syncthing::sync_get_folder_status,
            syncthing::sync_set_folder_paused,
            syncthing::sync_set_all_paused,
            syncthing::sync_rescan_folder,
            syncthing::sync_pending_folders,
            syncthing::sync_accept_pending_folder,
            syncthing::sync_dismiss_pending_folder,
            syncthing::sync_get_devices,
            syncthing::sync_connections,
            syncthing::sync_add_device,
            syncthing::sync_share_folder,
            syncthing::sync_my_id_qr,
            syncthing::sync_set_folder_type,
            syncthing::sync_list_conflicts,
            syncthing::sync_resolve_conflict,
            syncthing::sync_find_duplicate_files,
            syncthing::sync_delete_files,
            // F3: diagnóstico de conexión (Syncthing instalado/parado/ok)
            syncthing::sync_diagnose,
            syncthing::sync_launch_syncthing,
            storage::sync_check_storage_permission,
            storage::sync_request_storage_permission,
            // Haptics (F2 del rediseño: micro-vibraciones de ui-kit.js)
            haptic::haptic_feedback,
            // Aviso nativo al terminar una fase del Pomodoro
            pomodoro::pomodoro_alert,
            // Share unificado (F4: selector global de "qué hago con esto")
            share::share_take_pending_all,
            share::share_read_file_as_data_url,
            // Enviar a la PC (F4c: carpeta Syncthing bidireccional)
            push::push_get_config,
            push::push_set_config,
            push::push_send_text,
            push::push_send_file,
            push::push_list_sent,
            push::push_list_received,
            push::push_delete_received,
            // Leer después (F4b: cola de enlaces + lectura offline)
            links::links_list,
            links::links_add,
            links::links_mark_read,
            links::links_delete,
            links::links_fetch,
            links::links_save_content,
            // Escáner de Documentos (F4a: ML Kit + filtros + PDF)
            scanner::scanner_get_config,
            scanner::scanner_set_config,
            scanner::scan_start,
            scanner::scan_poll,
            scanner::scanner_export_pdf,
            // Descargar Música (yt-dlp vía youtubedl-android)
            downloader::dl_fetch_info,
            downloader::dl_search,
            downloader::dl_download,
            downloader::dl_preview,
            downloader::dl_take_pending_share_text,
            downloader::dl_get_config,
            downloader::dl_set_config,
            downloader::dl_list_downloads,
            downloader::dl_delete_file,
            downloader::dl_rename_file,
            // Selector de carpeta nativo (Settings, y cualquier
            // herramienta que necesite elegir una carpeta)
            folder_picker::pick_folder_start,
            folder_picker::pick_folder_poll,
            // Cámara nativa completa (Creador de Texturas)
            camera::camera_capture_start,
            camera::camera_capture_poll,
            camera::camera_read_as_data_url,
            // Reloj (Pomodoro + reloj mundial + clima)
            clock::pomodoro_get_config,
            clock::pomodoro_set_config,
            clock::clock_get_worldclock_config,
            clock::clock_set_worldclock_config,
            clock::clock_get_weather_config,
            clock::clock_set_weather_config,
            clock::clock_get_weather,
            // Ideas rápidas
            notes::notes_list,
            notes::notes_save,
            notes::notes_delete,
            notes::notes_categories_list,
            notes::notes_categories_save,
            notes::notes_categories_delete,
            // Gastos
            expenses::expenses_list,
            expenses::expenses_save,
            expenses::expenses_delete,
            expenses::expenses_set_currency,
            // Creador de Texturas
            textures::save_texture_png,
            textures::textures_get_config,
            textures::textures_set_config,
            collections::collections_list,
            collections::collections_create,
            collections::collections_rename,
            collections::collections_set_category,
            collections::collections_delete,
            collections::collections_list_images,
            collections::collections_add_image,
            collections::collections_remove_image,
            // Generador de Escenas
            scene_prompts::scene_prompts_list,
            scene_prompts::scene_prompts_save_all,
            // Lector de Documentos (PDF + Libros fusionados)
            pdf::pdf_get_config,
            pdf::pdf_set_config,
            pdf::pdf_list_folder,
            pdf::pdf_open,
            pdf::pdf_render_page,
            pdf::pdf_close,
            pdf::pdf_take_pending_uri,
            pdf::pdf_get_progress,
            pdf::pdf_set_progress,
            pdf::pdf_get_thumbnail,
            pdf::pdf_delete_file,
            pdf::pdf_rename_file,
            epub::book_get_config,
            epub::book_set_config,
            epub::book_list_folder,
            epub::book_open,
            epub::book_get_chapter,
            epub::book_close,
            epub::book_get_progress,
            epub::book_set_progress,
            epub::book_set_currently_reading,
            epub::book_get_preview,
            epub::book_delete_file,
            epub::book_rename_file,
            // Auto-actualización por GitHub Releases
            update::check_for_update,
            update::download_and_install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
