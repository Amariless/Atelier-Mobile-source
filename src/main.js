// main.js — shell de Atelier.
//
// Mismo patrón que la app de escritorio (alejo-tools/src/main.js): cada
// herramienta vive en tools/<Id>/ con tool.json + ui.js + style.css
// opcional, list_tools()/get_tool_ui()/get_tool_style() del lado Rust las
// descubre, y cada ui.js se ejecuta con el mismo contrato de funciones
// (window._toolCtx, registerRenderer/getRenderer, invoke, el, lbl,
// runTool, appendLine, etc.) — así una herramienta portada desde el
// escritorio necesita tocar lo mínimo de su ui.js para correr acá.
//
// Navegación (rediseño por pilares, propuesta de diseño aprobada): la
// pantalla base ya no es una lista plana -- es un Hub en Bento grid
// (tarjetas en vivo para las herramientas persistentes, accesos directos
// para el resto) más un buscador universal, con una barra inferior de 4
// pilares (Favoritos, Conectividad, Productividad, Suite Creativa) que
// filtra a una lista de esa categoría. Cualquier herramienta se abre en
// como mucho 2 toques (tab + tarjeta) o 1 (buscador). Tocar una
// herramienta entra a pantalla completa con una flecha "←" arriba a la
// izquierda para volver -- eso no cambia.
//
// Lo que NO se portó (no tiene sentido en un teléfono, o es exclusivo de
// Windows en el original): barra de título sin bordes + drag, bandeja del
// sistema, autostart, mini-navegador de búsqueda, autofill de WebView2,
// SkinManager (skins de escritorio con ventana transparente), F11/F12.
const { invoke } = window.__TAURI__.core;
const { listen }  = window.__TAURI__.event;

// ════════════════════════════════════════════════════════
//  VENDOR / STACK DE MOTION (F2) — ver scripts/update-vendor.sh y
//  src/vendor/VERSIONS.md para versiones, licencias e integridad.
//
//  Al boot solo se cargan (ver index.html): GSAP core + Flip +
//  Draggable + InertiaPlugin + Floating UI (UMD clásicos, globales) y
//  AutoAnimate (este import ESM, ~3.5KB). Todo lo demás es LAZY con
//  loadVendor(): se paga el peso solo al abrir la herramienta que lo usa
//  (three ~400KB, Lottie ~170KB, Chart.js ~200KB, etc.).
//
//  Contrato con el sistema de tools (ui.js corre con new Function):
//  los UMD quedan como globales (window.gsap, window.FloatingUIDOM) y
//  loadVendor() también se expone en _toolCtx -- un ui.js puede hacer
//  `ctx.loadVendor("three")` y el import() dinámico resuelve igual
//  dentro de new Function (es una expresión, no sintaxis de módulo).
// ════════════════════════════════════════════════════════
import autoAnimate from "./vendor/auto-animate.min.mjs";
window.autoAnimate = autoAnimate;

// Sistema de componentes interactivos (F2): sheet con drag-to-dismiss,
// dialog de confirmación/alerta, toasts y haptics. Ver ui-kit.js.
import { haptic, toast, showSheet, confirmDialog, alertDialog } from "./ui-kit.js";
import { pushBack, syncBack, clearSynced, setOwnerGetter } from "./back.js";

// Registro explícito de los plugins GSAP cargados al boot (práctica
// recomendada por GSAP: con builds UMD el auto-registro del plugin existe,
// pero verificamos en el smoke test que Flip.getState falla si el registro
// no ocurrió todavía -- registerPlugin es idempotente y barato, así que el
// shell lo hace una vez acá y las tools pueden usar window.Flip /
// window.Draggable directo). MorphSVG se registra cuando loadVendor lo
// carga (es lazy): su registro va en el .then del loadVendor de MorphSVG.
if (window.gsap) {
    try { window.gsap.registerPlugin(window.Flip, window.Draggable, window.InertiaPlugin); }
    catch (e) { console.warn("No se pudieron registrar los plugins de GSAP:", e); }
}

const VENDOR_REGISTRY = {
    morph:      { type: "script", url: "/vendor/MorphSVGPlugin.min.js" },
    embla:      { type: "script", url: "/vendor/embla-carousel.umd.js" },
    lottie:     { type: "script", url: "/vendor/lottie_light.min.js" },
    chart:      { type: "script", url: "/vendor/chart.umd.min.js" },
    confetti:   { type: "script", url: "/vendor/confetti.browser.min.js" },
    three:      { type: "module", url: "/vendor/three/three.module.js" },
    freehand:   { type: "module", url: "/vendor/perfect-freehand.min.mjs" },
    photoswipe: { type: "module", url: "/vendor/photoswipe/photoswipe.esm.js", css: "/vendor/photoswipe/photoswipe.css" },
};
const _vendorPromises = {}; // name -> Promise (cachea: una carga por sesión)

function loadVendor(name) {
    if (_vendorPromises[name]) return _vendorPromises[name];
    const entry = VENDOR_REGISTRY[name];
    if (!entry) return Promise.reject(new Error(`Vendor desconocido: ${name}`));
    let p;
    if (entry.type === "module") {
        if (entry.css && !document.querySelector(`link[data-vendor="${name}"]`)) {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = entry.css;
            link.dataset.vendor = name;
            document.head.appendChild(link);
        }
        p = import(entry.url);
    } else {
        p = new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = entry.url;
            s.onload = () => resolve();
            s.onerror = () => reject(new Error(`No se pudo cargar ${entry.url}`));
            document.head.appendChild(s);
        });
    }
    _vendorPromises[name] = p;
    return p;
}

// F2e: estado vacío uniforme con animación Lottie opcional. `lottie` es
// la ruta de un .json en src/vendor/lottie/ (se carga on-demand; si falta
// o no hay animación, el empty state queda solo con el texto -- nunca
// rompe). Usar en vez de los <p class="*-empty"> sueltos de cada tool.
function emptyState(container, { message = "", lottie = null } = {}) {
    const wrap = el("div", { className: "ui-empty" });
    if (lottie) {
        const host = el("div", { className: "ui-empty-lottie" });
        wrap.appendChild(host);
        loadVendor("lottie")
            .then(() => {
                if (window.lottie) window.lottie.loadAnimation({ container: host, renderer: "svg", loop: true, autoplay: true, path: lottie });
            })
            .catch(() => {});
    }
    if (message) wrap.appendChild(el("div", { textContent: message }));
    container.appendChild(wrap);
    return wrap;
}

let tools      = [];
let activeTool = null;
let isRunning  = false;
// NUEVO (favoritos elegidos por el usuario -- antes "Favoritos" del Hub
// era SOLO lo que tool.json marcaba "persistent": true, sin forma de que
// el usuario sumara otra herramienta): ids (tool.id) guardados vía
// favorites.rs, cargados una vez en init() y mantenidos en memoria acá --
// se re-lee del disco solo si hiciera falta, cada toggle ya actualiza
// este Set directo (favorites_set ya persistió el cambio en Rust).
let favoriteIds = new Set();
// Guard de secuencia para selectTool(): navegar rápido entre herramientas
// puede disparar dos llamadas async en paralelo (cada una con sus propios
// await a invoke()) -- sin esto, la que termina después puede pisar el
// DOM/estado que ya dejó la más reciente. Cada selectTool() toma su propio
// número al entrar y, después de cada await, chequea si sigue siendo la
// navegación más reciente antes de seguir tocando DOM/estado global.
let navSeq = 0;

const toolView       = document.getElementById("tool-view");
const appBar         = document.getElementById("app-bar");
const appBarBack     = document.getElementById("app-bar-back");
const appBarSettings = document.getElementById("app-bar-settings");
const appBarIcon     = document.getElementById("app-bar-icon");
const appBarTitle    = document.getElementById("app-bar-title");
const appBarDesc     = document.getElementById("app-bar-desc");
const toolInputArea  = document.getElementById("tool-input-area");
const toolOutput     = document.getElementById("tool-output");
const styleOverride  = document.getElementById("tool-style-override");

// ── Hub (pantalla base) — pedido del usuario: reemplaza la lista plana
// por un Dashboard en Bento grid con 4 pilares de navegación (Conectividad,
// Productividad, Suite Creativa, Favoritos/Hub) más un buscador universal.
// Ver la propuesta de diseño aprobada para el detalle de la arquitectura.
const hubView          = document.getElementById("hub-view");
const hubSearchIcon    = document.getElementById("hub-search-icon");
const hubSearchInput   = document.getElementById("hub-search");
const hubBento         = document.getElementById("hub-bento");
const hubSearchResults = document.getElementById("hub-search-results");
const categoryView     = document.getElementById("category-view");
const categoryTitleEl  = document.getElementById("category-title");
const categoryListEl   = document.getElementById("category-list");
const pillarTabbar     = document.getElementById("pillar-tabbar");
const pillarTabs       = Array.from(document.querySelectorAll(".pillar-tab"));

