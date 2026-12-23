// storage.rs — permiso "Acceso a todos los archivos" (MANAGE_EXTERNAL_STORAGE),
// necesario para que SyncManager pueda escanear conflictos/duplicados en
// la carpeta real que sincroniza Syncthing-Android (ver syncthing.rs).
//
// Android no tiene un diálogo rápido tipo "Permitir/Denegar" para este
// permiso puntual (a diferencia de cámara, ubicación, etc.) -- desde
// Android 11 hace falta mandar al usuario a una pantalla de Ajustes
// dedicada (ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION) donde lo
// activa a mano con un switch. check_permission()/request_permission()
// usan el mismo mecanismo JNI que installer.rs (WebviewWindow::
// with_webview(...).jni_handle()) -- acá no hace falta wry::find_class
// porque Environment/Intent/Uri son todas clases del framework (viven en
// el boot classpath), no de AndroidX.
#[cfg(target_os = "android")]
pub async fn has_all_files_access(app: &tauri::AppHandle) -> Result<bool, String> {
    use tauri::Manager;

    let window = app
        .get_webview_window("main")
        .ok_or("No se encontró la ventana principal")?;

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<bool, String>>();

    window
        .with_webview(move |webview| {
            let handle = webview.jni_handle();
            handle.exec(move |env, _activity, _webview| {
                let result = env
                    .call_static_method(
                        "android/os/Environment",
                        "isExternalStorageManager",
                        "()Z",
                        &[],
                    )
                    .and_then(|v| v.z())
                    .map_err(|e| format!("No se pudo consultar el permiso: {e}"));
                let _ = tx.send(result);
            });
        })
        .map_err(|e| format!("No se pudo acceder al webview: {e}"))?;

    // NUEVO (auditoría -- hallazgo MEDIO #7): sin timeout, un closure JNI
    // colgado dejaba el comando esperando para siempre.
    match tokio::time::timeout(std::time::Duration::from_secs(20), rx).await {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err("No se obtuvo respuesta".to_string()),
        Err(_) => Err("La consulta de permiso tardó demasiado".to_string()),
    }
}

#[cfg(target_os = "android")]
pub async fn request_all_files_access(app: &tauri::AppHandle) -> Result<(), String> {
    use jni::objects::JValue;
    use tauri::Manager;

    let window = app
        .get_webview_window("main")
        .ok_or("No se encontró la ventana principal")?;

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();

    window
        .with_webview(move |webview| {
            let handle = webview.jni_handle();
            handle.exec(move |env, activity, _webview| {
                let result = (|| -> Result<(), String> {
                    let package_name_obj = env
                        .call_method(activity, "getPackageName", "()Ljava/lang/String;", &[])
                        .and_then(|v| v.l())
                        .map_err(|e| format!("No se pudo leer el package name: {e}"))?;
                    let package_name: String = env
                        .get_string(&package_name_obj.into())
                        .map_err(|e| format!("No se pudo leer el package name: {e}"))?
                        .into();

                    let uri_string = env
                        .new_string(format!("package:{package_name}"))
                        .map_err(|e| e.to_string())?;
                    let uri = env
                        .call_static_method(
                            "android/net/Uri",
                            "parse",
                            "(Ljava/lang/String;)Landroid/net/Uri;",
                            &[JValue::Object(&uri_string)],
                        )
                        .and_then(|v| v.l())
                        .map_err(|e| format!("No se pudo armar la URI del paquete: {e}"))?;

                    let action = env
                        .new_string("android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION")
                        .map_err(|e| e.to_string())?;
                    let intent = env
                        .new_object(
                            "android/content/Intent",
                            "(Ljava/lang/String;Landroid/net/Uri;)V",
                            &[JValue::Object(&action), JValue::Object(&uri)],
                        )
                        .map_err(|e| format!("No se pudo crear el Intent: {e}"))?;

                    env.call_method(&intent, "addFlags", "(I)Landroid/content/Intent;", &[JValue::Int(0x10000000)])
                        .map_err(|e| format!("No se pudo setear flags del Intent: {e}"))?;

                    env.call_method(activity, "startActivity", "(Landroid/content/Intent;)V", &[JValue::Object(&intent)])
                        .map_err(|e| format!("No se pudo abrir la pantalla de permiso: {e}"))?;

                    Ok(())
                })();
                let _ = tx.send(result);
            });
        })
        .map_err(|e| format!("No se pudo acceder al webview: {e}"))?;

    match tokio::time::timeout(std::time::Duration::from_secs(20), rx).await {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err("No se obtuvo respuesta".to_string()),
        Err(_) => Err("La solicitud de permiso tardó demasiado".to_string()),
    }
}

