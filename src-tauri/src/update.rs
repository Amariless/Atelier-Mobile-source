// update.rs — auto-actualización vía GitHub Releases (Fase 4 del plan).
//
// No hay Play Store de por medio -- las releases viven en el repo público
// https://github.com/Amariless/atelier-mobile-releases (el código
// fuente está en Atelier-Mobile-source) para que esto funcione SIN
// token embebido en la app (un token de verdad no se puede esconder de
// forma segura dentro de un .apk que cualquiera puede descompilar).
//
// Android nunca deja instalar un APK en silencio -- siempre pide
// confirmación humana + el permiso de "instalar apps de origen
// desconocido" para quien lo está ofreciendo. Por eso "actualizar" acá es:
// comparar versión contra el último Release y, si hay una más nueva,
// DESCARGAR el .apk nosotros mismos (ver download_and_install_update) y
// pedirle al sistema que lo instale (ver installer.rs) -- Android se
// encarga del resto con su diálogo estándar de instalación, pero al menos
// el usuario no tiene que salir a un navegador ni volver a abrir el
// archivo a mano.
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

const REPO_API: &str = "https://api.github.com/repos/Amariless/atelier-mobile-releases/releases/latest";

#[derive(Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Serialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub is_newer: bool,
    pub apk_url: Option<String>,
    pub release_url: Option<String>,
    pub message: String,
}

/// Compara dos versiones "x.y.z" numéricamente (no lexicográfico -- "2.0.0"
/// tiene que ganarle a "10.0.0" mal comparado como texto). Cualquier
/// componente no numérico se trata como 0 -- alcanza para tags tipo
/// "v1.2.3" (el 'v' se saca antes de llamar a esto).
fn version_gt(a: &str, b: &str) -> bool {
    // NUEVO (auditoría -- hallazgo MENOR): un componente con sufijo de
    // pre-release (ej. "3-beta") se cortaba en el primer no-numérico y
    // parseaba como 0 en vez de 3 -- se corta en el primer '-' antes de
    // parsear ese componente como número.
    let parse = |s: &str| -> Vec<u64> {
        s.split('.')
            .map(|p| p.trim().split('-').next().unwrap_or("").parse::<u64>().unwrap_or(0))
            .collect()
    };
    let (va, vb) = (parse(a), parse(b));
    for i in 0..va.len().max(vb.len()) {
        let na = va.get(i).copied().unwrap_or(0);
        let nb = vb.get(i).copied().unwrap_or(0);
        if na != nb {
            return na > nb;
        }
    }
    false
}

/// Elige el .apk del release: en arm64, el que lleva solo esa arquitectura
/// ("atelier-arm64.apk", la mitad de peso); en el resto, el que sirve para todas.
fn pick_apk(names: &[&str], arch: &str) -> Option<usize> {
    let apks = || names.iter().enumerate().filter(|(_, n)| n.to_lowercase().ends_with(".apk"));
    let is_arm64 = |n: &str| n.to_lowercase().contains("arm64");
    apks()
        .find(|(_, n)| is_arm64(n) == (arch == "aarch64"))
        .or_else(|| apks().find(|(_, n)| !is_arm64(n)))
        .map(|(i, _)| i)
}