// NUEVO (pedido del usuario -- auditoría encontró que cada tab de pilar
// usaba, por pura coincidencia, el mismo glifo que la PRIMERA herramienta
// de esa categoría en TOOL_PILLAR -- ver icons.js: "sync" es el ícono de
// SyncManager, "clock" el de Reloj, "palette" el de Paleta de Colores. Si
// el orden de TOOL_PILLAR cambiara o se agregara una herramienta nueva
// antes en la lista, el ícono del pilar hubiera quedado "desincronizado"
// de su origen sin que nadie lo note. Ahora cada pilar tiene su propio
// glifo, sin relación con ninguna herramienta en particular.
const PILLAR_INFO = {
    hub:     { label: "Favoritos",     glyph: "home" },
    connect: { label: "Conectividad",  glyph: "pillarConnect" },
    product: { label: "Productividad", glyph: "pillarProduct" },
    create:  { label: "Suite Creativa", glyph: "sparkle" },
};

// ════════════════════════════════════════════════════════
//  BOTÓN FÍSICO/GESTO DE "ATRÁS" DE ANDROID — Tauri ya trae un manejador
//  nativo (app.tauri.AppPlugin, ver mobile/android del crate "tauri"):
//  si el WebView tiene historial (WebView.canGoBack()) hace
//  WebView.goBack(); si no, deja que la Activity haga lo de siempre
//  (minimizar/cerrar). Antes de este cambio la app nunca tocaba
//  history.pushState, así que canGoBack() siempre daba false y "atrás"
//  cerraba la app de una, sin importar en qué pantalla estuviera el
//  usuario -- el bug reportado.
//
//  La pila vive en back.js (la comparten el shell, las herramientas y
//  ui-kit.js para hojas y diálogos).
// ════════════════════════════════════════════════════════
setOwnerGetter(() => activeTool?.id ?? null);
let categoryRelease = null;
let searchRelease = null;

// ════════════════════════════════════════════════════════
//  HERRAMIENTAS PERSISTENTES — igual que en escritorio: una herramienta
//  con "persistent": true en su tool.json recibe un contenedor propio que
//  nunca se destruye al salir de ella, solo se oculta (para que una
//  sincronización o descarga en curso siga viva de fondo aunque el
//  usuario vuelva a la lista).
// ════════════════════════════════════════════════════════
const persistentTools = {}; // id -> { el, initialized }

function getOrCreatePersistentContainer(tool) {
    let entry = persistentTools[tool.id];
    if (!entry) {
        const elDiv = document.createElement("div");
        elDiv.style.cssText = "flex:1;display:none;flex-direction:column;overflow:hidden;min-height:0;";
        toolView.appendChild(elDiv);
        entry = { el: elDiv, initialized: false };
        persistentTools[tool.id] = entry;
    }
    return entry;
}

function hideAllPersistentContainersExcept(keepId) {
    Object.entries(persistentTools).forEach(([id, entry]) => {
        if (id !== keepId) entry.el.style.display = "none";
    });
}

// ════════════════════════════════════════════════════════
//  SISTEMA DE RENDERERS — mismo contrato que escritorio.
// ════════════════════════════════════════════════════════
const RENDERERS = {};
const registerRenderer = (type, r) => RENDERERS[type] = r;
const getRenderer      = (type)    => RENDERERS[type] || RENDERERS["text"];

// NUEVO (pedido del usuario -- deslizar para cambiar de pestaña interna,
// "como el Reloj" -- en realidad ni Reloj lo tenía todavía, se agrega acá
// como helper genérico para no duplicar la lógica de gesto en cada
// herramienta con pestañas propias, ver Reloj/ui.js y LectorDocs/ui.js).
// Gesto simple de pointerdown/pointerup con umbral de distancia/tiempo --
// mismo espíritu que attachLongPress/attachCropHandles de otras
// herramientas (sin librería, consistente con el resto del proyecto).
// Ignora punteros de mouse a propósito (pensado para touch; con mouse no
// hay "deslizar", sería un click-and-drag que no debería disparar esto).
// NUEVO (pedido del usuario -- accesos rápidos del Hub para herramientas
// SIN estado persistente, ej. "+ Gasto" en Gastos o "Abrir cámara" en
// Paleta de Colores): a diferencia de las acciones de una tarjeta ancha
// (ver buildWideCard/getWidgetSummary, que sí tienen una instancia viva de
// la tool corriendo de fondo), estas herramientas recién existen cuando se
// entra a ellas -- no hay ningún closure vivo al que engancharle un
// onTap(). En vez de eso, el botón deja "la intención" acá (un string
// simple) y llama a selectTool() normal; el propio render() de la tool
// revisa una vez, al arrancar, si hay algo pendiente para ella (mismo
// espíritu que checkPendingCameraCapture/checkPendingFolderPick: un valor
// que se consume una sola vez, no un evento).
//
// NUEVO (auditoría): el slot ahora lleva KEY de la tool destinataria --
// antes era un string suelto y, si dos navegaciones se cruzaban, la tool
// equivocada podía consumir y descartar la intención en silencio. Si el
// que consume no es la destinataria, la intención queda esperando.
let pendingToolIntent = null; // { key: toolInput, intent: string }
function consumePendingToolIntent(key) {
    if (!pendingToolIntent) return null;
    if (key && pendingToolIntent.key && pendingToolIntent.key !== key) return null;
    const v = pendingToolIntent.intent;
    pendingToolIntent = null;
    return v;
}

function enableTabSwipe(containerEl, { getIndex, setIndex, count }) {
    const MIN_DIST = 60, MAX_TIME = 600, MAX_VERTICAL = 60;
    let downX = 0, downY = 0, downT = 0, active = false;
    containerEl.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse") return;
        downX = e.clientX; downY = e.clientY; downT = Date.now(); active = true;
    });
    containerEl.addEventListener("pointerup", (e) => {
        if (!active) return;
        active = false;
        if (Date.now() - downT > MAX_TIME) return;
        const dx = e.clientX - downX, dy = e.clientY - downY;
        if (Math.abs(dy) > MAX_VERTICAL || Math.abs(dx) < MIN_DIST) return; // fue scroll vertical, no swipe
        const idx = getIndex();
        if (dx < 0 && idx < count - 1) setIndex(idx + 1);
        else if (dx > 0 && idx > 0) setIndex(idx - 1);
    });
    containerEl.addEventListener("pointercancel", () => { active = false; });
}

window._toolCtx = {
    invoke, el, lbl, runTool,
    appendLine, appendSeparator, resetBtn, classifyLine,
    defaultOut, defaultDone, registerRenderer,
    // pushBack: para que una herramienta con sub-vistas propias (ej. un
    // lector con lista de archivos + vista de lectura) se sume al mismo
    // mecanismo de "atrás" físico -- ver la pila de arriba. Su botón "←
    // Lista" propio debe llamar a history.back() en vez de cerrar la
    // sub-vista directo, igual que hace acá el botón de la app-bar.
    pushBack,
    // Igual que pushBack pero declarativo; con la herramienta oculta (un
    // refresco de fondo) no apila nada.
    syncBack: (root, key, open, onBack) => syncBack(key, open && root.getClientRects().length > 0, onBack),
    enableTabSwipe,
    consumePendingToolIntent,
    // F4: share unificado -- registrar el handler de la tool y consumir
    // los items que el shell le pasó (ver pickShareHandler arriba).
    registerShareHandler,
    consumePendingShareItems,
    // F2 (motion premium): GSAP core+plugins y AutoAnimate quedan
    // disponibles para cualquier ui.js; loadVendor() carga on-demand el
    // resto (three, Lottie, Chart.js, Embla, PhotoSwipe, confetti,
    // perfect-freehand, MorphSVG) devolviendo una promesa con el módulo
    // importado (o undefined para los UMD, que exponen su propio global).
    loadVendor,
    get gsap() { return window.gsap; },
    get autoAnimate() { return window.autoAnimate; },
    // Sistema de UI (F2): usar SIEMPRE estas en vez de alert()/confirm()
    // nativos (que en el WebView dependen del WebChromeClient de wry y
    // pueden no mostrar nada -- ver ui-kit.js).
    haptic, toast, showSheet, confirmDialog, alertDialog, emptyState,
    // pickFolder: abre el selector de carpeta nativo de Android y
    // devuelve la ruta elegida (o null si el usuario canceló, o si la
    // carpeta elegida no se pudo resolver a una ruta cruda -- ver
    // MainActivity.kt). Pedido explícito del usuario: elegir carpetas
    // desde un picker nativo en vez de escribir la ruta a mano.
    pickFolder,
    checkPendingFolderPick,
    setChromeHidden,
    captureFullCamera,
    checkPendingCameraCapture,
    get activeTool()    { return activeTool; },
    get toolOutput()    { return toolOutput; },
    get toolInputArea() { return toolInputArea; },
};

