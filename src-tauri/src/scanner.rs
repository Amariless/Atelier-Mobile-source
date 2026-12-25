// scanner.rs — Escáner de Documentos (F4a del rediseño).
//
// La captura (detección de bordes, recorte, corrección de perspectiva,
// multi-página) la hace ML Kit Document Scanner vía su UI nativa -- ver
// MainActivity.launchDocumentScanner y ScanBridge.kt. Este módulo:
//  1. Puente JNI scan_start / scan_poll (patrón job+poll+key de camera.rs).
//  2. Export PDF multipágina: las páginas ya PROCESADAS (filtros aplicados
//     en JS) llegan como JPEG base64 + dimensiones, y acá se arma un PDF
//     válido con DCTDecode (JPEG se embebe tal cual, sin recompresión).
//  3. Config de carpeta destino (mismo patrón que textures/downloader).
//
// El PDF writer es deliberadamente mínimo (~100 líneas, sin dependencias):
// un PDF con imágenes JPEG necesita solo el objeto Image XObject por
// página + el árbol de pages. No hay texto, ni fuentes, ni metadatos
// complejos -- para un escaneo de documentos alcanza y es el archivo más
// portátil posible.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScannerConfig {
    pub folder: String,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("scanner_config.json"))
}

#[tauri::command]
pub fn scanner_get_config(app: AppHandle) -> ScannerConfig {
    let Ok(path) = config_path(&app) else { return ScannerConfig::default() };
    crate::storage::read_json::<ScannerConfig>(&path).ok().flatten().unwrap_or_default()
}

#[tauri::command]
pub fn scanner_set_config(app: AppHandle, folder: String) -> Result<(), String> {
    let path = config_path(&app)?;
    crate::storage::write_json(&path, &ScannerConfig { folder: folder.trim().to_string() })?;
    crate::refresh_asset_scope(&app);
    Ok(())
}

// ══════════════════════════════════════════════════════════════════════════
//  PUENTE JNI — ScanBridge.kt (mismo patrón que camera.rs)
// ══════════════════════════════════════════════════════════════════════════

#[cfg(target_os = "android")]
async fn jni_scan(app: &AppHandle, method: &str) -> Result<String, String> {
    use tauri::Manager;
    let window = app.get_webview_window("main").ok_or("No se encontró la ventana principal")?;
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
    let method = method.to_string();

    window
        .with_webview(move |webview| {
            let handle = webview.jni_handle();
            handle.exec(move |env, activity, _webview| {
                let result = (|| -> Result<String, String> {
                    // El launcher se registró en MainActivity; para LANZAR el
                    // escáner hay que llamar a launchDocumentScanner (método
                    // de instancia, no estático). Para POLL se llama al
                    // estático de ScanBridge.
                    let s = if method == "start" {
                        let j = env.new_string("").map_err(|e| e.to_string())?;
                        env.call_method(activity, "launchDocumentScanner", "(Ljava/lang/String;)V", &[jni::objects::JValue::Object(&j)])
                            .map_err(|e| format!("launchDocumentScanner falló: {e}"))?;
                        "{}".to_string()
                    } else {
                        let class = wry::prelude::find_class(env, activity, "com.alejo.toolsmobile.ScanBridge".to_string()).map_err(|e| e.to_string())?;
                        let v = env.call_static_method(class, "poll", "()Ljava/lang/String;", &[])
                            .map_err(|e| format!("ScanBridge.poll falló: {e}"))?
                            .l()
                            .map_err(|e| e.to_string())?;
                        if v.is_null() { "{}".to_string() } else { env.get_string(&v.into()).map_err(|e| e.to_string())?.into() }
                    };
                    Ok(s)
                })();
                let _ = tx.send(result);
            });
        })
        .map_err(|e| format!("No se pudo acceder al webview: {e}"))?;

    match tokio::time::timeout(std::time::Duration::from_secs(20), rx).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err("ScanBridge no respondió".to_string()),
        Err(_) => Err("ScanBridge tardó demasiado".to_string()),
    }
}