#[tauri::command]
pub async fn check_for_update() -> Result<UpdateInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();

    let client = crate::tls::client("Atelier-Updater/1.0", 15);

    let resp = client.get(REPO_API).send().await.map_err(|e| format!("No se pudo consultar GitHub: {e}"))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateInfo {
            current_version,
            latest_version: None,
            is_newer: false,
            apk_url: None,
            release_url: None,
            message: "Todavía no hay ningún Release publicado en el repositorio.".to_string(),
        });
    }
    if !resp.status().is_success() {
        return Err(format!("GitHub respondió {}", resp.status()));
    }

    let release: GhRelease = resp.json().await.map_err(|e| format!("Respuesta inesperada de GitHub: {e}"))?;
    let latest = release.tag_name.trim_start_matches('v').to_string();
    let is_newer = version_gt(&latest, &current_version);
    let names: Vec<&str> = release.assets.iter().map(|a| a.name.as_str()).collect();
    let apk_url = pick_apk(&names, std::env::consts::ARCH)
        .map(|i| release.assets[i].browser_download_url.clone());

    let message = if !is_newer {
        format!("Ya tenés la última versión ({current_version}).")
    } else if apk_url.is_some() {
        format!("Hay una versión nueva disponible: {latest}.")
    } else {
        format!("Hay una versión nueva ({latest}) pero ese Release no tiene un .apk adjunto todavía.")
    };

    Ok(UpdateInfo {
        current_version,
        latest_version: Some(latest),
        is_newer,
        apk_url,
        release_url: Some(release.html_url),
        message,
    })
}

// ══════════════════════════════════════════════════════════════════════════
//  Descarga + instalación in-app (pedido del usuario -- antes esto solo
//  abría el navegador y el usuario tenía que bajar el .apk y abrirlo a
//  mano). Nombre de archivo FIJO ("atelier-update.apk", siempre el
//  mismo, sobreescrito en cada descarga) -- así nunca se acumulan copias
//  viejas aunque el borrado de "después de instalar" (más abajo) falle o
//  no llegue a tiempo.
// ══════════════════════════════════════════════════════════════════════════

fn update_apk_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("atelier-update.apk"))
}

#[derive(Serialize, Clone)]
struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
    percent: Option<f64>,
}