// NUEVO -- bug real confirmado en vivo: abrir el picker nativo de
// carpetas (una Activity/proceso aparte, DocumentsUI) puede hacer que
// Android mate el proceso de esta app en segundo plano mientras el
// picker está al frente (memoria) -- el polling de acá abajo se corta
// junto con el resto del JS cuando eso pasa, aunque el resultado SÍ le
// llegó al lado Kotlin. Por eso "key" identifica para qué configuración
// era el pedido: quien use pickFolder() no debería asumir que esta
// promesa siempre resuelve -- ver checkPendingFolderPick(), que revisa
// (sin haber pedido nada) si quedó un resultado pendiente de una sesión
// anterior, para las pantallas que muestren configuraciones de carpeta.
async function pickFolder(key) {
    try { await invoke("pick_folder_start", { key }); } catch (e) { return null; }
    // Polling simple: el usuario puede tardar bastante navegando el
    // picker del sistema, así que se espera hasta 3 minutos antes de
    // rendirse (no debería pasar en un uso normal).
    for (let i = 0; i < 900; i++) {
        await new Promise(r => setTimeout(r, 200));
        const res = await checkPendingFolderPick();
        if (res) return res.path || null;
    }
    return null;
}

// Consulta si quedó un resultado de selector de carpeta pendiente --
// tanto para el polling normal de pickFolder() como para revisarlo de
// entrada al abrir una pantalla con configuraciones de carpeta (cubre el
// caso del proceso reiniciado a mitad del picker, ver nota arriba).
// Devuelve null si no hay nada listo todavía.
async function checkPendingFolderPick() {
    try {
        const res = await invoke("pick_folder_poll");
        return res && res.ready ? res : null;
    } catch (e) {
        return null;
    }
}

// captureFullCamera: mismo mecanismo que pickFolder pero para abrir una
// pantalla de captura de foto (Creador de Texturas) en vez de la mini-UI
// reducida de <input capture=environment>. Devuelve la ruta del archivo
// capturado, o null si el usuario canceló / si el resultado nunca llegó.
//
// NUEVO -- del lado de Kotlin (camera_capture_start → MainActivity.
// launchMacroCamera) esto ahora abre MacroCameraActivity (cámara propia
// con CameraX + enfoque manual/modo macro) en vez de delegar a la app de
// cámara del sistema por intent -- ver el comentario grande en
// camera.rs para el porqué (bug real: en MIUI esa cámara se abría
// simplificada, sin selector de modos). Acá del lado JS no cambia nada,
// el contrato (key → poll → path) es el mismo.
//
// NUEVO (más viejo) -- bug real confirmado en vivo (mismo mecanismo que
// ya rompía el selector de carpeta, ver la nota grande más arriba): una
// Activity de cámara al frente es pesada en memoria, así que Android
// puede matar el proceso de esta app mientras está abierta -- confirmado
// viendo `pidof` dar vacío justo después de sacar una foto. El polling de
// acá abajo se corta junto con el resto del JS cuando eso pasa, aunque la
// foto SÍ se guardó y CameraCapture.kt SÍ tiene el resultado esperando --
// checkPendingCameraCapture(), como checkPendingFolderPick(), permite
// recuperarlo al volver a entrar a la herramienta en vez de perderlo.
async function captureFullCamera(key) {
    try { await invoke("camera_capture_start", { key }); } catch (e) { return null; }
    for (let i = 0; i < 300; i++) { // hasta 1 minuto
        await new Promise(r => setTimeout(r, 200));
        try {
            const res = await invoke("camera_capture_poll");
            if (res && res.ready) return res.path || null;
        } catch (e) { return null; }
    }
    return null;
}

// Consulta si quedó una foto pendiente de una captura de cámara que se
// cortó a mitad (ver la nota grande en captureFullCamera) -- mismo
// espíritu que checkPendingFolderPick(): quien la llame debe hacerlo no
// solo durante el polling normal, sino también al volver a entrar a la
// pantalla que la pidió, por si el proceso se reinició de por medio.
async function checkPendingCameraCapture() {
    try {
        const res = await invoke("camera_capture_poll");
        return res && res.ready ? res : null;
    } catch (e) {
        return null;
    }
}

// ── text (fallback genérico) ────────────────────────────
registerRenderer("text", {
    render(tool, area) {
        const row = el("div", { className: "input-row" });
        const inp = el("input", { type: "text", placeholder: "Escribe algo...", id: "main-input" });
        const btn = el("button", { textContent: "Ejecutar", id: "run-btn", className: "primary" });
        btn.onclick = () => { const v = inp.value.trim(); if (v) runTool(tool, [v]); };
        inp.onkeydown = e => { if (e.key === "Enter") btn.click(); };
        row.append(inp, btn);
        area.append(lbl("Entrada"), row);
    },
    onOutput: defaultOut, onDone: defaultDone("Ejecutar")
});

// ════════════════════════════════════════════════════════
//  CARGA DINÁMICA DE ui.js — idéntico al mecanismo de escritorio.
//
//  IMPORTANTE (bug real, v0.1.30): el `new Function(...)` de acá abajo
//  ejecuta el código de cada tool.json/ui.js embebido, traído como texto
//  plano vía get_tool_ui() -- eso es exactamente lo que CSP's script-src
//  bloquea sin 'unsafe-eval'. Cuando se endureció la CSP en la auditoría
//  de seguridad, se sacó 'unsafe-eval' sin darse cuenta de esta
//  dependencia -- el resultado fue que TODAS las herramientas caían en
//  silencio al renderer genérico "Entrada" (loadToolUi() atrapa el
//  error y solo lo loguea a consola, nunca se ve en pantalla). Si algún
//  día se saca 'unsafe-eval' de tauri.conf.json de nuevo, este mecanismo
//  entero deja de funcionar -- la alternativa (servir cada ui.js como
//  <script src> real en vez de string+Function) es un cambio de
//  arquitectura más grande, no algo para hacer sin querer en un ajuste
//  de CSP.
// ════════════════════════════════════════════════════════
const _loadedUiScripts = new Set();

async function loadToolUi(tool) {
    if (!tool.has_ui) return;
    if (_loadedUiScripts.has(tool.id)) return;
    let code;
    try { code = await invoke("get_tool_ui", { toolId: tool.id }); }
    catch (e) { console.error(`Error invocando get_tool_ui para ${tool.id}:`, e); return; }
    if (!code || !code.trim()) return;
    try {
        const fn = new Function(
            "ctx", "registerRenderer", "getRenderer", "invoke", "el", "lbl",
            "runTool", "appendLine", "appendSeparator", "resetBtn",
            "classifyLine", "defaultOut", "defaultDone",
            "toolOutput", "toolInputArea", "escapeHtml",
            // NUEVO (F2): shadow de `alert` -- TODOS los alert() nativos
            // de los ui.js existentes (25+ call-sites, todos "mostrar
            // error y return") pasan a ser toasts del sistema sin tocar
            // cada tool. alert() nativo en el WebView de Android depende
            // del WebChromeClient de wry (puede no mostrar nada).
            // `confirm` NO se shadowea: es sinkrónico y los call-sites
            // dependen de su resultado -- esos se migraron a await
            // ctx.confirmDialog() a mano (ver grep confirmDialog en tools).
            "alert",
            code
        );
        const alertShim = (msg) => { try { toast(String(msg ?? ""), { type: "error", duration: 3400 }); } catch (e) {} };
        fn(window._toolCtx, registerRenderer, getRenderer, invoke, el, lbl,
           runTool, appendLine, appendSeparator, resetBtn,
           classifyLine, defaultOut, defaultDone,
           toolOutput, toolInputArea, escapeHtml,
           alertShim);
        _loadedUiScripts.add(tool.id);
    } catch (e) { console.error(`Error ejecutando ui.js de ${tool.id}:`, e); }
}