#[cfg(not(target_os = "android"))]
pub async fn has_all_files_access(_app: &tauri::AppHandle) -> Result<bool, String> {
    Ok(true)
}

#[cfg(not(target_os = "android"))]
pub async fn request_all_files_access(_app: &tauri::AppHandle) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub async fn sync_check_storage_permission(app: tauri::AppHandle) -> Result<bool, String> {
    has_all_files_access(&app).await
}

// ════════════════════════════════════════════════════════════════════════
//  HELPERS DE STORAGE JSON COMPARTIDOS (plan F1 -- auditoría 2026-09)
//
//  Antes cada módulo tenía su propio patrón de read/write (7 copias que
//  ya habían DIVERGIDO: notes/collections/expenses escribían atómico
//  tmp+rename y no colapsaban corrupto a vacío; scene_prompts/clock/
//  textures usaban fs::write directo y colapsaban -- esa divergencia
//  produjo los hallazgos graves de pérdida de datos). Todo pasa por acá.
// ════════════════════════════════════════════════════════════════════════

// Lock global serializador para las secuencias leer-modificar-escribir.
// Es necesaria de verdad: los comandos `async fn` corren en el pool de
// hilos de tokio y los `fn` síncronos en el hilo del protocolo IPC -- dos
// comandos sobre el MISMO archivo pueden intercalarse (collections.rs
// tiene add_image async y rename/delete sync sobre collections.json).
// Un solo Mutex global alcanza de sobra para el volumen de esta app.
static STORAGE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn storage_lock() -> std::sync::MutexGuard<'static, ()> {
    // Si otro hilo panickeó con el lock tomado, el Mutex queda poisoned --
    // el estado en disco no por eso está mal, así que seguimos en vez de
    // propagar el panic.
    match STORAGE_LOCK.lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    }
}