#[tauri::command]
pub async fn scan_start(app: AppHandle, key: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let _ = key;
        jni_scan(&app, "start").await.map(|_| ())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, key);
        Err("Solo disponible en Android.".to_string())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub ready: bool,
    pub pages: Vec<String>,
    pub key: String,
}

#[tauri::command]
pub async fn scan_poll(app: AppHandle) -> Result<ScanResult, String> {
    #[cfg(target_os = "android")]
    {
        let raw = jni_scan(&app, "poll").await.unwrap_or_else(|_| "{}".to_string());
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap_or(serde_json::json!({ "ready": false }));
        Ok(ScanResult {
            ready: v.get("ready").and_then(|b| b.as_bool()).unwrap_or(false),
            pages: v.get("pages").and_then(|p| p.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()).unwrap_or_default(),
            key: v.get("key").and_then(|k| k.as_str()).unwrap_or("").to_string(),
        })
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(ScanResult { ready: false, pages: vec![], key: String::new() })
    }
}

// ══════════════════════════════════════════════════════════════════════════
//  PDF MULTIPÁGINA (DCTDecode / JPEG embebido)
// ══════════════════════════════════════════════════════════════════════════

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanPageInput {
    pub data_base64: String,
    pub width: u32,
    pub height: u32,
}

fn pdf_obj(id: u32, body: &str) -> Vec<u8> {
    format!("{id} 0 obj\n{body}\nendobj\n").into_bytes()
}

/// Arma un PDF multipágina con las imágenes JPEG dadas. Cada página escala
/// su MediaBox para que el lado mayor mida 612pt (letter) -- así una foto
/// de 3000px no produce un PDF de 3 metros; el content stream estira la
/// imagen al MediaBox completo.
fn build_pdf(pages: &[ScanPageInput]) -> Result<Vec<u8>, String> {
    if pages.is_empty() {
        return Err("No hay páginas para exportar.".to_string());
    }
    const PAGE_MAX: f64 = 612.0;

    // Orden de objetos: 1=Catalog, 2=Pages, y por cada página:
    // [img, content, page]. Se construye una lista ordenada (id, bytes).
    let mut objects: Vec<(u32, Vec<u8>)> = Vec::new();
    let mut page_ids: Vec<u32> = Vec::new();
    let mut next_id: u32 = 3;

    for p in pages {
        let bytes = crate::textures::base64_decode(&p.data_base64)?;
        let img_id = next_id;
        next_id += 1;
        let content_id = next_id;
        next_id += 1;
        let page_id = next_id;
        next_id += 1;

        let scale = (PAGE_MAX / (p.width.max(1) as f64)).min(PAGE_MAX / (p.height.max(1) as f64)).min(1.0);
        let pw = ((p.width as f64) * scale).max(1.0);
        let ph = ((p.height as f64) * scale).max(1.0);

        // Image XObject con el JPEG crudo (DCTDecode).
        let head = format!(
            "{img_id} 0 obj\n<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
            p.width, p.height, bytes.len()
        );
        let mut img = head.into_bytes();
        img.extend_from_slice(&bytes);
        img.extend_from_slice(b"\nendstream\nendobj\n");
        objects.push((img_id, img));

        // Content stream: dibuja la imagen estirada al MediaBox.
        let content = format!("q {pw:.2} 0 0 {ph:.2} 0 0 cm /Im{img_id} Do Q");
        objects.push((content_id, pdf_obj(content_id, &format!("<< /Length {} >>\nstream\n{}\nendstream", content.len(), content))));

        // Page object.
        objects.push((page_id, pdf_obj(page_id, &format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pw:.2} {ph:.2}] /Resources << /XObject << /Im{img_id} {img_id} 0 R >> >> /Contents {content_id} 0 R >>"
        ))));
        page_ids.push(page_id);
    }

    let kids = page_ids.iter().map(|id| format!("{id} 0 R")).collect::<Vec<_>>().join(" ");
    let count = page_ids.len();
    let catalog = pdf_obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    let pages_obj = pdf_obj(2, &format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids, count));

    let mut sorted = vec![(1u32, catalog), (2, pages_obj)];
    sorted.extend(objects);
    sorted.sort_by_key(|(id, _)| *id);

    let mut out: Vec<u8> = b"%PDF-1.4\n".to_vec();
    out.push(b'%'); out.push(0xe2); out.push(0xe3); out.push(0xcf); out.push(0xd3); out.push(b'\n');

    let mut offsets: Vec<(u32, u32)> = Vec::new();
    for (id, body) in &sorted {
        offsets.push((*id, out.len() as u32));
        out.extend_from_slice(body);
    }
    let xref_pos = out.len() as u32;
    let total = sorted.iter().map(|(id, _)| *id).max().unwrap_or(0) + 1;

    let mut xref = format!("xref\n0 {}\n", total).into_bytes();
    xref.extend_from_slice(b"0000000000 65535 f \n");
    for i in 1..total {
        match offsets.iter().find(|(id, _)| *id == i) {
            Some((_, off)) => xref.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes()),
            None => xref.extend_from_slice(b"0000000000 65535 f \n"),
        }
    }
    out.extend_from_slice(&xref);
    out.extend_from_slice(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n", total).as_bytes());
    Ok(out)
}