// ════════════════════════════════════════════════════════
//  CORE
// ════════════════════════════════════════════════════════
async function init() {
    try {
        const themesCSS = await invoke("get_themes_css");
        if (themesCSS) {
            const styleEl = document.getElementById("themes-style");
            if (styleEl) styleEl.textContent = themesCSS;
        }
    } catch (e) { console.warn("No se pudo cargar themes.css:", e); }

    tools = await invoke("list_tools");
    try {
        favoriteIds = new Set(await invoke("favorites_list"));
    } catch (e) { console.warn("No se pudo cargar favoritos:", e); }
    await Promise.all(tools.filter(t => t.has_ui).map(loadToolUi));
    await listen("tool-output", onToolOutput);
    await listen("tool-done", onToolDone);

    // NUEVO (Hub con tarjetas en vivo): las herramientas "persistent"
    // (Sincronización, Reloj) hoy recién montaban su render() la primera
    // vez que el usuario las abría a mano -- el Hub necesita poder leer su
    // estado (getWidgetSummary()) desde el arranque, así que se
    // pre-inicializan en frío, ocultas, apenas arranca la app.
    tools.filter(t => t.persistent && t.has_ui).forEach(tool => {
        const entry = getOrCreatePersistentContainer(tool);
        if (!entry.initialized) {
            entry.initialized = true;
            getRenderer(tool.input).render(tool, entry.el, toolOutput);
        }
    });

    initHub();
    showHub();

    await checkDeepLinks();
}

// ════════════════════════════════════════════════════════
//  DEEP LINKS — mecanismo genérico para "esta app se abrió (o se retomó)
//  por un motivo externo, entrá directo a tal herramienta en vez de
//  mostrar la lista". Cualquier renderer puede sumarse definiendo
//  checkDeepLink(): una función async que revisa si hay algo pendiente
//  para SU herramienta (ej. una URI que llegó por "Abrir con...") y
//  devuelve true si lo consumió y quiere que se navegue a ella.
//
// NUEVO (revisión de código): esto reemplaza una versión anterior
// hardcodeada solo para Lector de PDF (tools.find(t => t.input ===
// "lectorpdf") + un global window._pendingPdfUri armado a mano acá
// mismo) -- cualquier herramienta futura que necesite este mismo patrón
// (ej. otro manejador de archivos por defecto) solo necesita definir su
// propio checkDeepLink() en su ui.js, sin tocar main.js.
//
// Se llama tanto desde init() (app recién abierta, "cold start") como
// desde el listener de visibilitychange más abajo (app YA corriendo en
// segundo plano y retomada vía onNewIntent -- launchMode="singleTask"
// reusa la Activity, lo cual en Android dispara un ciclo hidden->visible
// del WebView pero NO pasa de nuevo por init()). Sin ese segundo
// enganche, "Abrir con..." con la app ya abierta quedaba pendiente hasta
// que el usuario entrara a mano a la herramienta correspondiente.
async function checkDeepLinks() {
    // F4: contenido compartido pendiente -> selector global ANTES que los
    // deep links por-tool (esa cola la consumen los handlers registrados).
    const shareItems = await invoke("share_take_pending_all").catch(() => []);
    if (Array.isArray(shareItems) && shareItems.length && pickShareHandler(shareItems)) return;

    for (const tool of tools) {
        const r = getRenderer(tool.input);
        if (!r?.checkDeepLink) continue;
        try {
            if (await r.checkDeepLink()) { await selectTool(tool); return; }
        } catch (e) { /* no-op -- este renderer no tenía nada pendiente */ }
    }
}

// ── Pantalla de inicio: lista de herramientas ───────────
// NUEVO: Settings ya no aparece como una fila más de la lista -- vive
// como el ícono de tuerca de la app-bar (ver appBarSettings más arriba).
function visibleTools() {
    return tools.filter(t => t.input !== "settings");
}

// ════════════════════════════════════════════════════════
//  HUB — Dashboard en Bento grid + navegación por pilares.
// ════════════════════════════════════════════════════════

// Pantalla "base" activa -- a dónde volver desde una herramienta
// (goBackToBase) y qué tab de la barra inferior queda resaltado. Cambiar
// de tab NO empuja al backStack (es navegación lateral entre pares, no
// "profundidad") -- mismo criterio que un bottom-nav nativo.
let currentBase = { view: "hub", pillar: null };

function normalize(s) {
    return (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function pillarOf(tool) {
    return window.AlejoIcons ? window.AlejoIcons.TOOL_PILLAR[tool.input] : null;
}

// NUEVO: "create2" (Generador de Escenas -- generativo) es un matiz DENTRO
// del pilar Suite Creativa, no una quinta pestaña -- pedir la categoría
// "create" tiene que traer también las tools "create2" (mismo criterio
// que la propuesta de diseño aprobada: conviven en la misma lista, solo
// con un acento de ícono distinto).
function pillarTools(pillarKey) {
    return visibleTools().filter(t => {
        const p = pillarOf(t);
        return p === pillarKey || (pillarKey === "create" && p === "create2");
    });
}

function badgeEl(tool, size) {
    const b = el("div", { className: size === "list" ? "list-row-icon" : "hub-card-icon" });
    b.style.background = window.AlejoIcons ? window.AlejoIcons.iconColor(tool.input) : "#64748b";
    if (window.AlejoIcons) {
        const glyphSize = size === "list" ? 20 : 16;
        b.appendChild(document.createRange().createContextualFragment(window.AlejoIcons.glyph(TOOL_GLYPH_FALLBACK[tool.input] || "dots", glyphSize)));
    }
    return b;
}

// Mismo mapeo símbolo-por-herramienta que ya usa toolBadge() del lado de
// icons.js (TOOL_GLYPH ahí es privado al módulo) -- se repite acá porque
// hub-card-icon/list-row-icon usan su propio layout (círculo de color +
// glifo suelto), no el .tool-badge cuadrado redondeado original.
const TOOL_GLYPH_FALLBACK = {
    syncmanager: "sync", enviar: "arrowUp", descargarmusica: "music", leerdespues: "bookmark", escanerodocs: "doc", reloj: "clock",
    ideasrapidas: "note", gastos: "money", paletacolores: "palette",
    creadortexturas: "bricks", scene: "clapper", lectordocs: "doc", settings: "gear",
};

function buildListRow(tool) {
    const row = el("button", { className: "list-row", type: "button" });
    const badge = badgeEl(tool, "list");
    row.appendChild(badge);
    const text = el("div", { className: "list-row-text" });
    text.append(
        el("div", { className: "list-row-name", textContent: tool.name }),
        el("div", { className: "list-row-desc", textContent: tool.description || "" })
    );
    row.appendChild(text);
    const chev = el("span", { className: "list-row-chevron" });
    if (window.AlejoIcons) chev.appendChild(document.createRange().createContextualFragment(window.AlejoIcons.glyph("chevronRight", 18)));
    row.appendChild(chev);
    row.onclick = () => {
        if (row._suppressClick) { row._suppressClick = false; return; }
        selectTool(tool, badge);
    };
    // NUEVO (pedido del usuario -- "sigo sin ver la forma de añadir una
    // herramienta a favoritos... debería ser dejar hundido sobre la caja"):
    // esta es la fila de LISTA (pestaña por pilar / resultados de
    // búsqueda) -- a diferencia de las tarjetas compactas del Hub, acá no
    // hay lugar para una estrella visible sin recargar el layout, así que
    // el mecanismo de favoritos es el que pidió directamente: mantener
    // presionado abre un menú chico con la opción de poner/sacar.
    if (!tool.persistent) attachLongPress(row, (x, y) => openFavoriteMenu(tool, x, y));
    return row;
}

function renderRowList(container, list, emptyMsg) {
    container.innerHTML = "";
    if (!list.length) {
        container.appendChild(el("p", { className: "list-empty", textContent: emptyMsg }));
        return;
    }
    list.forEach(tool => container.appendChild(buildListRow(tool)));
}

// Tarjeta ancha "en vivo" para una herramienta persistente -- lee
// getWidgetSummary() del renderer si lo implementa (opcional en el
// contrato, ver Reloj/ui.js y SyncManager/ui.js). Si no hay resumen (la
// tool no lo implementa, o hoy no tiene nada que mostrar -- ej. Pomodoro
// parado), cae a una tarjeta compacta normal.
function buildWideCard(tool) {
    const r = getRenderer(tool.input);
    const summary = r?.getWidgetSummary ? r.getWidgetSummary() : null;
    // NUEVO: sin estrella de favorito acá -- una herramienta persistente ya
    // está fija en "Favoritos" por diseño (tool.json), no por elección del
    // usuario vía favorites_set.
    if (!summary) return buildCompactCard(tool, { favoriteToggle: false });

    // NUEVO: <div role="button"> en vez de <button> -- un botón "action"
    // (ver más abajo) puede terminar adentro de esta tarjeta, y un
    // <button> no puede contener otro <button> (HTML inválido; el
    // navegador cierra el externo apenas parsea el interno, rompiendo el
    // árbol). Mismo patrón que ya usa LectorDocs para sus filas con menú.
    const card = el("div", { className: "hub-card hub-card--wide", role: "button", tabIndex: 0 });
    // NUEVO (auditoría): id de tool en el DOM para que refreshHubWidgets
    // pueda re-pintar SOLO esta tarjeta en vez de todo el bento grid.
    card.dataset.toolId = tool.id;
    const main = el("div", { className: "hub-card-main" });
    const badge = badgeEl(tool, "wide");
    main.appendChild(badge);
    const text = el("div", { className: "hub-card-text" });
    text.append(
        el("div", { className: "hub-card-title", textContent: summary.title || tool.name }),
        el("div", { className: "hub-card-sub", textContent: summary.subtitle || "" })
    );
    main.appendChild(text);
    card.appendChild(main);
    if (typeof summary.progress === "number") {
        const ring = el("div", { className: "hub-card-ring" });
        ring.style.setProperty("--ring-pct", String(Math.min(100, Math.max(0, summary.progress * 100))));
        ring.style.setProperty("--ring-color", window.AlejoIcons ? window.AlejoIcons.iconColor(tool.input) : "");
        card.appendChild(ring);
    }
    // NUEVO (pedido del usuario -- widgets accionables: "activar/apagar la
    // sincronización", "activar pomodoro" directo desde el Hub, sin abrir
    // la tool): getWidgetSummary() puede devolver "actions" además de
    // title/subtitle/progress -- cada acción trae su propio onTap (una
    // closure definida DENTRO del propio ui.js de la tool, con acceso a su
    // estado interno) así que acá no hace falta saber nada de cómo
    // funciona cada herramienta, solo pintar el botón y ejecutarlo.
    if (Array.isArray(summary.actions) && summary.actions.length) {
        const actionsRow = el("div", { className: "hub-card-actions" });
        summary.actions.forEach(action => {
            const btn = el("button", { className: "hub-card-action", type: "button", textContent: action.label });
            btn.onclick = (e) => {
                e.stopPropagation(); // no disparar también card.onclick (abrir la tool)
                Promise.resolve(action.onTap()).then(renderHub);
            };
            actionsRow.appendChild(btn);
        });
        card.appendChild(actionsRow);
    }
    card.onclick = () => {
        if (card._suppressClick) { card._suppressClick = false; return; }
        selectTool(tool, badge);
    };
    card.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectTool(tool, badge); } };
    return card;
}

