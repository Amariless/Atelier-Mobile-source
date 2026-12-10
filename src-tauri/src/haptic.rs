// haptic.rs — micro-vibraciones nativas (F2 del rediseño visual).
//
// Puente JNI a HapticsBridge.kt (mismo patrón que ShareBridge/
// CameraCapture: objeto Kotlin con @JvmStatic invocado por reflexión).
// Del lado JS lo llama ui-kit.js#haptic() en acciones clave; el comando
// NUNCA falla de forma visible -- si no hay vibrador o algo del puente
// se cae, devuelve Ok igual (una micro-vibración jamás debe romper ni
// ensuciar una acción del usuario).
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn haptic_feedback(app: tauri::AppHandle, kind: String) -> Result<(), String> {
    use jni::objects::JValue;
    use tauri::Manager;

    let window = app
        .get_webview_window("main")
        .ok_or("No se encontró la ventana principal")?;

    let (tx, rx) = tokio::sync::oneshot::channel::<()>();

    window
        .with_webview(move |webview| {
            let handle = webview.jni_handle();
            handle.exec(move |env, activity, _webview| {
                let _ = (|| -> Result<(), String> {
                    // HapticsBridge es una clase DE LA APP (Kotlin) -- en el
                    // hilo del JNI de wry el FindClass directo resuelve
                    // contra el classloader del sistema y no la encuentra
                    // (mismo bug real documentado en installer.rs); se usa
                    // wry::find_class, que le pide la clase a la Activity.
                    let class = wry::prelude::find_class(
                        env,
                        activity,
                        "com.alejo.toolsmobile.HapticsBridge".to_string(),
                    ).map_err(|e| e.to_string())?;
                    let kind_j = env.new_string(&kind).map_err(|e| e.to_string())?;
                    env.call_static_method(
                        class,
                        "trigger",
                        "(Landroid/content/Context;Ljava/lang/String;)V",
                        &[JValue::Object(activity), JValue::Object(&kind_j)],
                    )
                    .map_err(|e| e.to_string())?;
                    Ok(())
                })();
                let _ = tx.send(());
            });
        })
        .map_err(|e| format!("No se pudo acceder al webview: {e}"))?;

    // Timeout corto: es cosmético, no vale la pena retener nada.
    let _ = tokio::time::timeout(std::time::Duration::from_secs(3), rx).await;
    Ok(())
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub async fn haptic_feedback(_app: tauri::AppHandle, _kind: String) -> Result<(), String> {
    Ok(())
}
