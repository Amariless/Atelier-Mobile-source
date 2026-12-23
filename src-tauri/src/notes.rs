// notes.rs — Ideas rápidas (mobile).
//
// Empezó como notas de texto sueltas sin categorías ni dibujos (ver
// historial de este archivo). El usuario pidió sumarle categorías propias
// y poder meter un dibujo simple en cualquier punto de una idea -- para lo
// segundo, una nota deja de ser un `text: String` plano y pasa a ser una
// lista de "bloques" ordenada (texto o dibujo, ver Block) que el frontend
// renderiza en secuencia; eso es lo que permite intercalar un dibujo entre
// dos párrafos de texto en vez de que el dibujo sea siempre "al final".
//
// Se guardan como arrays JSON en app_data_dir, mismo patrón que el resto
// de la app -- notes.json para las notas, note_categories.json para las
// categorías. Los dibujos se guardan como data URL (PNG en base64) DENTRO
// del bloque, no como archivo aparte: son trazos simples de un canvas
// chico, no fotos, así que el tamaño no justifica la complejidad extra de
// manejar archivos sueltos + limpieza de huérfanos.
//
// MIGRACIÓN: las notas guardadas antes de esta versión tienen
// `{"id","text","createdAt","updatedAt"}` (sin "blocks" ni "categoryId").
// read_all() migra esas al vuelo a `{"blocks":[{"type":"text","value":text}],
// "categoryId":null}` la primera vez que se leen -- así el usuario no
// pierde ninguna idea guardada por este cambio.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum Block {
    #[serde(rename = "text")]
    Text { value: String },
    #[serde(rename = "drawing")]
    Drawing { data_url: String },
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    #[serde(default)]
    pub blocks: Vec<Block>,
    #[serde(default)]
    pub category_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn notes_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("notes.json"))
}

/// Migra un valor JSON crudo de nota vieja (`text: String`) al formato
/// nuevo (`blocks: Vec<Block>`) antes de deserializar de verdad -- así
/// serde nunca ve el formato viejo y no hace falta un enum "V1 | V2".
fn migrate_note_value(mut v: serde_json::Value) -> serde_json::Value {
    if v.get("blocks").is_none() {
        if let Some(text) = v.get("text").and_then(|t| t.as_str()).map(|s| s.to_string()) {
            v["blocks"] = serde_json::json!([{ "type": "text", "value": text }]);
        }
    }
    v
}

// No colapsar un error de parseo (archivo corrupto) a "vacío" -- eso
// borraría de facto todas las notas del usuario en la próxima escritura.
// Solo "no existe todavía" cuenta como lista vacía.
//
// NUEVO (auditoría -- hallazgo GRAVE): además, antes una nota que fallara
// la deserialización (un Block con "type" desconocido, un campo con otro
// tipo...) se descartaba en silencio con filter_map(.ok()) -- y la próxima
// notes_save/notes_delete ESCRIBÍA la lista ya filtrada: la nota perdida
// se borraba del disco para siempre. Ahora las notas ilegibles NO se
// descartan: viajan a notes_orphan.json (escritura atómica) y se
// reintenta su parseo en cada lectura -- si una versión futura sabe
// leerlas, vuelven solas; si nunca vuelve a parsearlas, el original
// queda en disco para rescate manual en vez de desaparecer.
fn read_all(app: &AppHandle) -> Result<Vec<Note>, String> {
    let _guard = crate::storage::storage_lock();
    read_all_locked(app)
}

fn read_all_locked(app: &AppHandle) -> Result<Vec<Note>, String> {
    let path = notes_path(app)?;
    let raw = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let values: Vec<serde_json::Value> =
        serde_json::from_str(&raw).map_err(|e| crate::storage::quarantine_corrupt(&path, format!("notes.json corrupto: {e}")))?;

    let orphan_path = orphan_path(app)?;
    let mut notes = Vec::new();
    let mut orphans: Vec<serde_json::Value> = Vec::new();

    // Reintento de huérfanos de lecturas anteriores -- primero, para que
    // si ahora sí parsean se integren a la lista normal.
    if let Ok(oraw) = std::fs::read_to_string(&orphan_path) {
        if let Ok(ovalues) = serde_json::from_str::<Vec<serde_json::Value>>(&oraw) {
            for v in ovalues {
                match serde_json::from_value(migrate_note_value(v.clone())) {
                    Ok(n) => notes.push(n),
                    Err(_) => orphans.push(v),
                }
            }
        }
    }

    for v in values {
        match serde_json::from_value(migrate_note_value(v.clone())) {
            Ok(n) => notes.push(n),
            Err(_) => orphans.push(v),
        }
    }

    // Persistir los huérfanos de ESTA lectura (atómico; si quedó vacío y
    // no había archivo, no escribir nada).
    if !orphans.is_empty() {
        crate::storage::write_json(&orphan_path, &orphans)?;
    } else if orphan_path.exists() {
        // Todas las huérfanas de antes ya parsearon -- el resguardo ya no
        // hace falta.
        let _ = std::fs::remove_file(&orphan_path);
    }

    Ok(notes)
}

fn orphan_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(notes_path(app)?.with_file_name("notes_orphan.json"))
}