// NUEVO (pedido del usuario -- accesos rápidos para herramientas sin
// estado persistente: "Añadir gasto", "Abrir cámara para paleta de
// colores"). No es genérico vía getWidgetSummary() como las tarjetas
// anchas -- son solo 2 casos concretos, así que un mapa chico acá alcanza
// sin inventar todo un mecanismo async de resúmenes para tools que ni
// siquiera tienen una instancia corriendo (ver consumePendingToolIntent
// más arriba para cómo la tool del otro lado se entera).
const COMPACT_QUICK_ACTIONS = {
    gastos: { label: "+ Gasto", intent: "new" },
    paletacolores: { label: "Cámara", intent: "camera" },
};

// NUEVO (pedido del usuario -- "debería ser dejar hundido sobre la caja de
// la herramienta... que salga la opción de ponerlo/sacarlo"): mantener
// presionado (touch o mouse) ~480ms sin soltar ni arrastrar dispara
// onLongPress(x, y). Se cancela si el puntero se levanta antes de tiempo o
// se mueve más de 10px (evita que un scroll accidental lo dispare). Marca
// node._suppressClick = true para que el propio handler de click del
// elemento (row.onclick / card.onclick) ignore el click fantasma que el
// navegador dispara al soltar tras el long-press.
function attachLongPress(node, onLongPress) {
    const THRESHOLD_MS = 480;
    const MOVE_TOLERANCE = 10;
    let timer = null;
    let startX = 0, startY = 0;
    const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
    node.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        startX = e.clientX;
        startY = e.clientY;
        clear();
        timer = setTimeout(() => {
            timer = null;
            node._suppressClick = true;
            haptic("light"); // feedback físico del long-press (F2)
            onLongPress(e.clientX, e.clientY);
        }, THRESHOLD_MS);
    });
    node.addEventListener("pointerup", clear);
    node.addEventListener("pointerleave", clear);
    node.addEventListener("pointercancel", clear);
    node.addEventListener("pointermove", (e) => {
        if (!timer) return;
        if (Math.abs(e.clientX - startX) > MOVE_TOLERANCE || Math.abs(e.clientY - startY) > MOVE_TOLERANCE) clear();
    });
}

function closeFavoriteMenu() {
    document.getElementById("fav-menu-backdrop")?.remove();
}

// NUEVO: menú chico de una sola opción ("Añadir"/"Quitar de favoritos"),
// posicionado cerca de donde el usuario mantuvo presionado. Un backdrop
// transparente a pantalla completa cierra el menú al tocar afuera.
function openFavoriteMenu(tool, x, y) {
    closeFavoriteMenu();
    haptic("light");
    const isFavorite = favoriteIds.has(tool.id);
    const backdrop = el("div", { id: "fav-menu-backdrop", className: "fav-menu-backdrop" });
    backdrop.onclick = closeFavoriteMenu;
    const menu = el("div", { className: "fav-menu" });
    // Posicionamiento con Floating UI (flip/shift contra los bordes del
    // viewport) cuando está disponible; si no, el clamp manual de antes.
    try {
        const FU = window.FloatingUIDOM;
        if (FU && FU.computePosition) {
            menu.style.left = "0px";
            menu.style.top = "0px";
            const virtual = { getBoundingClientRect: () => new DOMRect(x, y, 1, 1) };
            backdrop.appendChild(menu);
            document.body.appendChild(backdrop);
            FU.computePosition(virtual, menu, {
                placement: "bottom-start",
                middleware: [FU.offset(6), FU.flip(), FU.shift({ padding: 8 })],
            }).then(({ x: fx, y: fy }) => {
                Object.assign(menu.style, { left: `${fx}px`, top: `${fy}px` });
            }).catch(() => {});
            finishFavoriteMenu(menu, tool, isFavorite);
            return;
        }
    } catch (e) { /* cae al clamp manual */ }
    menu.style.left = `${Math.min(x, window.innerWidth - 220)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - 56)}px`;
    backdrop.appendChild(menu);
    document.body.appendChild(backdrop);
    finishFavoriteMenu(menu, tool, isFavorite);
}

function finishFavoriteMenu(menu, tool, isFavorite) {
    const btn = el("button", {
        className: "fav-menu-item",
        type: "button",
        textContent: isFavorite ? "Quitar de favoritos" : "Añadir a favoritos",
    });
    btn.onclick = (e) => {
        e.stopPropagation();
        invoke("favorites_set", { id: tool.id, value: !isFavorite })
            .then(() => {
                if (isFavorite) favoriteIds.delete(tool.id); else favoriteIds.add(tool.id);
                closeFavoriteMenu();
                if (!hubView.classList.contains("hidden")) renderHub();
            })
            .catch(err => console.warn("No se pudo guardar el favorito:", err));
    };
    menu.appendChild(btn);
}

