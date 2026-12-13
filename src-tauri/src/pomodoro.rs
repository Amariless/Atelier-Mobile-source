// pomodoro.rs — aviso nativo al terminar una fase del Pomodoro.
//
// El temporizador de Reloj es JavaScript y Android lo pausa con la pantalla
// apagada. Al empezar cada fase la interfaz programa una alarma del sistema
// (PomodoroAlert.kt) y la cancela al pausar, saltar o reiniciar.
//
// Un solo comando con tres acciones, mismo patrón JNI que haptic.rs:
//   "schedule"   -> programa el aviso para at_ms con título y texto
//   "cancel"     -> cancela el aviso pendiente
//   "permission" -> pide el permiso de notificaciones (Android 13+)
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn pomodoro_alert(
    app: tauri::AppHandle,
    action: String,
    at_ms: Option<i64>,
    title: Option<String>,
    body: Option<String>,
) -> Result<(), String> {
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
                    if action == "permission" {
                        env.call_method(activity, "requestNotificationPermission", "()V", &[])
                            .map_err(|e| e.to_string())?;
                        return Ok(());
                    }
                    // PomodoroAlert es una clase DE LA APP: ver el comentario
                    // de haptic.rs sobre por qué hace falta wry::find_class.
                    let class = wry::prelude::find_class(
                        env,
                        activity,
                        "com.alejo.toolsmobile.PomodoroAlert".to_string(),
                    )
                    .map_err(|e| e.to_string())?;
                    if action == "schedule" {
                        let title_j = env
                            .new_string(title.unwrap_or_default())
                            .map_err(|e| e.to_string())?;
                        let body_j = env
                            .new_string(body.unwrap_or_default())
                            .map_err(|e| e.to_string())?;
                        env.call_static_method(
                            class,
                            "schedule",
                            "(Landroid/content/Context;JLjava/lang/String;Ljava/lang/String;)V",
                            &[
                                JValue::Object(activity),
                                JValue::Long(at_ms.unwrap_or(0)),
                                JValue::Object(&title_j),
                                JValue::Object(&body_j),
                            ],
                        )
                        .map_err(|e| e.to_string())?;
                    } else {
                        env.call_static_method(
                            class,
                            "cancel",
                            "(Landroid/content/Context;)V",
                            &[JValue::Object(activity)],
                        )
                        .map_err(|e| e.to_string())?;
                    }
                    Ok(())
                })();
                let _ = tx.send(result);
            });
        })
        .map_err(|e| format!("No se pudo acceder al webview: {e}"))?;

    match tokio::time::timeout(std::time::Duration::from_secs(3), rx).await {
        Ok(Ok(result)) => result,
        _ => Ok(()),
    }
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub async fn pomodoro_alert(
    _app: tauri::AppHandle,
    _action: String,
    _at_ms: Option<i64>,
    _title: Option<String>,
    _body: Option<String>,
) -> Result<(), String> {
    Ok(())
}
