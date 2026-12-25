// links.rs — "Leer después" (F4b del rediseño).
//
// Cola de enlaces compartidos desde otras apps, agrupados por la app/sitio
// de origen. Storage vía el helper común (storage.rs: atómico + lock +
// anti-colapso), mismo patrón que notes.rs/expenses.rs.
//
// Lectura offline (best-effort): links_fetch baja el HTML con el cliente
// TLS estricto (tls.rs) y extrae título + texto plano con heurísticas
// ligeras (quitar script/style/nav/header/footer, colapsar whitespace).
// No es un extractor tipo Readability completo -- alcanza para "leer el
// cuerpo de un artículo sin internet". Si el fetch falla (paywall, app
// que no es una web, red caída), el link queda sin contenido offline y la
// UI cae a "abrir en el navegador" (opener) sin romper nada.
use once_cell::sync::Lazy;
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LinkItem {
    pub id: String,
    pub url: String,
    pub title: String,
    pub app: String,        // app de origen (label) si se conoce
    pub domain: String,     // dominio del sitio (para agrupar)
    pub read: bool,
    pub created_at: i64,
    pub offline_text: Option<String>,
}

fn links_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("links.json"))
}

fn read_all(app: &AppHandle) -> Result<Vec<LinkItem>, String> {
    let _guard = crate::storage::storage_lock();
    let path = links_path(app)?;
    match crate::storage::read_json::<Vec<LinkItem>>(&path)? {
        Some(items) => Ok(items),
        None => Ok(Vec::new()),
    }
}