// NUEVO (favoritos): botón chico de estrella en la esquina de una tarjeta
// compacta -- togglea favorites_set y re-renderiza el Hub entero (la
// tarjeta se puede mover de sección). Mismo motivo de stopPropagation()
// que ya usan los botones de acción: no disparar también el onclick de
// la tarjeta entera (abrir la tool).
function buildFavoriteToggle(tool, isFavorite) {
    const btn = el("button", {
        className: "hub-card-fav" + (isFavorite ? " is-favorite" : ""),
        type: "button",
        title: isFavorite ? "Quitar de favoritos" : "Añadir a favoritos",
    });
    if (window.AlejoIcons) btn.appendChild(document.createRange().createContextualFragment(window.AlejoIcons.glyph(isFavorite ? "starFill" : "star", 15)));
    btn.onclick = (e) => {
        e.stopPropagation();
        haptic("light");
        // Pop de la estrella antes del re-render del Hub (que la
        // reconstruye): el haptic da el feedback físico y el pop el visual.
        if (window.gsap && !REDUCED_MOTION) {
            gsap.fromTo(btn, { scale: 1 }, { scale: 1.35, duration: 0.13, yoyo: true, repeat: 1, ease: "power2.out" });
        }
        invoke("favorites_set", { id: tool.id, value: !isFavorite })
            .then(() => {
                if (isFavorite) favoriteIds.delete(tool.id); else favoriteIds.add(tool.id);
                setTimeout(() => renderHub(), 150);
            })
            .catch(err => console.warn("No se pudo guardar el favorito:", err));
    };
    return btn;
}

function buildCompactCard(tool, opts = {}) {
    // NUEVO: mismo motivo que buildWideCard -- si hay un botón de acción
    // adentro, el contenedor no puede ser un <button> (HTML inválido
    // anidar botones). El toggle de favorito es otro botón interno más,
    // así que también fuerza el contenedor a <div role="button">.
    const isFavorite = favoriteIds.has(tool.id);
    const showFavToggle = opts.favoriteToggle !== false;
    const hasAction = !!COMPACT_QUICK_ACTIONS[tool.input] || showFavToggle;
    const card = el(hasAction ? "div" : "button", hasAction ? { className: "hub-card", role: "button", tabIndex: 0 } : { className: "hub-card", type: "button" });
    if (showFavToggle) card.appendChild(buildFavoriteToggle(tool, isFavorite));
    const badge = badgeEl(tool, "compact");
    card.appendChild(badge);
    card.appendChild(el("div", { className: "hub-card-title", textContent: tool.name }));
    const quick = COMPACT_QUICK_ACTIONS[tool.input];
    if (quick) {
        const btn = el("button", { className: "hub-card-action", type: "button", textContent: quick.label });
        btn.onclick = (e) => {
            e.stopPropagation();
            pendingToolIntent = { key: tool.input, intent: quick.intent };
            selectTool(tool);
        };
        card.appendChild(btn);
    }
    card.onclick = () => {
        if (card._suppressClick) { card._suppressClick = false; return; }
        selectTool(tool, badge);
    };
    if (hasAction) card.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectTool(tool, badge); } };
    if (!tool.persistent) attachLongPress(card, (x, y) => openFavoriteMenu(tool, x, y));
    return card;
}

function renderHub() {
    hubBento.innerHTML = "";
    const list = visibleTools();
    if (!list.length) {
        hubBento.appendChild(el("p", { className: "hub-empty", textContent: "Sin herramientas todavía" }));
        return;
    }
    const persistent = list.filter(t => t.persistent);
    // NUEVO (favoritos elegidos por el usuario): "Favoritos" ya no es solo
    // lo "persistent" -- es la unión de eso + lo que el usuario marcó con
    // la estrella. Filtrar "!t.persistent" acá evita duplicar una tool que
    // por algún motivo estuviera en las dos listas.
    const userFavorites = list.filter(t => !t.persistent && favoriteIds.has(t.id));
    const favorites = [...persistent, ...userFavorites];
    const rest = list.filter(t => !t.persistent && !favoriteIds.has(t.id));

    if (favorites.length) {
        hubBento.appendChild(el("div", { className: "hub-section-lbl", textContent: "Favoritos" }));
        const wideGrid = el("div", { className: "hub-bento-grid" });
        favorites.forEach(t => wideGrid.appendChild(t.persistent ? buildWideCard(t) : buildCompactCard(t)));
        hubBento.appendChild(wideGrid);
    }
    if (rest.length) {
        hubBento.appendChild(el("div", { className: "hub-section-lbl", textContent: favorites.length ? "Todas las herramientas" : "Herramientas" }));
        const grid = el("div", { className: "hub-bento-grid" });
        rest.forEach(t => grid.appendChild(buildCompactCard(t)));
        hubBento.appendChild(grid);
    }
}

// NUEVO (auditoría -- antes: renderHub() entero cada 4 segundos): el
// refresco de los widgets "en vivo" ahora es DIRIGIDO -- reemplaza solo el
// contenido de las tarjetas anchas (Sincronización, Reloj), que son las
// únicas cuyo estado cambia por sí solo. Rehacer todo el bento grid cada
// 4s mataba long-presses en curso (el nodo bajo el dedo era reemplazado),
// recreaba TODOS los listeners y podía producir clicks fantasma al soltar.
// Las tarjetas compactas no cambian solas (solo cuando cambia
// favoriteIds, que ya re-renderiza vía sus propios handlers), así que no
// se tocan.
function refreshHubWidgets() {
    if (hubView.classList.contains("hidden") || !hubSearchResults.classList.contains("hidden")) return;
    hubBento.querySelectorAll(".hub-card--wide[data-tool-id]").forEach(cardEl => {
        const tool = tools.find(t => String(t.id) === cardEl.dataset.toolId);
        if (!tool) return;
        const r = getRenderer(tool.input);
        const summary = r?.getWidgetSummary ? r.getWidgetSummary() : null;
        if (!summary) return; // sin resumen nuevo, la tarjeta compacta que lo reemplazó está bien así
        const fresh = buildWideCard(tool);
        if (fresh.classList.contains("hub-card--wide")) cardEl.replaceWith(fresh);
    });
}
setInterval(refreshHubWidgets, 4000);

function renderCategoryList(pillarKey) {
    const info = PILLAR_INFO[pillarKey];
    categoryTitleEl.innerHTML = "";
    const icon = el("div", { className: "ct-icon" });
    icon.style.background = `var(--pillar-${pillarKey})`;
    if (window.AlejoIcons) icon.appendChild(document.createRange().createContextualFragment(window.AlejoIcons.glyph(info.glyph, 18)));
    const list = pillarTools(pillarKey);
    const textWrap = el("div", {});
    textWrap.append(
        el("div", { className: "ct-text-name", textContent: info.label }),
        el("div", { className: "ct-text-count", textContent: `${list.length} herramienta${list.length === 1 ? "" : "s"}` })
    );
    categoryTitleEl.append(icon, textWrap);
    renderRowList(categoryListEl, list, "Sin herramientas en esta categoría.");
}

function renderSearchResults(query) {
    const q = normalize(query);
    // Se busca en el nombre como está escrito y en el del idioma de la app, para
    // que quien escribe "clock" encuentre "Reloj" y viceversa.
    const tr = window.AtelierI18n.t;
    const list = visibleTools().filter(t => [t.name, t.description, tr(t.name), tr(t.description)].some(x => normalize(x).includes(q)));
    renderRowList(hubSearchResults, list, "Sin resultados.");
}

function initHub() {
    hubSearchIcon.appendChild(document.createRange().createContextualFragment(window.AlejoIcons ? window.AlejoIcons.glyph("search", 18) : ""));
    pillarTabs.forEach(tab => {
        const pillar = tab.dataset.pillar;
        const info = PILLAR_INFO[pillar];
        tab.querySelector(".pt-ico").appendChild(document.createRange().createContextualFragment(window.AlejoIcons ? window.AlejoIcons.glyph(info.glyph, 22) : ""));
        tab.onclick = () => (pillar === "hub" ? showHub() : showCategory(pillar));
    });
    hubSearchInput.addEventListener("input", () => {
        const q = hubSearchInput.value.trim();
        if (!q) {
            searchRelease?.();
            searchRelease = null;
            hubBento.classList.remove("hidden");
            hubSearchResults.classList.add("hidden");
            return;
        }
        hubBento.classList.add("hidden");
        hubSearchResults.classList.remove("hidden");
        renderSearchResults(q);
        // "Atrás" limpia la búsqueda antes de salir de la app.
        searchRelease ??= pushBack(() => {
            searchRelease = null;
            hubSearchInput.value = "";
            hubSearchInput.dispatchEvent(new Event("input"));
        }, { global: true });
    });
}

// NUEVO (Lector de Documentos -- lector "a pantalla completa", pedido del
// usuario): oculta/muestra la app-bar propia de la app entera mientras una
// herramienta muestra su propio contenido a pantalla completa con su
// propia barra flotante encima (que aparece/desaparece con un toque, ver
// LectorDocs/ui.js). showHub()/showCategory()/showToolView() la vuelven a mostrar
// siempre como red de seguridad -- así nunca queda escondida "para
// siempre" aunque una herramienta se salga de una vista fullscreen por un
// camino que no haya limpiado su propio estado.
function setChromeHidden(hidden) {
    appBar.classList.toggle("app-bar--hidden", hidden);
}

