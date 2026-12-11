// share.rs — puente Rust del share unificado (F4 del rediseño).
//
// La cola vive en Kotlin (ShareBridge.kt: la llena captureShareIntent
// con texto + app de origen + archivos ya copiados a cache/share_in/).
// Acá solo se expone:
//  - share_take_pending_all(): toma TODA la cola como JSON y la vacía --
//    lo usa el selector global del shell ("¿qué hago con esto?": enviar a
//    la PC / guardar para leer / descargar música).
//  - share_read_file_as_data_url(): previsualizar un archivo compartido
//    (imagen) en el webview -- con jail de rutas igual que camera.rs.
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedItem {
    pub text: String,
    pub app: String,
    pub files: Vec<String>,
}

#[cfg(target_os = "android")]
async fn jni_take_pending_json(app: &tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;

    let window = app.get_webview_window("main").ok_or("No se encontró la ventana principal")?;
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();

    window
        .with_webview(move |webview| {
            let handle = webview.jni_handle();
            handle.exec(move |env, activity, _webview| {
                let result = (|| -> Result<String, String> {
                    let class = wry::prelude::find_class(env, activity, "com.alejo.toolsmobile.ShareBridge".to_string()).map_err(|e| e.to_string())?;
                    let json = env
                        .call_static_method(class, "takePendingJson", "()Ljava/lang/String;", &[])
                        .map_err(|e| format!("takePendingJson falló: {e}"))?
                        .l()
                        .map_err(|e| e.to_string())?;
                    if json.is_null() {
                        return Ok("[]".to_string());
                    }
                    let s: String = env.get_string(&json.into()).map_err(|e| e.to_string())?.into();
                    Ok(s)
                })();
                let _ = tx.send(result);
            });
        })
        .map_err(|e| format!("No se pudo acceder al webview: {e}"))?;

    match tokio::time::timeout(std::time::Duration::from_secs(10), rx).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err("ShareBridge no respondió".to_string()),
        Err(_) => Err("ShareBridge tardó demasiado".to_string()),
    }
}

/// Devuelve y VACÍA la cola de shares pendientes.
#[tauri::command]
pub async fn share_take_pending_all(app: tauri::AppHandle) -> Result<Vec<SharedItem>, String> {
    #[cfg(target_os = "android")]
    let json = jni_take_pending_json(&app).await.unwrap_or_else(|_| "[]".to_string());
    #[cfg(not(target_os = "android"))]
    let json = {
        let _ = app;
        "[]".to_string()
    };

    let values: Vec<serde_json::Value> = serde_json::from_str(&json).unwrap_or_default();
    Ok(values
        .into_iter()
        .map(|v| SharedItem {
            text: v.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string(),
            app: v.get("app").and_then(|t| t.as_str()).unwrap_or("").to_string(),
            files: v
                .get("files")
                .and_then(|f| f.as_array())
                .map(|arr| arr.iter().filter_map(|f| f.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default(),
        })
        .collect())
}

/// Lee un archivo compartido (en cache/share_in/) como data URL PNG/JPEG
/// para previsualizarlo. Jail de rutas idéntico al de camera.rs: solo
/// archivos dentro de cache/share_in/.
#[tauri::command]
pub async fn share_read_file_as_data_url(app: tauri::AppHandle, path: String) -> Result<String, String> {
    use tauri::Manager;
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    let share_dir = cache.join("share_in");
    let canon_dir = std::fs::canonicalize(&share_dir).map_err(|_| "No hay archivos compartidos.".to_string())?;
    let canon = std::fs::canonicalize(&path).map_err(|_| "Archivo no encontrado.".to_string())?;
    if !canon.starts_with(&canon_dir) {
        return Err("Ruta inválida.".to_string());
    }
    let bytes = tokio::fs::read(&canon).await.map_err(|e| format!("No se pudo leer: {e}"))?;
    let mime = match canon.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        _ => "application/octet-stream",
    };
    Ok(format!("data:{mime};base64,{}", crate::textures::base64_encode(&bytes)))
}