fn write_all(app: &AppHandle, items: &[LinkItem]) -> Result<(), String> {
    let path = links_path(app)?;
    crate::storage::write_json(&path, &items)
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn rand_u16() -> u16 {
    static COUNTER: std::sync::atomic::AtomicU16 = std::sync::atomic::AtomicU16::new(0);
    COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

/// Dominio legible ("www.youtube.com" -> "youtube.com", sin "www.").
fn domain_of(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    host.trim_start_matches("www.").to_string()
}

static URL_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"https?://[^\s"'<>]+"#).unwrap());

/// Extrae la primera URL http(s) de un texto compartido (puede venir con
/// texto alrededor, ej. "mirá esto https://...").
pub fn extract_url(text: &str) -> Option<String> {
    URL_RE.find(text).map(|m| m.as_str().trim_end_matches(['.', ',', ';', ')']).to_string())
}

#[tauri::command]
pub fn links_list(app: AppHandle) -> Result<Vec<LinkItem>, String> {
    let mut items = read_all(&app)?;
    // Más recientes primero (la cola).
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(items)
}

/// Agrega (o re-abre) un link. Dedup por URL normalizada: si ya existe,
/// se trae al frente de la cola y se marca no-leído (volver a compartirlo
/// = "lo quiero leer ahora"), en vez de acumular duplicados.
#[tauri::command]
pub fn links_add(app: AppHandle, url: String, app_label: String, title: String) -> Result<LinkItem, String> {
    let url = url.trim().to_string();
    if extract_url(&url).is_none() {
        return Err("No parece un enlace.".to_string());
    }
    let _guard = crate::storage::storage_lock();
    let mut items = read_all(&app)?;
    let domain = domain_of(&url);

    if let Some(existing) = items.iter_mut().find(|l| l.url == url) {
        existing.created_at = now_millis();
        existing.read = false;
        if !app_label.is_empty() { existing.app = app_label; }
        if !title.trim().is_empty() { existing.title = title.trim().to_string(); }
        let item = existing.clone();
        write_all(&app, &items)?;
        return Ok(item);
    }

    let item = LinkItem {
        id: format!("{:x}-{:04x}", now_millis(), rand_u16()),
        title: if title.trim().is_empty() { domain.clone() } else { title.trim().to_string() },
        app: app_label,
        domain,
        url,
        read: false,
        created_at: now_millis(),
        offline_text: None,
    };
    items.push(item.clone());
    write_all(&app, &items)?;
    Ok(item)
}

#[tauri::command]
pub fn links_mark_read(app: AppHandle, id: String, read: bool) -> Result<(), String> {
    let _guard = crate::storage::storage_lock();
    let mut items = read_all(&app)?;
    if let Some(l) = items.iter_mut().find(|l| l.id == id) {
        l.read = read;
        write_all(&app, &items)?;
    }
    Ok(())
}

#[tauri::command]
pub fn links_delete(app: AppHandle, id: String) -> Result<(), String> {
    let _guard = crate::storage::storage_lock();
    let mut items = read_all(&app)?;
    items.retain(|l| l.id != id);
    write_all(&app, &items)
}

// ══════════════════════════════════════════════════════════════════════════
//  LECTURA OFFLINE (best-effort)
// ══════════════════════════════════════════════════════════════════════════

// NUEVO (tests encontraron bug real): el regex original usaba backreference
// ("...</\1>") que el crate `regex` NO soporta -- Lazy::new habría panickeado
// en producción en el primer links_fetch. Sin backreference: un regex por
// tag (compilados una vez) + limpieza de tags huérfanos sin cierre.
static BLOCK_TAGS: &[&str] = &["script", "style", "noscript", "iframe", "svg", "nav", "header", "footer", "aside", "form", "button"];

static BLOCK_RES: Lazy<Vec<Regex>> = Lazy::new(|| {
    BLOCK_TAGS
        .iter()
        .map(|t| RegexBuilder::new(&format!(r"<{t}\b[^>]*>.*?</{t}>")).dot_matches_new_line(true).case_insensitive(true).build().unwrap())
        .collect()
});
static BLOCK_ORPHAN_RES: Lazy<Vec<Regex>> = Lazy::new(|| {
    BLOCK_TAGS
        .iter()
        .map(|t| Regex::new(&format!(r#"</?{t}\b[^>]*>"#)).unwrap())
        .collect()
});
static TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
static TITLE_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<title[^>]*>(.*?)</title>").dot_matches_new_line(true).case_insensitive(true).build().unwrap());
static MULTI_SPACE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[ \t\r\f\v]+").unwrap());
static BLANK_LINES_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\n{3,}").unwrap());

fn decode_entities(s: &str) -> String {
    // Entidades más comunes -- suficiente para texto de artículo. (Un
    // parser HTML completo no vale la dependencia para esto.)
    s.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&rsquo;", "'")
        .replace("&ldquo;", "\"")
        .replace("&rdquo;", "\"")
}

/// Título + texto plano de un HTML de artículo (lo que usa links_fetch).
/// Extraído a función propia para poder testearla 1:1 con producción.
fn extract_article(html: &str) -> (String, String) {
    let title = TITLE_RE.captures(html)
        .map(|c| decode_entities(&c[1]).trim().to_string())
        .unwrap_or_default();

    let mut cleaned = html.to_string();
    for re in BLOCK_RES.iter() {
        cleaned = re.replace_all(&cleaned, "").to_string();
    }
    for re in BLOCK_ORPHAN_RES.iter() {
        cleaned = re.replace_all(&cleaned, "").to_string();
    }
    let text = TAG_RE.replace_all(&cleaned, "\n");
    let text = decode_entities(&text);
    let text = MULTI_SPACE_RE.replace_all(&text, " ");
    let text: String = text.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n");
    let text = BLANK_LINES_RE.replace_all(&text, "\n\n").to_string();
    (title, text.chars().take(40_000).collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchedContent {
    pub id: String,
    pub title: String,
    pub text: String,
}

const MAX_PAGE_BYTES: usize = 2 * 1024 * 1024;

/// Lee el cuerpo de la respuesta sin pasarse de `max` bytes en memoria.
async fn read_capped(resp: reqwest::Response, max: usize) -> Result<Vec<u8>, String> {
    use futures_util::StreamExt;
    let too_big = || "La página es demasiado grande para guardar offline.".to_string();
    if resp.content_length().is_some_and(|n| n > max as u64) {
        return Err(too_big());
    }
    let mut out = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        if out.len() + chunk.len() > max {
            return Err(too_big());
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

/// Baja la página del link y extrae título + texto plano. No persiste:
/// el frontend decide si guardar el texto offline o solo mostrarlo.
#[tauri::command]
pub async fn links_fetch(app: AppHandle, id: String) -> Result<FetchedContent, String> {
    let items = read_all(&app)?;
    let link = items.iter().find(|l| l.id == id).cloned().ok_or("Enlace no encontrado")?;

    let client = crate::tls::client("Atelier-LeerDespues/1.0", 20);
    let resp = client.get(&link.url).send().await.map_err(|e| format!("No se pudo cargar la página: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("El sitio respondió {}", resp.status()));
    }
    // Tope de 2MB: nadie necesita más para leer un artículo, y evita que
    // una página enorme se coma la RAM (se corta APENAS se pasa del tope:
    // `resp.bytes()` bajaba el cuerpo entero a memoria y recién después
    // miraba el tamaño -- un enlace a un video de 1 GB mataba la app).
    let bytes = read_capped(resp, MAX_PAGE_BYTES).await?;
    let html = String::from_utf8_lossy(&bytes);

    let (title, text) = extract_article(&html);
    let title = if title.is_empty() { link.title.clone() } else { title };

    Ok(FetchedContent { id: link.id, title, text })
}

/// Persiste el texto offline extraído (el frontend lo llama tras
/// links_fetch si el usuario quiere conservar la copia sin internet).
#[tauri::command]
pub fn links_save_content(app: AppHandle, id: String, title: String, text: String) -> Result<(), String> {
    let _guard = crate::storage::storage_lock();
    let mut items = read_all(&app)?;
    if let Some(l) = items.iter_mut().find(|l| l.id == id) {
        if !title.trim().is_empty() { l.title = title.trim().to_string(); }
        l.offline_text = Some(text);
        write_all(&app, &items)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Servidor que manda `total` bytes en trozos de 64 KB (sin
    /// Content-Length, como un streaming) y devuelve cuántos alcanzó a
    /// mandar cuando el cliente se fue.
    fn servidor_enorme(total: usize) -> (String, std::sync::mpsc::Receiver<usize>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let Ok((mut s, _)) = listener.accept() else { return };
            let mut buf = [0u8; 2048];
            let _ = s.read(&mut buf);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n");
            let chunk = [b'x'; 65536];
            let mut sent = 0usize;
            while sent < total && s.write_all(&chunk).is_ok() {
                sent += chunk.len();
            }
            let _ = tx.send(sent);
        });
        (format!("http://127.0.0.1:{port}/video"), rx)
    }

    #[test]
    fn pagina_enorme_se_corta_al_pasar_el_tope_y_no_se_baja_entera() {
        let total = 200 * 1024 * 1024;
        let client = crate::tls::client("test", 30);
        // Antes: `resp.bytes()` se tragaba los 200 MB en memoria.
        let (url, rx) = servidor_enorme(total);
        let todo = tauri::async_runtime::block_on(async { client.get(&url).send().await.unwrap().bytes().await.unwrap().len() });
        assert_eq!(todo, total);
        let _ = rx.recv();
        // Ahora: error apenas pasa de 2 MB; el servidor ve el corte enseguida.
        let (url, rx) = servidor_enorme(total);
        let r = tauri::async_runtime::block_on(async { read_capped(client.get(&url).send().await.unwrap(), MAX_PAGE_BYTES).await });
        assert!(r.is_err());
        let enviados = rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap();
        assert!(enviados < 64 * 1024 * 1024, "el servidor mandó {enviados} bytes: el cliente no cortó a tiempo");
    }

    #[test]
    fn extract_url_de_texto_compartido() {
        assert_eq!(
            extract_url("mirá esto https://www.youtube.com/watch?v=abc"),
            Some("https://www.youtube.com/watch?v=abc".to_string())
        );
        // Signos de puntuación final no son parte de la URL.
        assert_eq!(
            extract_url("https://example.com/x, después sigo"),
            Some("https://example.com/x".to_string())
        );
        assert_eq!(
            extract_url("(https://example.com/a)"),
            Some("https://example.com/a".to_string())
        );
        // Sin URL -> None. URL relativa de app -> None.
        assert_eq!(extract_url("compartiste una canción"), None);
        assert_eq!(extract_url(""), None);
        // FTP no http(s) -> el regex solo matchea http(s), y "ftp://x" no
        // contiene "http" así que None.
        assert_eq!(extract_url("ftp://files.example.com/a"), None);
    }

    #[test]
    fn domain_of_normaliza_www() {
        assert_eq!(domain_of("https://www.youtube.com/watch?v=1"), "youtube.com");
        assert_eq!(domain_of("http://example.com/a/b?c"), "example.com");
        assert_eq!(domain_of("no-es-una-url"), "no-es-una-url");
    }

    #[test]
    fn decode_entities_comunes() {
        assert_eq!(decode_entities("A &amp; B &lt;tag&gt; &#39;x&#39;"), "A & B <tag> 'x'");
        assert_eq!(decode_entities("Jose &nbsp; Maria"), "Jose   Maria");
    }

    #[test]
    fn filtro_html_deja_solo_texto_de_articulo() {
        let html = r#"<html><head><title>El título</title><style>body{color:red}</style></head>
            <body>
            <script>alert(1)</script>
            <nav>Menú Menú Menú</nav>
            <article><p>Primer párrafo del &amp; artículo.</p><p>Segundo párrafo.</p></article>
            <footer>Copyright blah</footer>
            </body></html>"#;
        // NUEVO: testea extract_article (la MISMA función que usa
        // links_fetch) -- antes el test duplicaba el pipeline a mano y
        // no habría cazado el panic del backreference.
        let (title, text) = extract_article(html);
        assert_eq!(title, "El título");
        assert!(!text.contains("alert"), "script debe irse");
        assert!(!text.contains("Menú"), "nav debe irse");
        assert!(!text.contains("Copyright"), "footer debe irse");
        assert!(text.contains("Primer párrafo del & artículo."));
        assert!(text.contains("Segundo párrafo."));
    }

    #[test]
    fn extract_article_sobrevive_html_sin_cierre() {
        // Página podada a mitad: tags sin cerrar no deben colgar el parse
        // ni dejar el tag abierto en el texto.
        let (title, text) = extract_article("<html><body><p>Texto visible");
        assert!(text.contains("Texto visible"));
        assert!(!text.contains('<'), "no deben quedar tags: {text:?}");
        let _ = title;
    }
}