// ── Navegación: Hub / categoría de pilar / herramienta ──
// NUEVO (F2 -- acento por pilar): cada tool usa `var(--accent)` en sus
// componentes (botones primarios, tabs, chips, sliders). En vez de migrar
// 10 CSS a un `--tool-accent`, se re-mapea `--accent` en el contenedor de
// la tool al color de SU pilar (que ya varía claro/oscuro vía
// prefers-color-scheme en styles.css) -- así Reloj queda verde, Paleta
// naranja, etc. sin tocar un solo style.css. Cierra el circuito que
// empezó con las badges del Hub (mismo color adentro y afuera).
function setToolAccent(input) {
    const pillar = window.AlejoIcons ? window.AlejoIcons.TOOL_PILLAR[input] : null;
    const varName = {
        connect: "--pillar-connect", product: "--pillar-product",
        create: "--pillar-create", create2: "--pillar-create2",
    }[pillar];
    if (varName) {
        toolView.style.setProperty("--accent", `var(${varName})`);
        toolView.style.setProperty("--accent-soft", `color-mix(in srgb, var(${varName}) 18%, transparent)`);
    } else {
        // Settings (sin pilar) y cualquier tool sin color: vuelve al
        // accent global (azul iOS) del shell.
        toolView.style.setProperty("--accent", "");
        toolView.style.setProperty("--accent-soft", "");
    }
}

function updateTabActive() {
    const active = currentBase.view === "hub" ? "hub" : currentBase.pillar;
    pillarTabs.forEach(tab => tab.classList.toggle("is-active", tab.dataset.pillar === active));
    movePillarIndicator();
}

function showBaseChrome() {
    setChromeHidden(false);
    toolView.classList.add("hidden");
    setToolAccent(null); // volver al accent global del shell
    appBarBack.classList.add("hidden");
    appBarSettings.classList.remove("hidden");
    appBar.classList.remove("app-bar--tool");
    appBarIcon.innerHTML = "";
    appBarTitle.textContent = "Atelier";
    appBarDesc.textContent = "";
    styleOverride.textContent = "";
    pillarTabbar.classList.remove("hidden");
}

function showHub() {
    categoryRelease?.();
    categoryRelease = null;
    currentBase = { view: "hub", pillar: null };
    showBaseChrome();
    hubView.classList.remove("hidden");
    categoryView.classList.add("hidden");
    hubSearchInput.value = "";
    searchRelease?.();
    searchRelease = null;
    hubBento.classList.remove("hidden");
    hubSearchResults.classList.add("hidden");
    renderHub();
    updateTabActive();
}

// NUEVO (navegación por pilares, ≤2 toques): tocar un tab de la barra
// inferior filtra a las herramientas de ESE pilar -- es navegación
// lateral (como cambiar de tab), no "profundidad", así que no empuja al
// backStack (ver pushBack más arriba). Solo entrar a una herramienta
// desde acá sí empuja.
function showCategory(pillarKey) {
    currentBase = { view: "category", pillar: pillarKey };
    // Una sola entrada para "estoy en un pilar": atrás vuelve a Favoritos.
    categoryRelease ??= pushBack(() => { categoryRelease = null; showHub(); }, { global: true });
    showBaseChrome();
    hubView.classList.add("hidden");
    categoryView.classList.remove("hidden");
    renderCategoryList(pillarKey);
    updateTabActive();
}

function showToolView() {
    setChromeHidden(false);
    hubView.classList.add("hidden");
    categoryView.classList.add("hidden");
    pillarTabbar.classList.add("hidden");
    toolView.classList.remove("hidden");
    appBarBack.classList.remove("hidden");
    appBarSettings.classList.add("hidden");
    appBar.classList.add("app-bar--tool");
}

async function deactivateCurrentTool() {
    if (!activeTool) return;
    clearSynced();
    if (!activeTool.persistent) {
        const prev = getRenderer(activeTool.input);
        if (prev?.onLeave) prev.onLeave();
        try { await Promise.race([invoke("kill_tool", { toolId: activeTool.id }), new Promise(r => setTimeout(r, 300))]); } catch (e) {}
    } else {
        const entry = persistentTools[activeTool.id];
        if (entry) entry.el.style.display = "none";
    }
}

// Vuelve a la pantalla "base" desde la que se entró a la herramienta --
// el Hub, o la categoría de pilar si se entró desde ahí (currentBase no
// cambia mientras una herramienta está abierta, ver showHub/showCategory).
async function goBackToBase() {
    await deactivateCurrentTool();
    activeTool = null;
    isRunning = false;
    if (currentBase.view === "category" && currentBase.pillar) showCategory(currentBase.pillar);
    else showHub();
}
// NUEVO: la flecha en pantalla ya no llama a la lógica de volver
// directo -- pide history.back(), que dispara popstate igual que el
// botón físico de Android, y es popBack() quien de verdad ejecuta
// goBackToBase() (ver la pila de handlers más arriba). Un solo camino
// para ambos disparadores.
appBarBack.onclick = () => history.back();

appBarSettings.onclick = () => {
    const settingsTool = tools.find(t => t.input === "settings");
    if (settingsTool) selectTool(settingsTool);
};

async function selectTool(tool, heroBadgeEl = null) {
    if (activeTool?.id === tool.id) return;
    const mySeq = ++navSeq;
    const cameFromBase = !activeTool;
    // Rect del origen del "vuelo" ANTES de cambiar de vista (después el
    // Hub queda oculto y no hay rect que medir).
    let heroRect = null;
    if (heroBadgeEl && heroBadgeEl.isConnected) {
        try { heroRect = heroBadgeEl.getBoundingClientRect(); } catch (e) { heroRect = null; }
    }
    await deactivateCurrentTool();
    if (mySeq !== navSeq) return;

    activeTool = tool; isRunning = false;
    showToolView();
    setToolAccent(tool.input);
    // Un nivel más adentro que el Hub/categoría -- si el usuario (o el
    // botón físico) aprieta "atrás" ahora, tiene que volver a la base.
    if (cameFromBase) pushBack(goBackToBase, { global: true });

    appBarIcon.innerHTML = window.AlejoIcons ? window.AlejoIcons.toolBadge(tool.input, 32) : "";
    appBarTitle.textContent = tool.name;
    appBarDesc.textContent = tool.description;
    if (heroRect) flyBadgeToToolbar(heroRect);
    styleOverride.textContent = tool.has_style ? await invoke("get_tool_style", { toolId: tool.id }) : "";
    if (mySeq !== navSeq) return;

    hideAllPersistentContainersExcept(tool.persistent ? tool.id : null);

    if (tool.persistent) {
        toolInputArea.style.display = "none";
        toolOutput.style.display = "none";
        const entry = getOrCreatePersistentContainer(tool);
        entry.el.style.display = "flex";
        if (!entry.initialized) {
            entry.initialized = true;
            getRenderer(tool.input).render(tool, entry.el, toolOutput);
        }
    } else {
        toolInputArea.style.display = "";
        // NUEVO (bug real reportado por el usuario -- "muchas herramientas
        // quedaron con una caja gris abajo que no parece tener un
        // objetivo"): #tool-output es el panel de log estilo consola del
        // patrón viejo de escritorio (subprocesos vía runTool/appendLine,
        // ver más abajo) -- NINGUNA de las herramientas mobile actuales lo
        // usa (todas renderizan su UI propia entera dentro de
        // toolInputArea), así que quedaba SIEMPRE vacío pero igual visible
        // -- con el rediseño le dieron fondo/sombra/bordes redondeados
        // propios, y una caja vacía con esa pinta se ve como un elemento
        // roto en vez de simplemente invisible como antes. Ahora arranca
        // oculto y solo runTool() (el único lugar que le escribe algo, ver
        // más abajo) lo vuelve a mostrar -- si algún día una herramienta
        // vuelve a necesitar el patrón de log de subprocesos, sigue
        // funcionando igual.
        toolOutput.style.display = "none";
        toolOutput.innerHTML = ""; toolInputArea.innerHTML = "";
        toolInputArea.style.cssText = "";
        getRenderer(tool.input).render(tool, toolInputArea, toolOutput);
    }
}