/// Exporta las páginas procesadas como PDF multipágina en la carpeta
/// configurada (scanner_config). Devuelve la ruta del archivo escrito.
#[tauri::command]
pub async fn scanner_export_pdf(app: AppHandle, name: String, pages: Vec<ScanPageInput>) -> Result<String, String> {
    let cfg = scanner_get_config(app.clone());
    if cfg.folder.is_empty() {
        return Err("Configurá primero la carpeta de destino.".to_string());
    }
    let dir = PathBuf::from(&cfg.folder);
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("No se pudo crear la carpeta: {e}"))?;

    let pdf = tokio::task::spawn_blocking(move || build_pdf(&pages))
        .await
        .map_err(|e| format!("Error interno: {e}"))??;

    let safe = crate::storage::sanitize_filename(&name, "documento");
    let mut file_name = format!("{safe}.pdf");
    let mut i = 2;
    while dir.join(&file_name).exists() {
        file_name = format!("{safe}-{i}.pdf");
        i += 1;
    }
    let path = dir.join(&file_name);
    let dest = path.clone();
    tokio::task::spawn_blocking(move || crate::storage::write_atomic(&dest, &pdf))
        .await
        .map_err(|e| format!("Error interno: {e}"))?
        .map_err(|e| format!("No se pudo escribir el PDF: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // "JPEG" falso: build_pdf NO valida el contenido del stream (solo lo
    // embebe con /Filter /DCTDecode) -- cualquier byte sirve para probar
    // la ESTRUCTURA del PDF. Los píxeles los valida el visor del teléfono.
    const FAKE_JPEG: &[u8] = b"\xFF\xD8\xFF\xE0 fake-jpeg-bytes \xFF\xD9";

    fn page(n: u32) -> ScanPageInput {
        ScanPageInput {
            data_base64: crate::textures::base64_encode(FAKE_JPEG),
            width: 1000 + n * 100,
            height: 800,
        }
    }

    fn parse_xref(pdf: &[u8]) -> Vec<(usize, u8)> {
        // Devuelve (offset, b'n'|b'f') según la tabla xref. 100% BYTES:
        // los offsets del xref son byte-offsets del archivo real -- NO se
        // puede pasar por from_utf8_lossy (el JPEG de prueba tiene bytes
        // inválidos que la conversión infla 1 byte -> 3, y toda la
        // correspondencia índice<->byte se rompe; bug del propio test).
        let find = |hay: &[u8], needle: &[u8]| -> Option<usize> {
            hay.windows(needle.len()).position(|w| w == needle)
        };
        let sx = find(pdf, b"startxref").expect("debe haber startxref");
        // La línea siguiente a "startxref" es el offset (dígitos).
        let after = &pdf[sx + b"startxref\n".len()..];
        let num_end = after.iter().position(|b| !b.is_ascii_digit()).expect("número tras startxref");
        let xref_pos: usize = std::str::from_utf8(&after[..num_end]).unwrap().trim().parse().expect("startxref numérico");
        assert_eq!(&pdf[xref_pos..xref_pos + 4], b"xref", "startxref debe caer en 'xref'");
        // Líneas del bloque xref, byte a byte.
        let block = &pdf[xref_pos..];
        let mut entries = Vec::new();
        let mut lines = block.split(|b| *b == b'\n').skip(2); // "xref", "0 N"
        for line in lines {
            if line.starts_with(b"trailer") { break; }
            if line.len() < 18 { continue; }
            let off: usize = std::str::from_utf8(&line[0..10]).unwrap().trim().parse().expect("offset xref numérico");
            entries.push((off, line[17]));
        }
        entries
    }

    #[test]
    fn pdf_de_1_pagina_tiene_estructura_valida() {
        let pdf = build_pdf(&[page(0)]).unwrap();
        let s = String::from_utf8_lossy(&pdf);
        assert!(s.starts_with("%PDF-1.4"));
        assert!(s.ends_with("%%EOF\n"));
        assert!(s.contains("/Type /Catalog"));
        assert!(s.contains("/Type /Pages"));
        assert!(s.contains("/Count 1"));
        assert!(s.contains("/Filter /DCTDecode"));
        assert!(s.contains("/Width 1000"));
        assert!(s.contains("/MediaBox [0 0 612.00 489.60]"), "820x800 escalado por PAGE_MAX=612: 612 x 489.6");
        // El JPEG embebido llega intacto (DCTDecode = sin recompresión).
        let raw = String::from_utf8_lossy(FAKE_JPEG).to_string();
        assert!(s.contains(&raw), "el stream del JPEG debe estar byte a byte");
    }

    #[test]
    fn pdf_multipagina_indexa_todos_los_objetos() {
        let pages: Vec<ScanPageInput> = (0..5).map(page).collect();
        let pdf = build_pdf(&pages).unwrap();
        let s = String::from_utf8_lossy(&pdf);
        assert!(s.contains("/Count 5"));
        assert_eq!(s.matches("/Type /Page ").count(), 5, "5 objetos Page");
        assert_eq!(s.matches("/Subtype /Image").count(), 5, "5 imágenes");

        // Cada entrada de la xref (salvo el 0 libre) debe apuntar EXACTO al
        // inicio de "N 0 obj" de su objeto. Un offset desalineado = PDF
        // que no abre en visores estrictos.
        let xref = parse_xref(&pdf);
        assert_eq!(xref[0].1, b'f', "objeto 0 libre");
        for (i, (off, kind)) in xref.iter().enumerate().skip(1) {
            assert_eq!(*kind, b'n', "objeto {i} debe estar en uso");
            let at = &pdf[*off..];
            let expected = format!("{i} 0 obj");
            assert!(
                at.starts_with(expected.as_bytes()),
                "offset del objeto {i} ({off}) no cae en '{expected}' -- cae en '{}'",
                String::from_utf8_lossy(&at[..at.len().min(20)])
            );
        }
    }

    /// Escribe un PDF con dos JPEG de verdad (ruta en SCAN_JPEG) para abrirlo con un visor.
    #[test]
    #[ignore]
    fn pdf_con_jpeg_real() {
        let jpeg = std::fs::read(std::env::var("SCAN_JPEG").unwrap()).unwrap();
        let hoja = || ScanPageInput { data_base64: crate::textures::base64_encode(&jpeg), width: 800, height: 1000 };
        std::fs::write(std::env::var("SCAN_OUT").unwrap(), build_pdf(&[hoja(), hoja()]).unwrap()).unwrap();
    }

    #[test]
    fn pdf_sin_paginas_falla_con_mensaje() {
        assert!(build_pdf(&[]).is_err());
    }
}
