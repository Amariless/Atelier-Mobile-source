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
    let s = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    write_atomic(path, s.as_bytes())
}

/// ¿Es un temporal de `write_atomic`/`copy_atomic` que quedó huérfano (la
/// app murió justo entre crear y renombrar)? Los listados lo ignoran.
pub(crate) fn is_atomic_tmp(name: &str) -> bool {
    name.starts_with('.') && name.ends_with(".tmp")
}

/// Borra los archivos (no carpetas) de `dir` que no se tocaron hace más de
/// `max_age`. Los caches (páginas escaneadas, archivos compartidos, fotos de
/// la cámara, previews) nunca se vaciaban: con el uso se comían el disco.
/// Devuelve cuántos borró. Mejor esfuerzo: lo que falle se ignora.
pub(crate) fn prune_older_than(dir: &std::path::Path, max_age: std::time::Duration) -> usize {
    let Ok(rd) = std::fs::read_dir(dir) else { return 0 };
    let now = std::time::SystemTime::now();
    let mut n = 0;
    for e in rd.flatten() {
        let Ok(meta) = e.metadata() else { continue };
        if !meta.is_file() { continue; }
        let Ok(modified) = meta.modified() else { continue };
        if now.duration_since(modified).map(|a| a > max_age).unwrap_or(false)
            && std::fs::remove_file(e.path()).is_ok()
        {
            n += 1;
        }
    }
    n
}

static TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Nombre del temporal vecino de `path`: oculto, único por llamada (dos
/// escrituras a la vez del mismo destino no se pisan el temporal) y en la
/// MISMA carpeta (si no, el rename dejaría de ser atómico).
fn tmp_sibling(path: &std::path::Path) -> std::path::PathBuf {
    let n = TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "archivo".into());
    // Recortado: con un nombre ya cerca del límite (255 bytes) el temporal no
    // se podría crear y el archivo no se guardaría nunca.
    let name: String = name.chars().take(40).collect();
    path.with_file_name(format!(".{name}.{}-{n}.tmp", std::process::id()))
}

/// Escritura ATÓMICA de bytes: temporal vecino + fsync + rename. Un
/// cierre de la app, un corte de energía o un disco lleno a mitad NUNCA
/// dejan el destino truncado ni a medias: o queda el contenido viejo
/// completo o el nuevo completo. Si algo falla, el temporal se borra.
/// (`std::fs::write` abre con O_TRUNC: si la escritura falla, el archivo
/// que había ya se perdió.)
pub(crate) fn write_atomic(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = tmp_sibling(path);
    let res = (|| -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    res.map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

/// Copia ATÓMICA: igual que `write_atomic` pero desde otro archivo. El
/// destino nunca queda a medio copiar (para archivos grandes o carpetas
/// que mira Syncthing, donde otro programa podría leer el archivo a medias).
pub(crate) fn copy_atomic(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = tmp_sibling(dst);
    let res = (|| -> std::io::Result<()> {
        std::fs::copy(src, &tmp)?;
        std::fs::File::open(&tmp)?.sync_all()?;
        std::fs::rename(&tmp, dst)
    })();
    res.map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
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
    #[test]
    fn write_atomic_si_falla_no_toca_el_original_ni_deja_temporales() {
        let dir = tmp_dir().join("atomic_fail");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let destino = dir.join("config.json");
        std::fs::write(&destino, "ORIGINAL").unwrap();
        // Forzamos el fallo del rename: el destino pasa a ser una carpeta no vacía.
        let bloqueado = dir.join("bloqueado");
        std::fs::create_dir_all(bloqueado.join("x")).unwrap();
        assert!(write_atomic(&bloqueado, b"NUEVO").is_err());
        assert!(bloqueado.join("x").exists());
        let restos: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).collect();
        assert!(restos.is_empty(), "no deben quedar temporales: {restos:?}");
        // Camino feliz: reemplaza completo.
        write_atomic(&destino, b"NUEVO").unwrap();
        assert_eq!(std::fs::read_to_string(&destino).unwrap(), "NUEVO");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_atomic_con_un_nombre_al_limite() {
        let dir = tmp_dir().join("atomic_largo");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let destino = dir.join(format!("{}.jpg", "ñ".repeat(125))); // 254 bytes
        write_atomic(&destino, b"X").unwrap();
        assert_eq!(std::fs::read(&destino).unwrap(), b"X");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn prune_borra_solo_lo_viejo() {
        let dir = tmp_dir().join("prune");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let viejo = dir.join("viejo.jpg");
        let nuevo = dir.join("nuevo.jpg");
        std::fs::write(&viejo, "a").unwrap();
        std::fs::write(&nuevo, "b").unwrap();
        let hace_10_dias = std::time::SystemTime::now() - std::time::Duration::from_secs(10 * 86400);
        std::fs::File::options().write(true).open(&viejo).unwrap().set_modified(hace_10_dias).unwrap();
        let borrados = prune_older_than(&dir, std::time::Duration::from_secs(7 * 86400));
        assert_eq!(borrados, 1);
        assert!(!viejo.exists() && nuevo.exists() && dir.join("sub").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_atomic_no_deja_el_destino_a_medias_si_falla() {
        let dir = tmp_dir().join("copy_fail");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join("base.txt");
        std::fs::write(&dst, "VERSION A").unwrap();
        // Origen inexistente: la copia falla y el destino queda intacto.
        assert!(copy_atomic(&dir.join("no-existe"), &dst).is_err());
        assert_eq!(std::fs::read_to_string(&dst).unwrap(), "VERSION A");
        let src = dir.join("b.txt");
        std::fs::write(&src, "VERSION B").unwrap();
        copy_atomic(&src, &dst).unwrap();
        assert_eq!(std::fs::read_to_string(&dst).unwrap(), "VERSION B");
        let temporales = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).count();
        assert_eq!(temporales, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Guardia: ningún módulo escribe datos con `fs::write`/`fs::copy`
    /// directos (abren con O_TRUNC: un fallo a mitad destruye lo que había).
    /// Todo pasa por `write_atomic`/`copy_atomic`/`write_json`.
    #[test]
    fn ningun_modulo_escribe_en_el_lugar() {
        let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut ofensores = Vec::new();
        for e in std::fs::read_dir(&src).unwrap().filter_map(|e| e.ok()) {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) != Some("rs") { continue; }
            if path.file_name().and_then(|n| n.to_str()) == Some("storage.rs") { continue; }
            let text = std::fs::read_to_string(&path).unwrap();
            let code = text.split("#[cfg(test)]").next().unwrap_or("");
            for (i, line) in code.lines().enumerate() {
                let l = line.trim_start();
                if l.starts_with("//") { continue; }
                if l.contains("fs::write(") || l.contains("fs::copy(") {
                    ofensores.push(format!("{}:{}: {}", path.file_name().unwrap().to_string_lossy(), i + 1, l.trim()));
                }
            }
        }
        assert!(ofensores.is_empty(), "escrituras no atómicas:\n{}", ofensores.join("\n"));
    }
}

#[tauri::command]
pub async fn sync_request_storage_permission(app: tauri::AppHandle) -> Result<(), String> {
    request_all_files_access(&app).await
}