/// Lee un JSON de storage: Ok(None) = no existe todavía; Err = existe pero
/// está corrupto. REGLA del proyecto (documentada en collections.rs desde
/// siempre): NUNCA colapsar un parseo fallido a "vacío" -- quien llame
/// haría read-modify-write y borraría de facto los datos del usuario.
pub(crate) fn read_json<T: serde::de::DeserializeOwned>(path: &std::path::Path) -> Result<Option<T>, String> {
    match std::fs::read_to_string(path) {
        Ok(s) => serde_json::from_str(&s).map(Some).map_err(|e| {
            format!(
                "{} corrupto: {e}",
                path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "archivo".into())
            )
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Escritura ATÓMICA: tmp + rename. Un crash/corte de energía a mitad
/// nunca deja el archivo truncado (rename es atómico en el mismo
/// filesystem). Todo el proyecto escribe sus JSON por acá.
pub(crate) fn write_json<T: serde::Serialize>(path: &std::path::Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let s = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let tmp = std::path::PathBuf::from(format!("{}.tmp", path.to_string_lossy()));
    std::fs::write(&tmp, s).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Ante un archivo corrupto que no se puede recuperar: lo renombra a
/// `<nombre>.corrupto-<timestamp>` y devuelve el error enriquecido. El
/// dato NO se pierde (queda en el renombrado para rescate manual) y la
/// próxima escritura empieza de cero sin pisar el original -- es la vía
/// de escape para los archivos donde preservar los valores crudos no es
/// viable (el llamador devuelve default/[] al frontend).
pub(crate) fn quarantine_corrupt(path: &std::path::Path, err: String) -> String {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let dst = std::path::PathBuf::from(format!("{}.corrupto-{ts}", path.to_string_lossy()));
    let _ = std::fs::rename(path, &dst);
    format!(
        "{err} (archivo resguardado como {})",
        dst.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
    )
}

// Regex compartida de caracteres inválidos para nombres de archivo -- antes
// duplicada (igual) en downloader.rs (INVALID_FS_CHARS) y collections.rs.
static INVALID_FS_CHARS: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| {
    regex::Regex::new(r#"[<>:"/\\|?*\x00-\x1f]"#).expect("regex estática")
});

/// Sanea un nombre de archivo/carpeta: saca separadores y caracteres
/// problemáticos de Windows (por si la carpeta se sincroniza a una PC vía
/// Syncthing) y colapsa a `fallback` si queda vacío. Antes estaba
/// duplicado en downloader.rs ("cancion") y collections.rs ("coleccion").
pub(crate) fn sanitize_filename(name: &str, fallback: &str) -> String {
    let s = INVALID_FS_CHARS.replace_all(name.trim(), "").trim().to_string();
    if s.is_empty() { fallback.to_string() } else { s }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir() -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("atm_test_{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn write_json_es_atomico_y_legible() {
        let path = tmp_dir().join("t_write.json");
        let _ = std::fs::remove_file(&path);
        write_json(&path, &vec!["a", "b"]).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(raw.contains("\"a\""));
        // No debe quedar el .tmp de la escritura.
        assert!(!path.with_extension("json.tmp").exists());
        let back: Vec<String> = read_json(&path).unwrap().unwrap();
        assert_eq!(back, vec!["a", "b"]);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn read_json_none_si_no_existe_y_err_si_corrupto() {
        let path = tmp_dir().join("t_missing.json");
        let _ = std::fs::remove_file(&path);
        assert!(read_json::<Vec<String>>(&path).unwrap().is_none());

        let path = tmp_dir().join("t_corrupt.json");
        std::fs::write(&path, "{esto no es json").unwrap();
        assert!(read_json::<Vec<String>>(&path).is_err());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn quarantine_renombra_y_no_deja_original() {
        let path = tmp_dir().join("t_quar.json");
        std::fs::write(&path, "corrupto").unwrap();
        let msg = quarantine_corrupt(&path, "X corrupto: e".to_string());
        assert!(!path.exists(), "el original debe haber sido renombrado");
        assert!(msg.contains("resguardado"), "el mensaje debe nombrar el resguardo");
        // El resguardo existe con el contenido original.
        let parent = tmp_dir();
        let rescued = std::fs::read_dir(&parent).unwrap()
            .filter_map(|e| e.ok())
            .find(|e| e.file_name().to_string_lossy().starts_with("t_quar.json.corrupto-"))
            .expect("debe existir el archivo resguardado");
        assert_eq!(std::fs::read_to_string(rescued.path()).unwrap(), "corrupto");
        let _ = std::fs::remove_file(rescued.path());
    }

    #[test]
    fn sanitize_filename_saca_separadores_y_vacio_cae_a_fallback() {
        assert_eq!(sanitize_filename("  hola/mundo\\x ", "f"), "holamundox");
        // Los '/' de una ruta absoluta se van (sin separadores no hay
        // traversal: "....etcpasswd" es un NOMBRE, no una ruta).
        assert_eq!(sanitize_filename("../../etc/passwd", "f"), "....etcpasswd");
        assert!(!sanitize_filename("../../etc/passwd", "f").contains('/'));
        assert_eq!(sanitize_filename("///", "fallback"), "fallback");
        assert_eq!(sanitize_filename("   ", "fallback"), "fallback");
        assert_eq!(sanitize_filename("a<b>:c|d?e*f\"g", "f"), "abcdefg");
        // Unicode normal pasa.
        assert_eq!(sanitize_filename("Café ñ", "f"), "Café ñ");
    }
}

#[tauri::command]
pub async fn sync_request_storage_permission(app: tauri::AppHandle) -> Result<(), String> {
    request_all_files_access(&app).await
}