async function runTool(tool, args) {
    if (isRunning) return; isRunning = true;
    toolOutput.style.display = ""; // ver nota en selectTool() -- solo se muestra si de verdad se usa
    toolOutput.innerHTML = ""; appendSeparator(toolOutput);
    const btn = document.getElementById("run-btn");
    if (btn) { btn.disabled = true; btn.textContent = "Ejecutando..."; }
    try { await invoke("run_tool", { toolId: tool.id, args }); }
    catch (e) {
        // NUEVO (auditoría): el catch mostraba el error pero NUNCA
        // re-habilitaba el botón -- quedaba "Ejecutando..." deshabilitado
        // para siempre hasta re-entrar a la herramienta.
        appendLine(toolOutput, e.toString(), "error");
        isRunning = false;
        resetBtn("Ejecutar");
    }
}

function onToolOutput(e) {
    const { tool, line, stream } = e.payload;
    if (activeTool?.id !== tool) return;
    getRenderer(activeTool.input).onOutput(line, stream, toolOutput);
}

function onToolDone(e) {
    const { tool, code } = e.payload;
    const renderer = tools.find(t => t.id === tool);
    const r = renderer ? getRenderer(renderer.input) : null;
    if (!r?.onDone) return;
    // Si el evento es de una tool que ya no es la activa, no hay que tocar
    // el DOM de #tool-output (que pertenece a la tool activa ACTUAL) -- solo
    // avisarle al renderer sin pasarle el nodo de salida.
    if (activeTool?.id !== tool) { r.onDone(code, null); return; }
    // NUEVO (auditoría): un proceso que termina con código 1 o -1
    // devolvía sin resetear isRunning (ni el botón) -- la herramienta
    // quedaba "Ejecutando..." congelada hasta re-entrar.
    isRunning = false;
    r.onDone(code, toolOutput);
}

// ════════════════════════════════════════════════════════
//  SHARE UNIFICADO (F4) — cualquier tool que sepa procesar contenido
//  compartido ("Enviar a la PC", "Leer después", "Descargar música")
//  registra acá su handler al cargar su ui.js. Cuando llega un share
//  (deep link / onNewIntent -> visibilitychange -> checkDeepLinks), el
//  shell toma TODA la cola una sola vez y:
//   - si un solo handler matchea -> lo ejecuta directo (0 toques),
//   - si varios matchean -> sheet "¿Qué hago con esto?".
//  Los items que ven los handlers quedan en pendingShareItems y se
//  consumen con consumePendingShareItems() (una sola vez).
// ════════════════════════════════════════════════════════
const shareHandlers = []; // { id, label, icon, match?(items), onItems(items) }
let pendingShareItems = null;

function registerShareHandler(h) {
    if (!h || !h.id || typeof h.onItems !== "function") return;
    if (!shareHandlers.some(x => x.id === h.id)) shareHandlers.push(h);
}

function consumePendingShareItems() {
    const v = pendingShareItems;
    pendingShareItems = null;
    return v;
}

// Elige y ejecuta el handler para un share entrante. `match` opcional
// filtra por contenido (ej. Descargar Música solo si hay URL de YouTube).
// Devuelve true si algún handler se ocupó del contenido.
function pickShareHandler(items) {
    const matching = shareHandlers.filter(h => {
        try { return !h.match || h.match(items); } catch (e) { return false; }
    });
    if (!matching.length) return false;
    const run = (h) => {
        pendingShareItems = items;
        Promise.resolve(h.onItems(items))
            // Un handler puede pedir que se abra su tool después de
            // procesar (ej. Descargar Música con la URL ya precargada).
            .then(() => {
                if (!h.tool) return;
                const t = tools.find(x => x.input === h.tool);
                if (t) selectTool(t);
            })
            .catch(err => toast(String(err), { type: "error" }));
    };
    if (matching.length === 1) { run(matching[0]); return true; }
    showSheet({
        title: "¿Qué hago con esto?",
        items: matching.map(h => ({
            label: h.label,
            icon: h.icon || "arrowUp",
            onTap: () => run(h),
        })),
    });
    return true;
}

// ── Helpers ────────────────────────────────────────────
// Para el texto que se arma dentro de una plantilla de innerHTML: nombres de
// canciones, dispositivos, carpetas, categorías... nunca se interpolan crudos.
function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// Los atributos ARIA se escriben con setAttribute (no con la propiedad
// reflejada) para no depender de la versión del WebView.
const ARIA_PROPS = { ariaLabel: "aria-label", ariaPressed: "aria-pressed", ariaExpanded: "aria-expanded", role: "role" };
function el(tag, props = {}) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (ARIA_PROPS[k]) e.setAttribute(ARIA_PROPS[k], String(v)); else e[k] = v;
    }
    return e;
}
// lbl(text, id): id opcional del input al que corresponde esta etiqueta --
// cuando se pasa, genera un <label for="id"> con asociación programática
// real (screen readers, tocar la etiqueta enfoca el input) en vez de un
// <div> suelto. Los call-sites que no pasan id siguen funcionando igual
// (label sin "for", mismo aspecto visual que antes).
function lbl(text, id) { return el("label", { className: "input-label", textContent: text, htmlFor: id || "" }); }
function classifyLine(l) { if (/✓|completad|listo|✅/i.test(l)) return "success"; if (/✗|error|fallo|❌/i.test(l)) return "error"; if (/warning|advertencia|⚠/i.test(l)) return "warning"; if (/^[\s═─=\-]{5,}/.test(l)) return "dim"; return ""; }
function appendLine(out, text, cls = "") { const s = el("span", { className: "out-line" + (cls ? ` ${cls}` : ""), textContent: text }); out.appendChild(s); out.scrollTop = out.scrollHeight; }
function appendSeparator(out) { out.appendChild(el("hr", { className: "out-separator" })); }
function resetBtn(label) { isRunning = false; const b = document.getElementById("run-btn"); if (b) { b.disabled = false; b.textContent = label; } }
function defaultOut(line, stream, out) { appendLine(out, line, stream === "stderr" ? "error" : classifyLine(line)); }
function defaultDone(label) { return (code, out) => { if (!out) return; appendSeparator(out); appendLine(out, code === 0 ? "Completado" : `Código ${code}`, code === 0 ? "success" : "error"); resetBtn(label); }; }

// NUEVO (F2 -- motion premium): helpers compartidos de animación.
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// "Hero flight" de la badge al abrir una herramienta: la badge del Hub
// "vuela" hasta la app-bar. Técnica de shared-element con GSAP: se pide
// el rect del origen ANTES de cambiar de vista, y se anima el badge del
// destino desde esa posición con un transform delta (predecible y sin
// tocar el layout). Envuelto en try/catch: la navegación JAMÁS depende
// de que la animación corra.
function flyBadgeToToolbar(srcRect) {
    try {
        if (!srcRect || REDUCED_MOTION || !window.gsap) return;
        const dest = appBarIcon.querySelector(".tool-badge");
        if (!dest) return;
        const r = dest.getBoundingClientRect();
        if (!r.width) return;
        gsap.fromTo(
            dest,
            {
                x: srcRect.left - r.left,
                y: srcRect.top - r.top,
                scale: srcRect.width / r.width,
                opacity: 0,
                transformOrigin: "top left",
            },
            { x: 0, y: 0, scale: 1, opacity: 1, duration: 0.5, ease: "power3.out", clearProps: "transform,opacity" }
        );
    } catch (e) { /* sin animación -- la vista ya está montada, no pasa nada */ }
}

// Indicador deslizante de la tab bar de pilares: un solo elemento que se
// mueve con GSAP a la tab activa (antes: solo cambio de color, el
// "movimiento" entre tabs no existía).
let pillarIndicatorReady = false;
function movePillarIndicator() {
    try {
        const active = pillarTabs.find(t => t.classList.contains("is-active"));
        if (!active || !pillarTabbar) return;
        let ind = pillarTabbar.querySelector(".pillar-indicator");
        if (!ind) {
            ind = document.createElement("div");
            ind.className = "pillar-indicator";
            pillarTabbar.appendChild(ind);
        }
        const target = { x: active.offsetLeft, width: active.offsetWidth };
        if (!pillarIndicatorReady || REDUCED_MOTION || !window.gsap) {
            gsap?.set ? gsap.set(ind, target) : Object.assign(ind.style, { transform: `translateX(${target.x}px)`, width: `${target.width}px` });
            pillarIndicatorReady = true;
            return;
        }
        gsap.to(ind, { ...target, duration: 0.35, ease: "power3.out" });
    } catch (e) { /* cosmético */ }
}

document.addEventListener("contextmenu", e => e.preventDefault());

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkDeepLinks();
});

window.addEventListener("DOMContentLoaded", init);
