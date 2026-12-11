// scene_prompts.rs — persistencia de "Guardados" para Generador de Escenas
// (mobile).
//
// A diferencia de notes.rs/expenses.rs, acá no hace falta que Rust sepa
// nada de la forma de una escena (título, tags, paleta, etc.) -- son
// blobs JSON opacos que arma y entiende el propio engine.js. Se persiste
// el array completo cada vez que cambia (agregar/borrar/reordenar) en vez
// de comandos granulares por operación -- el volumen de datos es chico
// (prompts guardados a mano por el usuario) y esto evita duplicar en Rust
// la lógica de "encontrar por id" que ya vive en el JS.
//
// NUEVO (auditoría -- hallazgo GRAVE): este módulo era la versión SIN los
// guards que notes.rs/collections.rs sí tienen -- fs::write directo (no
// atómico: un crash a mitad dejaba el JSON truncado) y lectura que
// colapsaba corrupto a [] en silencio. La combinación era una cadena de
// pérdida de datos: crash → JSON corrupto → la tool lo lee como vacío →
// el próximo persistSaved escribe [] y BORRA todos los prompts guardados.
// Ahora: escritura atómica vía storage::write_json y, ante un corrupto,
// el original se RESGUARDA con quarantine antes de devolver vacío -- la
// próxima escritura arranca de cero, pero nunca pisa los datos originales.
use serde_json::Value;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn saved_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("scene_saved_prompts.json"))
}

#[tauri::command]
pub fn scene_prompts_list(app: AppHandle) -> Vec<Value> {
    let Ok(path) = saved_path(&app) else { return Vec::new() };
    match crate::storage::read_json::<Vec<Value>>(&path) {
        Ok(Some(items)) => items,
        Ok(None) => Vec::new(),
        // Corrupto: quarantine (rename a .corrupto-<ts>) y devolver vacío.
        // El frontend cae en su catch → S.saved = [] → el próximo save
        // escribe un archivo nuevo limpio; el original quedó resguardado.
        Err(e) => {
            crate::storage::quarantine_corrupt(&path, e);
            Vec::new()
        }
    }
}

#[tauri::command]
pub fn scene_prompts_save_all(app: AppHandle, items: Vec<Value>) -> Result<(), String> {
    let path = saved_path(&app)?;
    crate::storage::write_json(&path, &items)
}