// Escritura atómica vía archivo temporal + rename -- un crash o corte de
// energía a mitad de la escritura nunca deja notes.json truncado o
// corrupto (rename es atómico dentro del mismo filesystem). Ahora vía
// storage::write_json (helper común del proyecto).
fn write_all(app: &AppHandle, notes: &[Note]) -> Result<(), String> {
    let path = notes_path(app)?;
    crate::storage::write_json(&path, &notes)
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// NUEVO: id local simple sin dependencia extra (uuid) -- alcanza con no
// colisionar entre elementos creados en el mismo milisegundo: timestamp +
// contador atómico del proceso.
fn rand_u16() -> u16 {
    static COUNTER: std::sync::atomic::AtomicU16 = std::sync::atomic::AtomicU16::new(0);
    COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

#[tauri::command]
pub fn notes_list(app: AppHandle) -> Result<Vec<Note>, String> {
    let mut notes = read_all(&app)?;
    // Más recientes primero -- lo que se acaba de anotar es lo más probable
    // que el usuario quiera ver/editar de nuevo.
    notes.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(notes)
}

#[tauri::command]
pub fn notes_save(app: AppHandle, id: Option<String>, blocks: Vec<Block>, category_id: Option<String>) -> Result<Note, String> {
    let _guard = crate::storage::storage_lock();
    let mut notes = read_all_locked(&app)?;
    let now = now_millis();
    let note = if let Some(id) = id.filter(|id| !id.is_empty()) {
        if let Some(existing) = notes.iter_mut().find(|n| n.id == id) {
            existing.blocks = blocks;
            existing.category_id = category_id;
            existing.updated_at = now;
            existing.clone()
        } else {
            // El id no existe (¿se borró en otro lado?) -- se crea de nuevo
            // en vez de fallar la escritura.
            let n = Note { id, blocks, category_id, created_at: now, updated_at: now };
            notes.push(n.clone());
            n
        }
    } else {
        let n = Note {
            id: format!("{now:x}-{:04x}", rand_u16()),
            blocks,
            category_id,
            created_at: now,
            updated_at: now,
        };
        notes.push(n.clone());
        n
    };
    write_all(&app, &notes)?;
    Ok(note)
}

#[tauri::command]
pub fn notes_delete(app: AppHandle, id: String) -> Result<(), String> {
    let _guard = crate::storage::storage_lock();
    let mut notes = read_all_locked(&app)?;
    notes.retain(|n| n.id != id);
    write_all(&app, &notes)
}

// ══════════════════════════════════════════════════════════════════════════
//  CATEGORÍAS -- propias del usuario (nombre + color elegido de una
//  paleta chica en el frontend), sin límite de cantidad ni jerarquía.
// ══════════════════════════════════════════════════════════════════════════

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NoteCategory {
    pub id: String,
    pub name: String,
    pub color: String,
}

fn categories_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("note_categories.json"))
}

fn read_categories(app: &AppHandle) -> Result<Vec<NoteCategory>, String> {
    // NUEVO (auditoría -- hallazgo GRAVE): antes `.ok().and_then(from_str.ok())
    // .unwrap_or_default()` colapsaba un note_categories.json corrupto a
    // vacío y el próximo notes_categories_save/delete ESCRIBÍA la lista
    // vacía: todas las categorías del usuario, perdidas. Ahora el corrupto
    // se resguarda (quarantine) y se devuelve vacío solo tras resguardarlo
    // -- el original nunca se pisa.
    let path = categories_path(app)?;
    match crate::storage::read_json::<Vec<NoteCategory>>(&path) {
        Ok(Some(cats)) => Ok(cats),
        Ok(None) => Ok(Vec::new()),
        Err(e) => Err(crate::storage::quarantine_corrupt(&path, e)),
    }
}

fn write_categories(app: &AppHandle, cats: &[NoteCategory]) -> Result<(), String> {
    // NUEVO (auditoría): antes fs::write directo -- NO atómico (a
    // diferencia de notes.json), lo que hacía la corrupción de arriba
    // probable. Ahora vía helper común (tmp + rename).
    let path = categories_path(app)?;
    crate::storage::write_json(&path, &cats)
}

#[tauri::command]
pub fn notes_categories_list(app: AppHandle) -> Result<Vec<NoteCategory>, String> {
    read_categories(&app)
}

#[tauri::command]
pub fn notes_categories_save(app: AppHandle, name: String, color: String) -> Result<NoteCategory, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("El nombre de la categoría no puede estar vacío.".to_string());
    }
    let _guard = crate::storage::storage_lock();
    let mut cats = read_categories(&app)?;
    if cats.iter().any(|c| c.name.eq_ignore_ascii_case(&name)) {
        return Err("Ya existe una categoría con ese nombre.".to_string());
    }
    let cat = NoteCategory { id: format!("{:x}-{:04x}", now_millis(), rand_u16()), name, color };
    cats.push(cat.clone());
    write_categories(&app, &cats)?;
    Ok(cat)
}

/// Borra una categoría y desasigna (no borra) las notas que la tenían --
/// perder la etiqueta de una idea es recuperable, perder la idea en sí no.
#[tauri::command]
pub fn notes_categories_delete(app: AppHandle, id: String) -> Result<(), String> {
    // Orden invertido a propósito (fix mínimo, no atomicidad real entre
    // los dos archivos): las notas se actualizan/escriben PRIMERO,
    // quitándoles la referencia a la categoría que se va a borrar. Recién
    // después se borra la categoría en sí. Así, si el proceso se corta a
    // mitad de camino, en el peor caso queda una categoría "huérfana" sin
    // notas que la usen (inofensivo) -- nunca una nota colgando de un id
    // de categoría que ya no existe.
    let _guard = crate::storage::storage_lock();
    let mut notes = read_all_locked(&app)?;
    let mut changed = false;
    for n in notes.iter_mut() {
        if n.category_id.as_deref() == Some(id.as_str()) {
            n.category_id = None;
            changed = true;
        }
    }
    if changed {
        write_all(&app, &notes)?;
    }

    let mut cats = read_categories(&app)?;
    cats.retain(|c| c.id != id);
    write_categories(&app, &cats)?;
    Ok(())
}
