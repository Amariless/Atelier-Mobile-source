// collections.rs — "Colecciones" de Creador de Texturas (pedido del
// usuario): agrupar los sets de texturas generados bajo un nombre propio
// + categoría (madera, cemento, plástico...), en vez de que todo caiga
// suelto en la carpeta general de texturas.
//
// Cada colección es una CARPETA de verdad dentro de textures_dir() (ver
// textures.rs), nombrada como el nombre de la colección saneado --
// renombrar la colección renombra la carpeta (fs::rename, no copia+borra:
// instantáneo aunque la carpeta tenga varios archivos). El registro en sí
// (id, nombre, categoría, fechas) vive aparte en collections.json --
// necesario porque el nombre visible puede tener caracteres que no son
// válidos en un nombre de carpeta (se sanean con sanitize_folder_name),
// así que "nombre de la colección" y "nombre de la carpeta" no son
// siempre el mismo string.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

// sanitize_folder_name ahora vive en storage.rs (sanitize_filename) junto
// a la regex compartida -- antes estaba duplicada acá y en downloader.rs.
fn sanitize_folder_name(name: &str) -> String {
    crate::storage::sanitize_filename(name, "coleccion")
}

fn now_millis() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn rand_u16() -> u16 {
    static COUNTER: std::sync::atomic::AtomicU16 = std::sync::atomic::AtomicU16::new(0);
    COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
}

fn collections_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("collections.json"))
}

// No colapsar un error de parseo (archivo corrupto) a "vacío" -- eso
// borraría de facto todas las colecciones del usuario en la próxima
// escritura. Solo "no existe todavía" cuenta como lista vacía.
// (storage::read_json encapsula exactamente esa regla; storage_lock()
// serializa contra los otros comandos que hacen read-modify-write.)
fn read_all(app: &AppHandle) -> Result<Vec<Collection>, String> {
    let _guard = crate::storage::storage_lock();
    read_all_locked(app)
}

fn read_all_locked(app: &AppHandle) -> Result<Vec<Collection>, String> {
    let path = collections_path(app)?;
    match crate::storage::read_json::<Vec<Collection>>(&path)? {
        Some(items) => Ok(items),
        None => Ok(Vec::new()),
    }
}

// Escritura atómica vía archivo temporal + rename -- un crash o corte de
// energía a mitad de la escritura nunca deja collections.json truncado o
// corrupto (rename es atómico dentro del mismo filesystem). Ahora vía
// storage::write_json (helper común del proyecto).
fn write_all(app: &AppHandle, items: &[Collection]) -> Result<(), String> {
    let path = collections_path(app)?;
    crate::storage::write_json(&path, &items)
}

// NUEVO (auditoría -- hallazgo GRAVE): textures_dir() devuelve "" sin
// carpeta configurada, y con "" collection_dir() producía rutas RELATIVAS
// ("NombreColeccion") -- create/add/delete tocaban carpetas relativas al
// CWD del proceso (basura en un lugar sin sentido del APK) y, al
// configurar la carpeta después, todo lo creado "desaparecía". Todo
// comando que escribe usa este guard explícito.
fn require_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::textures::textures_dir(app);
    if dir.as_os_str().is_empty() {
        return Err("Configurá primero la carpeta de Texturas en la herramienta.".to_string());
    }
    Ok(dir)
}

fn collection_dir(app: &AppHandle, c: &Collection) -> PathBuf {
    crate::textures::textures_dir(app).join(sanitize_folder_name(&c.name))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionInfo {
    pub id: String,
    pub name: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub image_count: usize,
}

fn to_info(app: &AppHandle, c: &Collection) -> CollectionInfo {
    let dir = collection_dir(app, c);
    let image_count = std::fs::read_dir(&dir)
        .map(|rd| rd.filter_map(|e| e.ok()).filter(|e| e.path().is_file() && !crate::storage::is_atomic_tmp(&e.file_name().to_string_lossy())).count())
        .unwrap_or(0);
    CollectionInfo {
        id: c.id.clone(),
        name: c.name.clone(),
        category: c.category.clone(),
        created_at: c.created_at,
        updated_at: c.updated_at,
        image_count,
    }
}

#[tauri::command]
pub fn collections_list(app: AppHandle) -> Result<Vec<CollectionInfo>, String> {
    let mut items = read_all(&app)?;
    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(items.iter().map(|c| to_info(&app, c)).collect())
}

#[tauri::command]
pub fn collections_create(app: AppHandle, name: String, category: String) -> Result<CollectionInfo, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("El nombre de la colección no puede estar vacío.".to_string());
    }
    let _guard = crate::storage::storage_lock();
    let mut items = read_all_locked(&app)?;
    if items.iter().any(|c| c.name.eq_ignore_ascii_case(&name)) {
        return Err("Ya existe una colección con ese nombre.".to_string());
    }
    let now = now_millis();
    let c = Collection {
        id: format!("{now:x}-{:04x}", rand_u16()),
        name,
        category,
        created_at: now,
        updated_at: now,
    };
    // Dos nombres distintos pueden sanear a la misma carpeta física (ej.
    // "a/b" y "a*b" sanean ambos a "ab") -- mismo chequeo que ya hace
    // collections_rename para el mismo caso.
    if collection_dir(&app, &c).exists() {
        return Err("Ya existe una carpeta con ese nombre en el storage.".to_string());
    }
    require_root(&app)?;
    std::fs::create_dir_all(collection_dir(&app, &c)).map_err(|e| format!("No se pudo crear la carpeta: {e}"))?;
    let info = to_info(&app, &c);
    items.push(c);
    write_all(&app, &items)?;
    Ok(info)
}

