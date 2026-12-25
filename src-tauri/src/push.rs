// push.rs — "Enviar a la PC" (F4c del rediseño).
//
// Sin servidor ni nube: la herramienta escribe (o lee) una carpeta que
// Syncthing ya sincroniza con la PC -- el transporte lo hace
// Syncthing-Android (ver syncthing.rs), acá solo hay archivos.
//
// Estructura dentro de la carpeta configurada (ej. "Compartida"):
//   to_pc/     -- lo que se envía desde el teléfono (Archivos y textos).
//   from_pc/   -- lo que el usuario suelta en la PC y quiere ver acá
//                 (bandeja "Recibidos").
// Separadas a propósito: si ambos sentidos vivieran en la misma carpeta,
// el teléfono vería sus propios envíos como "recibidos".
//
// Nombres: env_2026-10-02_14-30-12[_titulo].[ext] -- ordenables por
// fecha y legibles en la PC (mismo espíritu que el escritorio).
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PushConfig {
    pub folder: String,
    /// Marca por defecto al enviar desde el teléfono (quién lo mandó).
    pub device_name: String,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("push_config.json"))
}

#[tauri::command]
pub fn push_get_config(app: AppHandle) -> PushConfig {
    let Ok(path) = config_path(&app) else { return PushConfig::default() };
    crate::storage::read_json::<PushConfig>(&path).ok().flatten().unwrap_or_default()
}

#[tauri::command]
pub fn push_set_config(app: AppHandle, folder: String, device_name: String) -> Result<(), String> {
    let path = config_path(&app)?;
    let folder = folder.trim().to_string();
    // La carpeta entra en el scope de assets (la bandeja muestra imágenes
    // recibidas con convertFileSrc, igual que Música/Texturas).
    crate::storage::write_json(&path, &PushConfig { folder: folder.clone(), device_name: device_name.trim().to_string() })?;
    crate::refresh_asset_scope(&app);
    Ok(())
}

fn root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let cfg = push_get_config(app.clone());
    if cfg.folder.is_empty() {
        return Err("Configurá primero la carpeta sincronizada (Enviar → Ajustes).".to_string());
    }
    let root = PathBuf::from(&cfg.folder);
    if !root.exists() {
        return Err("La carpeta configurada ya no existe.".to_string());
    }
    Ok(root)
}

fn timestamp_name() -> String {
    // Sin dependencia de fecha: hora local vía libc sería más correcto,
    // pero un epoch legible no sirve para la PC -- se usa SystemTime +
    // offset del sistema? No: se formatea en el FRONTEND y se pasa el
    // nombre ya armado. Acá un fallback con epoch.
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("env_{secs}")
}

/// Texto/URL -> to_pc/<nombre>.txt con una cabecera simple (quién/cuándo/desde qué app).
#[tauri::command]
pub async fn push_send_text(app: AppHandle, name: String, text: String, source_app: String) -> Result<String, String> {
    let root = root_dir(&app)?;
    let dir = root.join("to_pc");
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("No se pudo crear {dir:?}: {e}"))?;
    let base = if name.trim().is_empty() { timestamp_name() } else { crate::storage::sanitize_filename(&name, "envio") };
    let file_name = format!("{base}.txt");
    let cfg = push_get_config(app.clone());
    let body = format!(
        "De: {}\nCuando: {} (epoch)\nDesde: {}\n\n{}",
        if cfg.device_name.is_empty() { "teléfono" } else { cfg.device_name.as_str() },
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        if source_app.is_empty() { "—" } else { source_app.as_str() },
        text
    );
    let path = dir.join(&file_name);
    // Atómico: la PC mira to_pc/ y no tiene que ver nunca un envío a medias.
    crate::storage::write_atomic(&path, body.as_bytes()).map_err(|e| format!("No se pudo escribir: {e}"))?;
    Ok(file_name)
}

/// Copia un archivo (compartido o elegido) a to_pc/ con nombre fechado.
#[tauri::command]
pub async fn push_send_file(app: AppHandle, src_path: String, name: String) -> Result<String, String> {
    let root = root_dir(&app)?;
    let dir = root.join("to_pc");
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("No se pudo crear {dir:?}: {e}"))?;
    let src = PathBuf::from(&src_path);
    if !src.is_file() {
        return Err("El archivo a enviar no existe.".to_string());
    }
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("bin").to_string();
    let base = if name.trim().is_empty() { timestamp_name() } else { crate::storage::sanitize_filename(&name, "envio") };
    let mut file_name = format!("{base}.{ext}");
    // No pisar un envío anterior con el mismo nombre.
    let mut i = 2;
    while dir.join(&file_name).exists() {
        file_name = format!("{base}-{i}.{ext}");
        i += 1;
    }
    let dst = dir.join(&file_name);
    tokio::task::spawn_blocking(move || crate::storage::copy_atomic(&src, &dst))
        .await
        .map_err(|e| format!("Error interno: {e}"))?
        .map_err(|e| format!("No se pudo copiar: {e}"))?;
    Ok(file_name)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceivedFile {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_at: i64,
}

/// Enviados recientes (to_pc/), para mostrarlos en la pestaña "Enviar".
#[tauri::command]
pub async fn push_list_sent(app: AppHandle) -> Result<Vec<ReceivedFile>, String> {
    let Ok(root) = root_dir(&app) else { return Ok(Vec::new()) };
    let dir = root.join("to_pc");
    list_dir(&dir).await
}

async fn list_dir(dir: &PathBuf) -> Result<Vec<ReceivedFile>, String> {
    let mut out = Vec::new();
    let Ok(mut entries) = tokio::fs::read_dir(dir).await else { return Ok(Vec::new()) };
    while let Ok(Some(entry)) = entries.next_entry().await {
        let path = entry.path();
        if path.is_dir() || crate::storage::is_atomic_tmp(&entry.file_name().to_string_lossy()) {
            continue;
        }
        let Ok(meta) = entry.metadata().await else { continue };
        let modified_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(ReceivedFile {
            name: entry.file_name().to_string_lossy().to_string(),
            path: path.to_string_lossy().to_string(),
            size_bytes: meta.len(),
            modified_at,
        });
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(out)
}

/// Bandeja "Recibidos": lo que aparezca en from_pc/ (lo que el usuario
/// soltó en la PC). Más recientes primero.
#[tauri::command]
pub async fn push_list_received(app: AppHandle) -> Result<Vec<ReceivedFile>, String> {
    let Ok(root) = root_dir(&app) else { return Ok(Vec::new()) };
    list_dir(&root.join("from_pc")).await
}

/// Borra un recibido (con jail: solo dentro de from_pc/).
#[tauri::command]
pub async fn push_delete_received(app: AppHandle, name: String) -> Result<(), String> {
    let root = root_dir(&app)?;
    let safe = crate::storage::sanitize_filename(&name, "");
    if safe.is_empty() {
        return Err("Nombre inválido.".to_string());
    }
    let path = root.join("from_pc").join(&safe);
    let canon_dir = std::fs::canonicalize(root.join("from_pc")).map_err(|_| "No hay bandeja de recibidos.".to_string())?;
    let canon = std::fs::canonicalize(&path).map_err(|_| "Archivo no encontrado.".to_string())?;
    if !canon.starts_with(&canon_dir) {
        return Err("Ruta inválida.".to_string());
    }
    tokio::fs::remove_file(&canon).await.map_err(|e| format!("No se pudo borrar: {e}"))
}
