// epub.rs — Lector de Libros (mobile).
//
// Un .epub es un .zip con XHTML adentro (spec OCF/OPF de IDPF). A
// diferencia del Lector de PDF (que usa PdfRenderer, nativo del SDK de
// Android vía JNI), acá NO hay ningún equivalente de plataforma -- el
// parseo es Rust puro multiplataforma (crate `zip`), sin puente Kotlin,
// mismo binario en Windows dev y en el APK.
//
// Alcance de esta primera versión (recorte a propósito, no un olvido):
//   - Solo .epub -- .mobi/.azw3 quedan afuera (formatos propietarios de
//     Amazon, requieren parsers completamente distintos).
//   - No se renderizan imágenes embebidas -- se extraen y descartan al
//     limpiar el XHTML de cada capítulo. La mayoría de las novelas/textos
//     largos (el caso de uso típico acá) no dependen de imágenes para
//     leerse; agregar esto exigiría servir cada imagen del zip como un
//     recurso propio (otro comando + manejo de content-type), significativo
//     para el beneficio real en este caso.
//   - Navegación por CAPÍTULO (unidad = un archivo XHTML del spine), no
//     paginación real dentro de un capítulo largo -- se scrollea. Mucho
//     más simple que reimplementar paginación por ancho de pantalla, y el
//     progreso guarda tanto el capítulo como la posición de scroll dentro
//     de él, así que "seguir donde quedé" funciona igual.
//   - El progreso de lectura se guarda LOCAL (app_data_dir), NO en la
//     carpeta sincronizada de libros. Esto es deliberado: el usuario pidió
//     antes que los cambios locales del celular NO afecten el sync (ver
//     syncthing.rs, modo "Recibir solamente") -- escribir un archivo de
//     progreso DENTRO de esa misma carpeta sincronizada sería exactamente
//     el tipo de cambio local que ese pedido buscaba evitar, y si la
//     carpeta está en "Recibir solamente" Syncthing directamente revertiría
//     ese archivo. El progreso sí sobrevive reinstalar/reabrir la app en
//     este mismo teléfono, pero no viaja a otro dispositivo todavía -- ver
//     el mensaje final al usuario para el trade-off explicado.
use once_cell::sync::Lazy;
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

// ══════════════════════════════════════════════════════════════════════════
//  CONFIG (carpeta de libros) -- mismo patrón que pdf.rs
// ══════════════════════════════════════════════════════════════════════════

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BookConfig {
    pub folder: String,
    // NUEVO: preferencia de lectura persistida -- pedido explícito del
    // usuario ("funciones de calidad de vida del lector"), sencillo de
    // sumar reusando el mismo archivo de config en vez de otro aparte.
    pub font_size: u32,
}

impl Default for BookConfig {
    fn default() -> Self {
        Self { folder: "/storage/emulated/0/Books".to_string(), font_size: 18 }
    }
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("book_config.json"))
}

// NUEVO (bug real reportado por el usuario): "Libros" y "PDF" tenían cada
// uno su propia carpeta configurada por separado (esta acá, con default
// propio "/storage/emulated/0/Books"; la de PDF en pdf.rs, default
// "/storage/emulated/0/Download") -- el usuario configuró la carpeta desde
// la pestaña PDF (donde SÍ hay accesos directos) pensando que aplicaba a
// todo "Lector de Documentos" (que se presenta como una sola herramienta
// con 2 pestañas, fusionada a propósito), y "Libros" seguía apuntando a su
// carpeta default vacía -- de ahí "tengo la carpeta seleccionada y me
// aparece vacío". Ahora la carpeta es UNA sola, compartida: folder acá se
// lee siempre de pdf::pdf_get_config() (la fuente de verdad), el campo
// "folder" de este struct queda solo por compatibilidad de (de)serialización
// pero se pisa siempre al leer. font_size sigue siendo propio de Libros
// (no tiene sentido compartirlo con PDF).
#[tauri::command]
pub fn book_get_config(app: AppHandle) -> BookConfig {
    let Ok(path) = config_path(&app) else {
        return BookConfig { folder: crate::pdf::pdf_get_config(app).folder, ..BookConfig::default() };
    };
    let mut cfg: BookConfig = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    cfg.folder = crate::pdf::pdf_get_config(app).folder;
    cfg
}