/// Renombra una colección -- también renombra su carpeta física en disco
/// (pedido explícito del usuario: "actualizar el nombre de la carpeta si
/// se renombra después"). Rechaza nombres duplicados (comparación sin
/// distinguir mayúsculas) igual que collections_create.
#[tauri::command]
pub fn collections_rename(app: AppHandle, id: String, new_name: String) -> Result<(), String> {
    let new_name = new_name.trim().to_string();
    if new_name.is_empty() {
        return Err("El nombre de la colección no puede estar vacío.".to_string());
    }
    let _guard = crate::storage::storage_lock();
    let mut items = read_all_locked(&app)?;
    if items.iter().any(|c| c.id != id && c.name.eq_ignore_ascii_case(&new_name)) {
        return Err("Ya existe una colección con ese nombre.".to_string());
    }
    let idx = items.iter().position(|c| c.id == id).ok_or("Colección no encontrada")?;
    let old_dir = collection_dir(&app, &items[idx]);
    let mut updated = items[idx].clone();
    updated.name = new_name;
    updated.updated_at = now_millis();
    let new_dir = collection_dir(&app, &updated);
    if old_dir != new_dir {
        if new_dir.exists() {
            return Err("Ya existe una carpeta con ese nombre en el storage.".to_string());
        }
        if old_dir.exists() {
            std::fs::rename(&old_dir, &new_dir).map_err(|e| format!("No se pudo renombrar la carpeta: {e}"))?;
        } else {
            std::fs::create_dir_all(&new_dir).map_err(|e| e.to_string())?;
        }
    }
    items[idx] = updated;
    write_all(&app, &items)
}

#[tauri::command]
pub fn collections_set_category(app: AppHandle, id: String, category: String) -> Result<(), String> {
    let _guard = crate::storage::storage_lock();
    let mut items = read_all_locked(&app)?;
    let c = items.iter_mut().find(|c| c.id == id).ok_or("Colección no encontrada")?;
    c.category = category;
    c.updated_at = now_millis();
    write_all(&app, &items)
}

#[tauri::command]
pub fn collections_delete(app: AppHandle, id: String) -> Result<(), String> {
    let _guard = crate::storage::storage_lock();
    let mut items = read_all_locked(&app)?;
    let idx = items.iter().position(|c| c.id == id).ok_or("Colección no encontrada")?;
    require_root(&app)?;
    let dir = collection_dir(&app, &items[idx]);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("No se pudo borrar la carpeta: {e}"))?;
    }
    items.remove(idx);
    write_all(&app, &items)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionImage {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
}

#[tauri::command]
pub fn collections_list_images(app: AppHandle, id: String) -> Result<Vec<CollectionImage>, String> {
    let items = read_all(&app)?;
    let c = items.iter().find(|c| c.id == id).ok_or("Colección no encontrada")?;
    let dir = collection_dir(&app, c);
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
            if crate::storage::is_atomic_tmp(&name) {
                continue;
            }
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(CollectionImage { name, path: path.to_string_lossy().to_string(), size_bytes });
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

/// Agrega una imagen (mapa de textura) a una colección -- mismo mecanismo
/// base64 que save_texture_png de textures.rs, reusado tal cual
/// (pub(crate) ahí para esto). "Tocar" el archivo en sí actualiza mtime,
/// pero además se actualiza updated_at de la colección en el registro
/// para que la lista ordenada por "más reciente" (ver collections_list)
/// la muestre arriba.
#[tauri::command]
pub async fn collections_add_image(app: AppHandle, id: String, filename: String, data_base64: String) -> Result<String, String> {
    if !crate::storage::has_all_files_access(&app).await? {
        return Err("Falta el permiso \"Acceso a todos los archivos\" -- pedilo desde Sincronización o en Ajustes del sistema.".to_string());
    }
    let _guard = crate::storage::storage_lock();
    let mut items = read_all_locked(&app)?;
    let idx = items.iter().position(|c| c.id == id).ok_or("Colección no encontrada")?;
    require_root(&app)?;
    let dir = collection_dir(&app, &items[idx]);
    // std::fs (no tokio::fs) a propósito: el MutexGuard del lock de storage
    // no puede cruzar un .await (el future dejaría de ser Send) -- y de
    // todas formas el lock existe JUSTO para serializar toda esta secuencia;
    // escribir unos cientos de KB de PNG en bloque es instantáneo.
    std::fs::create_dir_all(&dir).map_err(|e| format!("No se pudo crear la carpeta: {e}"))?;
    let bytes = crate::textures::base64_decode(&data_base64)?;
    let safe_name = filename.replace(['/', '\\'], "_");
    if safe_name == ".." || safe_name == "." {
        return Err("Nombre de archivo inválido.".to_string());
    }
    let path = dir.join(&safe_name);
    crate::storage::write_atomic(&path, &bytes).map_err(|e| format!("No se pudo guardar {safe_name}: {e}"))?;
    items[idx].updated_at = now_millis();
    write_all(&app, &items)?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn collections_remove_image(app: AppHandle, id: String, filename: String) -> Result<(), String> {
    let _guard = crate::storage::storage_lock();
    let items = read_all_locked(&app)?;
    let c = items.iter().find(|c| c.id == id).ok_or("Colección no encontrada")?;
    require_root(&app)?;
    let dir = collection_dir(&app, c);
    let safe_name = filename.replace(['/', '\\'], "_");
    if safe_name == ".." || safe_name == "." {
        return Err("Nombre de archivo inválido.".to_string());
    }
    std::fs::remove_file(dir.join(&safe_name)).map_err(|e| format!("No se pudo borrar: {e}"))
}