/// Baja el cuerpo de `resp` a `dest` y devuelve (bytes, total anunciado,
/// sha256 en hex). Si algo falla a mitad (red cortada, disco lleno, tamaño
/// distinto del anunciado) borra el archivo parcial: nunca queda un APK
/// truncado que se pueda confundir con uno bueno.
async fn stream_to_file(
    resp: reqwest::Response,
    dest: &std::path::Path,
    mut on_progress: impl FnMut(u64, Option<u64>),
) -> Result<(u64, Option<u64>, String), String> {
    use futures_util::StreamExt;
    use sha2::{Digest, Sha256};
    use tokio::io::AsyncWriteExt;

    let total = resp.content_length();
    let res: Result<(u64, String), String> = async {
        let mut file = tokio::fs::File::create(dest).await.map_err(|e| format!("No se pudo crear el archivo: {e}"))?;
        let mut downloaded: u64 = 0;
        let mut hasher = Sha256::new();
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("Error durante la descarga: {e}"))?;
            file.write_all(&chunk).await.map_err(|e| format!("No se pudo escribir el archivo (¿falta espacio?): {e}"))?;
            hasher.update(&chunk);
            downloaded += chunk.len() as u64;
            on_progress(downloaded, total);
        }
        file.flush().await.map_err(|e| e.to_string())?;
        file.sync_all().await.map_err(|e| e.to_string())?;
        if let Some(t) = total {
            if downloaded != t {
                return Err(format!("La descarga quedó incompleta ({downloaded} de {t} bytes)."));
            }
        }
        Ok((downloaded, format!("{:x}", hasher.finalize())))
    }
    .await;
    match res {
        Ok((n, hash)) => Ok((n, total, hash)),
        Err(e) => {
            let _ = std::fs::remove_file(dest);
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn download_and_install_update(app: AppHandle, url: String) -> Result<(), String> {
    // NUEVO (auditoría -- hallazgo CRÍTICO #6): este es un comando Tauri
    // global, invocable desde CUALQUIER tool cargado en el mismo webview --
    // sin esta validación, aceptaba cualquier URL y la descargaba +
    // ofrecía instalarla como APK. Los assets reales de un Release siempre
    // llegan como "browser_download_url" de este mismo repo de GitHub (ver
    // check_for_update más arriba) -- se exige ese mismo prefijo antes de
    // pedir nada por red.
    // Se aceptan el nombre actual del repo y el que tendrá cuando se renombre
    // a "Atelier-Mobile", para que esta versión pueda seguir actualizándose.
    const ALLOWED_PREFIXES: [&str; 2] = [
        "https://github.com/Amariless/atelier-mobile-releases/",
        "https://github.com/Amariless/Atelier-Mobile/",
    ];
    if !ALLOWED_PREFIXES.iter().any(|p| url.starts_with(p)) {
        return Err("URL de actualización no permitida.".to_string());
    }

    let dest = update_apk_path(&app)?;
    // Por si quedó un archivo de una descarga anterior interrumpida --
    // nunca hace falta más de una copia a la vez.
    let _ = std::fs::remove_file(&dest);

    // Sin tope de tiempo TOTAL: el APK pesa decenas de MB y en datos
    // móviles lentos tarda más de 2 minutos (con `.timeout(120)` se cortaba
    // siempre). Se corta solo si no conecta o si se queda sin datos 30 s.
    let client = crate::tls::client_streaming("Atelier-Updater/1.0", 20, 30);

    // NUEVO (auditoría -- hallazgo MEDIO): verificación de checksum
    // best-effort. Si el Release publica un archivo "<apk>.sha256" junto
    // al .apk (formato típico de "sha256sum", primera palabra = hex del
    // hash), se lo usa para detectar una descarga corrupta o un asset
    // reemplazado antes de instalar nada. Hoy el proceso de release de
    // este repo no genera ese archivo todavía (fuera del alcance de este
    // pase, es un cambio del workflow de publicación, no del código) --
    // por eso un 404 acá no es un error: simplemente no hay nada que
    // verificar, igual que el comportamiento antes de este fix.
    let expected_sha256: Option<String> = {
        let sha_url = format!("{url}.sha256");
        match client.get(&sha_url).send().await {
            Ok(r) if r.status().is_success() => r.text().await.ok()
                .and_then(|t| t.split_whitespace().next().map(|s| s.to_lowercase())),
            _ => None,
        }
    };

    let resp = client.get(&url).send().await.map_err(|e| format!("No se pudo empezar la descarga: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("GitHub respondió {} al descargar", resp.status()));
    }
    let (downloaded, total, actual) = {
        let app = app.clone();
        let mut last_emit = std::time::Instant::now();
        stream_to_file(resp, &dest, move |downloaded, total| {
            // No emitir un evento por cada chunk (miles por segundo a buena
            // velocidad) -- alcanza con actualizar la UI unas 10 veces por
            // segundo.
            if last_emit.elapsed().as_millis() >= 100 {
                let _ = app.emit("update-download-progress", DownloadProgress {
                    downloaded,
                    total,
                    percent: total.map(|t| (downloaded as f64 / t as f64) * 100.0),
                });
                last_emit = std::time::Instant::now();
            }
        })
        .await?
    };
    let _ = app.emit("update-download-progress", DownloadProgress { downloaded, total, percent: Some(100.0) });

    if let Some(expected) = expected_sha256 {
        if actual != expected {
            let _ = std::fs::remove_file(&dest);
            return Err("El archivo descargado no coincide con el checksum publicado -- puede estar corrupto o haber sido reemplazado. No se instaló nada.".to_string());
        }
    }

    let dest_str = dest.to_string_lossy().to_string();
    crate::installer::install_apk(&app, &dest_str).await?;

    // Mejor esfuerzo: borra el .apk descargado un rato después de haber
    // lanzado el instalador. No hay ninguna forma simple de saber "ya
    // terminó de instalarse" desde acá (eso requeriría un BroadcastReceiver
    // de Android, código Kotlin de verdad). AUDITORÍA: 45 segundos era poco
    // -- si el usuario tarda en conceder "Instalar apps desconocidas" (ahora
    // el flujo lo manda a Ajustes, ver installer.rs) y aceptar el diálogo,
    // la URI content:// dejaba de resolver y la instalación fallaba con
    // "App no instalada" sin explicación. Ahora son 10 minutos y, además,
    // cleanup_stale_update_apk() en lib.rs lo borra al próximo arranque de
    // la app -- el nombre es fijo, así que nunca se acumulan copias.
    let cleanup_path = dest;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(10 * 60)).await;
        let _ = std::fs::remove_file(&cleanup_path);
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_apk_for_the_phone() {
        let both = ["atelier-arm64.apk", "atelier-arm64.apk.sha256", "atelier.apk"];
        assert_eq!(pick_apk(&both, "aarch64"), Some(0));
        assert_eq!(pick_apk(&both, "arm"), Some(2));
        assert_eq!(pick_apk(&["atelier.apk.sha256", "atelier.apk"], "aarch64"), Some(1));
        assert_eq!(pick_apk(&["atelier-arm64.apk"], "arm"), None);
    }

    /// Servidor HTTP local que manda `chunks` trozos de 1000 bytes, uno cada
    /// `pausa_ms`. Si `cortar_a_la_mitad`, anuncia el largo completo pero
    /// cierra la conexión a mitad (red que se cae).
    fn servidor_lento(chunks: usize, pausa_ms: u64, cortar_a_la_mitad: bool) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            if let Ok((mut s, _)) = listener.accept() {
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf);
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", chunks * 1000).as_bytes());
                let enviar = if cortar_a_la_mitad { chunks / 2 } else { chunks };
                for _ in 0..enviar {
                    std::thread::sleep(std::time::Duration::from_millis(pausa_ms));
                    if s.write_all(&[b'a'; 1000]).is_err() { return; }
                    let _ = s.flush();
                }
            }
        });
        format!("http://127.0.0.1:{port}/app.apk")
    }

    fn bajar(client: &reqwest::Client, url: &str, dest: &std::path::Path) -> Result<(u64, Option<u64>, String), String> {
        tauri::async_runtime::block_on(async {
            let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
            stream_to_file(resp, dest, |_, _| {}).await
        })
    }

    #[test]
    fn descarga_lenta_pero_viva_no_se_corta_por_tiempo_total() {
        let dest = std::env::temp_dir().join(format!("atelier_dl_lenta_{}.apk", std::process::id()));
        // 6 trozos cada 500 ms = 3 s en total. Con un tope TOTAL de 2 s (como el
        // `.timeout(120)` de antes, a otra escala) la descarga se corta aunque
        // lleguen datos todo el tiempo.
        let url = servidor_lento(6, 500, false);
        let viejo = crate::tls::client("test", 2);
        assert!(bajar(&viejo, &url, &dest).is_err(), "el cliente con tope total tiene que fallar");
        // Con corte por inactividad (2 s sin datos) la misma descarga termina bien.
        let url = servidor_lento(6, 500, false);
        let nuevo = crate::tls::client_streaming("test", 2, 2);
        let (n, total, _hash) = bajar(&nuevo, &url, &dest).expect("la descarga viva debe completarse");
        assert_eq!((n, total), (6000, Some(6000)));
        let _ = std::fs::remove_file(&dest);
    }

    #[test]
    fn descarga_cortada_a_la_mitad_no_deja_archivo_parcial() {
        let dest = std::env::temp_dir().join(format!("atelier_dl_corta_{}.apk", std::process::id()));
        let url = servidor_lento(6, 10, true);
        let client = crate::tls::client_streaming("test", 2, 2);
        assert!(bajar(&client, &url, &dest).is_err());
        assert!(!dest.exists(), "un APK truncado no puede quedar en disco");
    }

    #[test]
    fn compares_versions_as_numbers() {
        assert!(version_gt("10.0.0", "2.0.0"));
        assert!(!version_gt("0.1.50", "0.1.50"));
    }
}