#[tauri::command]
pub fn book_set_config(app: AppHandle, folder: String, font_size: u32) -> Result<(), String> {
    // El folder que llega acá puede ser el viejo valor repetido sin cambios
    // (ver LectorDocs/ui.js: se llama solo para persistir font_size) -- se
    // ignora y se guarda el compartido de pdf.rs, así esta función nunca
    // puede volver a desincronizar las 2 carpetas.
    let _ = folder;
    let shared_folder = crate::pdf::pdf_get_config(app.clone()).folder;
    let path = config_path(&app)?;
    let cfg = BookConfig { folder: shared_folder, font_size: font_size.clamp(12, 32) };
    let s = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    crate::storage::write_atomic(&path, s.as_bytes())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookFile {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_at: i64,
}

#[tauri::command]
pub async fn book_list_folder(app: AppHandle, folder: String) -> Result<Vec<BookFile>, String> {
    if !crate::storage::has_all_files_access(&app).await? {
        return Err("Falta el permiso \"Acceso a todos los archivos\" -- pedilo desde Sincronización o en Ajustes del sistema.".to_string());
    }
    let dir = PathBuf::from(&folder);
    let mut out = Vec::new();
    let entries = std::fs::read_dir(&dir).map_err(|e| format!("No se pudo leer la carpeta: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() { continue; }
        let is_epub = path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("epub")).unwrap_or(false);
        if !is_epub { continue; }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        let meta = entry.metadata().ok();
        let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified_at = meta
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(BookFile { name, path: path.to_string_lossy().to_string(), size_bytes, modified_at });
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

/// Borra un .epub -- también limpia su progreso guardado.
#[tauri::command]
pub async fn book_delete_file(app: AppHandle, path: String) -> Result<(), String> {
    if !crate::storage::has_all_files_access(&app).await? {
        return Err("Falta el permiso \"Acceso a todos los archivos\".".to_string());
    }
    std::fs::remove_file(&path).map_err(|e| format!("No se pudo borrar el archivo: {e}"))?;
    let _guard = PROGRESS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read_all_progress(&app);
    if all.remove(&path).is_some() {
        let _ = write_all_progress(&app, &all);
    }
    Ok(())
}

/// Renombra un .epub dentro de la misma carpeta -- migra también su
/// progreso guardado (indexado por ruta) para no perder "dónde iba".
#[tauri::command]
pub async fn book_rename_file(app: AppHandle, path: String, new_name: String) -> Result<String, String> {
    if !crate::storage::has_all_files_access(&app).await? {
        return Err("Falta el permiso \"Acceso a todos los archivos\".".to_string());
    }
    let old = PathBuf::from(&path);
    let parent = old.parent().ok_or("Ruta inválida")?;
    // NUEVO (auditoría -- hallazgo GRAVE, path traversal): new_name venía
    // crudo del IPC y `parent.join()` con una ruta ABSOLUTA ("C:\..." o
    // "/data/...") la pisa entera -- se podía mover/renombrar cualquier
    // archivo del teléfono. Mismo saneo que dl_rename_file (ahora helper
    // común en storage.rs): sin separadores ni caracteres problemáticos no
    // hay forma de escapar del directorio padre.
    let safe_name = crate::storage::sanitize_filename(&new_name, "");
    if safe_name.is_empty() {
        return Err("El nombre no puede estar vacío.".to_string());
    }
    let target = parent.join(&safe_name);
    if target.exists() {
        return Err("Ya existe un archivo con ese nombre.".to_string());
    }
    std::fs::rename(&old, &target).map_err(|e| format!("No se pudo renombrar: {e}"))?;
    let new_path = target.to_string_lossy().to_string();
    let _guard = PROGRESS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read_all_progress(&app);
    if let Some(prog) = all.remove(&path) {
        all.insert(new_path.clone(), prog);
        let _ = write_all_progress(&app, &all);
    }
    Ok(new_path)
}

/// Vista previa chica de texto para la miniatura en la lista (pedido del
/// usuario -- "mini preview de la primera página, o de la última leída"):
/// como un .epub no tiene una imagen de página como el PDF, la miniatura
/// acá es un fragmento de texto del capítulo correspondiente (el 0 si el
/// libro nunca se abrió, o el del progreso guardado si ya se leyó algo).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookPreview {
    pub snippet: String,
    pub chapter_index: usize,
}

#[tauri::command]
pub async fn book_get_preview(app: AppHandle, path: String) -> Result<BookPreview, String> {
    if !crate::storage::has_all_files_access(&app).await? {
        return Err("Falta el permiso \"Acceso a todos los archivos\".".to_string());
    }
    let parsed = parse_epub(&path)?;
    let chapter_index = read_all_progress(&app)
        .get(&path)
        .map(|p| p.chapter_index.min(parsed.spine.len().saturating_sub(1)))
        .unwrap_or(0);
    let entry_name = parsed.spine.get(chapter_index).cloned().ok_or("Capítulo fuera de rango")?;
    let file = std::fs::File::open(&path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("No se pudo leer el epub: {e}"))?;
    let raw_bytes = zip_read_entry(&mut zip, &entry_name)?;
    let raw = String::from_utf8_lossy(&raw_bytes);
    let (html, _title) = clean_chapter_html(&raw);
    let text = strip_tags(&html);
    let snippet: String = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect();
    Ok(BookPreview { snippet, chapter_index })
}

// ══════════════════════════════════════════════════════════════════════════
//  PARSEO DE EPUB -- container.xml -> .opf (manifest + spine) -- regex en
//  vez de un parser XML completo: el XHTML/OPF de un EPUB real es bastante
//  regular para esto, y evita sumar una dependencia de parsing XML entera
//  solo para leer un puñado de atributos.
// ══════════════════════════════════════════════════════════════════════════

static ROOTFILE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"full-path="([^"]+)""#).unwrap());
static ITEM_TAG_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<item\b[^>]*/?>").build().unwrap());
static ID_ATTR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"\bid="([^"]+)""#).unwrap());
static HREF_ATTR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"\bhref="([^"]+)""#).unwrap());
static ITEMREF_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"<itemref\b[^>]*\bidref="([^"]+)""#).unwrap());
static TITLE_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<dc:title[^>]*>(.*?)</dc:title>").dot_matches_new_line(true).build().unwrap());

/// Decodifica percent-encoding (RFC 3986) -- hand-rolled en vez de sumar una
/// dependencia (percent-encoding/urlencoding) solo para esto, mismo criterio
/// que base64_decode en textures.rs. NUEVO (bug real de la revisión de
/// código): los href del manifest de un .opf son URIs y muchos generadores
/// de epub (conversores Word->epub, web->epub) los percent-codifican cuando
/// el nombre de archivo real tiene espacios o acentos -- ej.
/// href="Cap%C3%ADtulo%201.xhtml" apuntando a un miembro del zip llamado
/// literalmente "Capítulo 1.xhtml". Sin decodificar esto antes de buscar en
/// el zip (zip.by_name hace match exacto de bytes), esos capítulos nunca se
/// encontraban.
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 3 <= bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(hi), Some(lo)) = (hi, lo) {
                out.push((hi * 16 + lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    // NUEVO (auditoría -- hallazgo MENOR #10): los href del .opf son
    // atributos XML -- además del percent-encoding, también pueden traer
    // las 5 entidades XML predefinidas (ej. href="Cap%C3%ADtulo &amp;
    // 1.xhtml"). Sin decodificarlas, esos capítulos tampoco se encontraban
    // en el zip.
    decode_xml_entities(&String::from_utf8_lossy(&out))
}

fn decode_xml_entities(s: &str) -> String {
    // &amp; se reemplaza último a propósito -- si fuera primero,
    // "&amp;lt;" (un "&" literal seguido de "lt;") se decodificaría dos
    // veces y terminaría mal como "<" en vez de "&lt;".
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

// NUEVO (auditoría -- hallazgo MEDIO #5): un .epub manipulado (o corrupto)
// podía declarar una entrada de zip enorme -- read_to_end() la cargaba
// entera a memoria sin ningún límite antes de esto.
const MAX_ZIP_ENTRY_BYTES: u64 = 50 * 1024 * 1024; // 50 MB

fn zip_read_entry(zip: &mut zip::ZipArchive<std::fs::File>, name: &str) -> Result<Vec<u8>, String> {
    let mut file = zip.by_name(name).map_err(|e| format!("No se encontró {name} dentro del epub: {e}"))?;
    if file.size() > MAX_ZIP_ENTRY_BYTES {
        return Err(format!("{name} es demasiado grande ({} bytes, máximo {MAX_ZIP_ENTRY_BYTES})", file.size()));
    }
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).map_err(|e| format!("No se pudo leer {name}: {e}"))?;
    Ok(buf)
}

/// Resuelve una ruta relativa (como aparece en href="...") contra el
/// directorio del .opf -- los href del manifest son relativos a donde
/// vive el .opf, no a la raíz del zip.
fn resolve_relative(base_dir: &str, href: &str) -> String {
    if href.starts_with('/') { return href.trim_start_matches('/').to_string(); }
    let mut parts: Vec<&str> = if base_dir.is_empty() { Vec::new() } else { base_dir.split('/').collect() };
    for seg in href.split('/') {
        match seg {
            "." | "" => {}
            ".." => { parts.pop(); }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

struct ParsedBook {
    title: String,
    spine: Vec<String>, // rutas dentro del zip, en orden de lectura
}

fn parse_epub(path: &str) -> Result<ParsedBook, String> {
    let file = std::fs::File::open(path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("No es un .epub válido (zip corrupto): {e}"))?;

    let container = zip_read_entry(&mut zip, "META-INF/container.xml")?;
    let container_str = String::from_utf8_lossy(&container);
    let opf_path = ROOTFILE_RE
        .captures(&container_str)
        .map(|c| percent_decode(&c[1]))
        .ok_or("container.xml no tiene un rootfile válido")?;

    let opf_bytes = zip_read_entry(&mut zip, &opf_path)?;
    let opf_str = String::from_utf8_lossy(&opf_bytes).to_string();

    let opf_dir = opf_path.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default();

    // manifest: id -> href (resuelto contra la carpeta del .opf)
    let mut manifest: HashMap<String, String> = HashMap::new();
    for m in ITEM_TAG_RE.find_iter(&opf_str) {
        let tag = m.as_str();
        let (Some(id), Some(href)) = (ID_ATTR_RE.captures(tag), HREF_ATTR_RE.captures(tag)) else { continue };
        manifest.insert(id[1].to_string(), resolve_relative(&opf_dir, &percent_decode(&href[1])));
    }

    let spine: Vec<String> = ITEMREF_RE
        .captures_iter(&opf_str)
        .filter_map(|c| manifest.get(&c[1]).cloned())
        .collect();
    if spine.is_empty() {
        return Err("El epub no tiene capítulos (spine vacío) -- ¿archivo corrupto?".to_string());
    }

    let title = TITLE_RE
        .captures(&opf_str)
        .map(|c| strip_tags(&c[1]).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            PathBuf::from(path).file_stem().and_then(|s| s.to_str()).unwrap_or("Sin título").to_string()
        });

    Ok(ParsedBook { title, spine })
}

// ══════════════════════════════════════════════════════════════════════════
//  LIMPIEZA DE XHTML DE CAPÍTULO -- se descartan script/style/img/svg, el
//  resto de las etiquetas se dejan pasar tal cual (el WebView las renderiza
//  igual sin el CSS propio del epub, que tampoco se porta -- suficiente
//  para lectura de texto plano con la tipografía de la app).
// ══════════════════════════════════════════════════════════════════════════

static BODY_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<body[^>]*>(.*)</body>").dot_matches_new_line(true).build().unwrap());
static SCRIPT_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<script[^>]*>.*?</script>").dot_matches_new_line(true).build().unwrap());
static STYLE_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<style[^>]*>.*?</style>").dot_matches_new_line(true).build().unwrap());
static SVG_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<svg[^>]*>.*?</svg>").dot_matches_new_line(true).build().unwrap());
static IMG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<img\b[^>]*/?>").unwrap());
static TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
static HEADING_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<h[1-3][^>]*>(.*?)</h[1-3]>").dot_matches_new_line(true).build().unwrap());

// NUEVO (auditoría -- hallazgo GRAVE, XSS con EPUB malicioso): el HTML de
// capítulo viaja al webview con `invoke()` alcanzable -- un <iframe>, un
// <object>, un atributo on* o un href="javascript:" de un EPUB hostil son
// ejecución de código con acceso a TODO el IPC (borrar archivos, leer la
// API key de Syncthing). El sanitizador DOMParser del frontend es la
// defensa principal, pero es defense-in-depth: el backend también limpia
// lo peor acá, por si mañana se inyecta el HTML por otro camino o el
// sanitizador del frontend regresa.
static NOSCRIPT_RE: Lazy<Regex> = Lazy::new(|| RegexBuilder::new(r"<noscript[^>]*>.*?</noscript>").dot_matches_new_line(true).build().unwrap());
static DANGEROUS_TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)</?(noscript|iframe|object|embed|meta|link|base|form|applet)\b[^>]*>"#).unwrap());
static EVENT_ATTR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#).unwrap());
static JS_SCHEME_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)(\shref|\sxlink:href)\s*=\s*("|')?\s*javascript:[^"'>\s]*"#).unwrap());

fn strip_tags(s: &str) -> String {
    TAG_RE.replace_all(s, "").to_string()
}

fn clean_chapter_html(raw: &str) -> (String, Option<String>) {
    let body = BODY_RE.captures(raw).map(|c| c[1].to_string()).unwrap_or_else(|| raw.to_string());
    let cleaned = SCRIPT_RE.replace_all(&body, "");
    let cleaned = STYLE_RE.replace_all(&cleaned, "");
    let cleaned = SVG_RE.replace_all(&cleaned, "");
    let cleaned = IMG_RE.replace_all(&cleaned, "");
    // NUEVO (ver comentario arriba): tags activos, <noscript> completo (su
    // contenido se parsea distinto según scripting habilitado o no -- es el
    // vector mXSS del sanitizador del frontend) y atributos/eventos peligrosos.
    let cleaned = NOSCRIPT_RE.replace_all(&cleaned, "");
    let cleaned = DANGEROUS_TAG_RE.replace_all(&cleaned, "");
    let cleaned = EVENT_ATTR_RE.replace_all(&cleaned, "");
    // OJO: r##"..."## (doble hash) -- el reemplazo en sí contiene `"#"`,
    // que terminaría un raw string r#"..."# antes de tiempo.
    let cleaned = JS_SCHEME_RE.replace_all(&cleaned, r##" href="#"##);

    let chapter_title = HEADING_RE.captures(&cleaned).map(|c| strip_tags(&c[1]).trim().to_string()).filter(|s| !s.is_empty());

    (cleaned.trim().to_string(), chapter_title)
}

// ══════════════════════════════════════════════════════════════════════════
//  SESIONES -- igual que PdfBridge del lado Kotlin, pero acá no hace falta
//  mantener el zip abierto entre llamadas: releer un capítulo puntual de un
//  epub (típicamente unos cientos de KB a pocos MB en total) es rápido, así
//  que cada get_chapter reabre el archivo -- evita lidiar con guardar un
//  ZipArchive<File> (no Send/Sync-friendly para un Mutex estático usado
//  desde comandos async) por un ahorro de tiempo insignificante.
// ══════════════════════════════════════════════════════════════════════════

struct BookSession {
    path: String,
    spine: Vec<String>,
}

static SESSIONS: Lazy<Mutex<HashMap<String, BookSession>>> = Lazy::new(|| Mutex::new(HashMap::new()));

fn new_session_id() -> String {
    static COUNTER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("{now:x}-{:x}", COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookOpenResult {
    pub session_id: String,
    pub title: String,
    pub chapter_count: usize,
}

#[tauri::command]
pub async fn book_open(app: AppHandle, path: String) -> Result<BookOpenResult, String> {
    // NUEVO (revisión de código): a diferencia de book_list_folder, este
    // comando aceptaba cualquier ruta cruda desde IPC sin pasar por el
    // gate de permiso -- lo alinea con el resto de los comandos que tocan
    // storage compartido.
    if !crate::storage::has_all_files_access(&app).await? {
        return Err("Falta el permiso \"Acceso a todos los archivos\" -- pedilo desde Sincronización o en Ajustes del sistema.".to_string());
    }
    let parsed = parse_epub(&path)?;
    let session_id = new_session_id();
    let chapter_count = parsed.spine.len();
    let title = parsed.title.clone();
    SESSIONS.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.clone(), BookSession { path, spine: parsed.spine });
    Ok(BookOpenResult { session_id, title, chapter_count })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChapterResult {
    pub html: String,
    pub title: Option<String>,
}

#[tauri::command]
pub fn book_get_chapter(session_id: String, chapter_index: usize) -> Result<ChapterResult, String> {
    let (path, entry_name) = {
        let sessions = SESSIONS.lock().unwrap_or_else(|e| e.into_inner());
        let session = sessions.get(&session_id).ok_or("Sesión no encontrada -- ¿se cerró el libro?")?;
        let entry_name = session.spine.get(chapter_index).ok_or("Índice de capítulo fuera de rango")?.clone();
        (session.path.clone(), entry_name)
    };
    let file = std::fs::File::open(&path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("No se pudo leer el epub: {e}"))?;
    let raw_bytes = zip_read_entry(&mut zip, &entry_name)?;
    let raw = String::from_utf8_lossy(&raw_bytes);
    let (html, title) = clean_chapter_html(&raw);
    Ok(ChapterResult { html, title })
}

#[tauri::command]
pub fn book_close(session_id: String) {
    SESSIONS.lock().unwrap_or_else(|e| e.into_inner()).remove(&session_id);
}

// ══════════════════════════════════════════════════════════════════════════
//  PROGRESO DE LECTURA -- local (app_data_dir), ver nota grande al
//  principio del archivo sobre por qué NO se guarda en la carpeta
//  sincronizada.
// ══════════════════════════════════════════════════════════════════════════

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BookProgress {
    pub chapter_index: usize,
    pub scroll_fraction: f64,
    pub updated_at: i64,
    /// NUEVO (pedido del usuario -- marcar un libro como "Estoy leyendo"
    /// para verlo primero en la lista y en el widget del Hub). `#[serde
    /// (default)]` para que el book_progress.json ya guardado en el
    /// dispositivo (sin este campo) siga leyéndose bien -- todo lo viejo
    /// se interpreta como `false`.
    #[serde(default)]
    pub currently_reading: bool,
}

fn progress_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("book_progress.json"))
}

// NUEVO (auditoría -- hallazgo MEDIO #6): serializa el read-modify-write de
// book_progress.json -- mismo patrón que PROGRESS_LOCK en pdf.rs.
static PROGRESS_LOCK: Mutex<()> = Mutex::new(());

fn read_all_progress(app: &AppHandle) -> HashMap<String, BookProgress> {
    let Ok(path) = progress_path(app) else { return HashMap::new() };
    std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// Escritura atómica de book_progress.json: se escribe a un .tmp en el
/// mismo directorio y recién después se renombra -- así una escritura
/// interrumpida (o una concurrente) nunca deja el archivo
/// truncado/corrupto a medio escribir.
fn write_all_progress(app: &AppHandle, all: &HashMap<String, BookProgress>) -> Result<(), String> {
    let path = progress_path(app)?;
    let s = serde_json::to_string_pretty(all).map_err(|e| e.to_string())?;
    crate::storage::write_atomic(&path, s.as_bytes())
}

#[tauri::command]
pub fn book_get_progress(app: AppHandle, path: String) -> Option<BookProgress> {
    let _guard = PROGRESS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    read_all_progress(&app).get(&path).cloned()
}

#[tauri::command]
pub fn book_set_progress(app: AppHandle, path: String, chapter_index: usize, scroll_fraction: f64) -> Result<(), String> {
    let _guard = PROGRESS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read_all_progress(&app);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    // Preserva currently_reading si ya había progreso guardado para este
    // libro -- guardar el avance de lectura no debería desmarcarlo.
    let currently_reading = all.get(&path).map(|p| p.currently_reading).unwrap_or(false);
    all.insert(path, BookProgress { chapter_index, scroll_fraction, updated_at: now, currently_reading });
    write_all_progress(&app, &all)
}

/// Marca (o desmarca) un libro como "Estoy leyendo". Solo puede haber uno
/// marcado a la vez -- pedido explícito del usuario, para que el widget del
/// Hub (Fase 1) pueda mostrarlo sin ambigüedad -- así que marcar uno nuevo
/// desmarca cualquier otro.
#[tauri::command]
pub fn book_set_currently_reading(app: AppHandle, path: String, value: bool) -> Result<(), String> {
    let _guard = PROGRESS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read_all_progress(&app);
    if value {
        for prog in all.values_mut() { prog.currently_reading = false; }
    }
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    let entry = all.entry(path).or_insert_with(|| BookProgress { chapter_index: 0, scroll_fraction: 0.0, updated_at: now, currently_reading: false });
    entry.currently_reading = value;
    write_all_progress(&app, &all)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    /// Un EPUB como los de verdad: mimetype sin comprimir, el resto con deflate y un capítulo con acento y espacio.
    #[test]
    fn lee_un_epub_comprimido_con_nombres_acentuados() {
        let path = std::env::temp_dir().join(format!("atelier-prueba-{}.epub", std::process::id()));
        let mut z = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        let deflate = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut add = |name: &str, opts: SimpleFileOptions, body: &str| {
            z.start_file(name, opts).unwrap();
            z.write_all(body.as_bytes()).unwrap();
        };
        add("mimetype", SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored), "application/epub+zip");
        add("META-INF/container.xml", deflate, r#"<container><rootfiles><rootfile full-path="OEBPS/libro.opf"/></rootfiles></container>"#);
        add("OEBPS/libro.opf", deflate, r#"<package><metadata><dc:title>Prueba</dc:title></metadata><manifest><item id="c1" href="Cap%C3%ADtulo%201.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>"#);
        add("OEBPS/Capítulo 1.xhtml", deflate, "<html><body><p>Había una vez</p></body></html>");
        z.finish().unwrap();

        let parsed = parse_epub(path.to_str().unwrap());
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
        let parsed = parsed.unwrap();
        assert_eq!(parsed.spine, vec!["OEBPS/Capítulo 1.xhtml".to_string()]);
        let chapter = zip_read_entry(&mut zip, &parsed.spine[0]).unwrap();
        assert!(String::from_utf8(chapter).unwrap().contains("Había una vez"));
        std::fs::remove_file(&path).unwrap();
    }

    /// Un epub malicioso declara 10 bytes en la cabecera y trae un deflate que
    /// se expande a 120 MB: el tope de 50 MB no puede fiarse del tamaño declarado.
    #[test]
    fn entrada_que_miente_en_el_tamano_no_se_carga_entera() {
        let path = std::env::temp_dir().join(format!("atelier-bomba-{}.epub", std::process::id()));
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            z.start_file("bomba.xhtml", SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).unwrap();
            let ceros = vec![0u8; 1024 * 1024];
            for _ in 0..120 { z.write_all(&ceros).unwrap(); }
            z.finish().unwrap();
        }
        // Falsifica el tamaño descomprimido (local header y directorio central).
        let mut bytes = std::fs::read(&path).unwrap();
        let mentira = 10u32.to_le_bytes();
        for i in 0..bytes.len() - 30 {
            if bytes[i..i + 4] == [0x50, 0x4b, 0x03, 0x04] { bytes[i + 22..i + 26].copy_from_slice(&mentira); }
            if bytes[i..i + 4] == [0x50, 0x4b, 0x01, 0x02] { bytes[i + 24..i + 28].copy_from_slice(&mentira); }
        }
        std::fs::write(&path, &bytes).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
        let r = zip_read_entry(&mut zip, "bomba.xhtml");
        let _ = std::fs::remove_file(&path);
        match r {
            Ok(v) => assert!(v.len() as u64 <= MAX_ZIP_ENTRY_BYTES, "se cargaron {} bytes en memoria", v.len()),
            Err(_) => {}
        }
    }
}
