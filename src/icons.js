// icons.js — set de íconos SVG propios de la app (sin emoji, ver pedido
// del usuario). Cada herramienta tiene un color sólido asignado; el
// ícono en sí es un trazo blanco simple sobre una "badge" redondeada de
// ese color (mismo patrón que iOS Settings/Shortcuts) -- se ve mucho más
// prolijo y consistente que tratar de hacer cada glifo multicolor, y
// sigue leyéndose como "con color" porque el conjunto entero es un
// mosaico de colores distintos, no íconos negros sueltos.
//
// Los paths son dibujados a mano (formas simples/genéricas: nota
// musical, reloj, engranaje, etc.) para no depender de ninguna librería
// de íconos de terceros ni de descargar assets de internet -- los únicos
// íconos "sacados de internet" que pidió el usuario son los del modo de
// lectura (ver LectorDocs/icons.js), esos sí son SVGs curados a mano
// pero con más detalle porque van sueltos (sin badge de color atrás).

// NUEVO (tema por pilares, propuesta de diseño aprobada): antes cada
// herramienta tenía un color suelto sin relación entre sí -- ahora el
// color codifica a qué PILAR de navegación pertenece (Conectividad,
// Productividad, Suite Creativa) para que el usuario aprenda el mapa
// mental una sola vez y valga para las nueve herramientas. TOOL_PILLAR es
// la única fuente de verdad de esa agrupación (no vive en tool.json ni en
// Rust a propósito -- es puramente de presentación/navegación).
const TOOL_PILLAR = {
    syncmanager:      "connect",
    enviar:           "connect", // F4c: enviar a la PC (carpeta Syncthing)
    descargarmusica:  "connect",
    leerdespues:      "product", // F4b: cola de enlaces
    escanerodocs:     "product", // F4a: escáner de documentos
    lectordocs:       "connect",
    reloj:            "product",
    ideasrapidas:     "product",
    gastos:           "product",
    paletacolores:    "create",
    creadortexturas:  "create",
    scene:            "create2", // Generador de Escenas -- generativo, no parte de una foto
    settings:         null,      // no aparece en el Hub ni en los pilares
};

// Un solo hex por pilar alcanza para los badges (relleno sólido + ícono
// blanco encima, ver toolBadge() más abajo) -- el contraste ahí no
// depende del tema claro/oscuro de la app. Mismos valores que la
// propuesta de diseño aprobada.
const PILLAR_BADGE_COLOR = {
    connect:  "#22B8D6",
    product:  "#2AA876",
    create:   "#E2963A",
    create2:  "#8C6FE6",
};

function iconColor(toolInput) {
    const pillar = TOOL_PILLAR[toolInput];
    return PILLAR_BADGE_COLOR[pillar] || "#64748b";
}

// Paths a trazo simple, viewBox 0 0 24 24. Todos en currentColor (no
// blanco fijo) para poder reusarlos sueltos en cualquier lado -- ver
// GeneradorEscenas/ui.js, que reusa palette/clock/clapper fuera de una
// badge (bug real encontrado en vivo: con blanco fijo, esos glifos
// quedaban invisibles sobre fondo claro). Adentro de una badge de color
// sólido siguen viéndose blancos porque .tool-badge fija color:white en
// styles.css -- currentColor hereda eso ahí, y hereda lo que corresponda
// en cualquier otro lado.
const GLYPHS = {
    sync: `<path d="M4 12a8 8 0 0 1 13.66-5.66M20 12a8 8 0 0 1-13.66 5.66" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/><path d="M17.5 3v4h-4M6.5 21v-4h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    music: `<circle cx="7" cy="18" r="3" fill="currentColor"/><circle cx="18" cy="16" r="3" fill="currentColor"/><path d="M10 18V5.5L21 4v11.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    clock: `<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    note: `<path d="M6 3h9l4 4v14H6z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/><path d="M14.5 3v4.5H19" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/><path d="M9 12.5h6M9 16h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    money: `<rect x="3" y="7" width="18" height="12" rx="2.5" stroke="currentColor" stroke-width="2" fill="none"/><circle cx="12" cy="13" r="2.6" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M3 10h3M18 16h3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    palette: `<path d="M12 3.5a8.5 8 0 1 0 0 16c1.1 0 2-.82 2-1.9 0-.5-.2-.96-.53-1.3-.32-.35-.52-.8-.52-1.3 0-1.08.9-1.9 2-1.9H16.5c2.2 0 4-1.7 4-4C20.5 6 16.7 3.5 12 3.5Z" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="7.3" cy="10.5" r="1.15" fill="currentColor"/><circle cx="9.8" cy="7" r="1.15" fill="currentColor"/><circle cx="14.7" cy="7" r="1.15" fill="currentColor"/><circle cx="17" cy="10.7" r="1.15" fill="currentColor"/>`,
    bricks: `<rect x="3" y="4" width="8" height="5" stroke="currentColor" stroke-width="1.7" fill="none"/><rect x="11" y="4" width="10" height="5" stroke="currentColor" stroke-width="1.7" fill="none"/><rect x="3" y="9.5" width="6" height="5" stroke="currentColor" stroke-width="1.7" fill="none"/><rect x="9" y="9.5" width="8" height="5" stroke="currentColor" stroke-width="1.7" fill="none"/><rect x="17" y="9.5" width="4" height="5" stroke="currentColor" stroke-width="1.7" fill="none"/><rect x="3" y="15" width="9" height="5" stroke="currentColor" stroke-width="1.7" fill="none"/><rect x="12" y="15" width="9" height="5" stroke="currentColor" stroke-width="1.7" fill="none"/>`,
    clapper: `<rect x="3.5" y="10.5" width="17" height="9" rx="1.2" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M3.5 10.5 4.2 6.3a1 1 0 0 1 1.15-.82l14.1 2.35a1 1 0 0 1 .83 1.14l-.5 3z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="m7.3 6 2.2 4M12.7 6.9l2.2 4" stroke="currentColor" stroke-width="1.5"/>`,
    doc: `<path d="M6.5 2.5h8l4 4v14.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M14 2.5V7h4.3" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M8.3 12h7.2M8.3 15.2h7.2M8.3 18.4h4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
    // NUEVO (pedido del usuario -- "el ícono de settings sigue pareciendo un
    // sol, poné una tuerca de verdad"): el intento anterior (anillo +
    // rectángulos redondeados) seguía leyéndose como rayos por el radio de
    // esquina y por tocar apenas el borde del anillo. Este es el ícono
    // "settings" real de Material Design (un solo path relleno, con
    // dientes trapezoidales que SÍ se funden con el cuerpo del engranaje,
    // sin huecos ni puntas redondeadas) -- forma inconfundible como tuerca
    // a cualquier tamaño. fill-rule="evenodd" es necesario: el agujero
    // circular del centro es un sub-path en sentido contrario dentro del
    // mismo path, no una forma aparte.
    gear: `<path fill-rule="evenodd" clip-rule="evenodd" fill="currentColor" d="M19.14,12.94c0.04,-0.3 0.06,-0.61 0.06,-0.94c0,-0.32 -0.02,-0.64 -0.07,-0.94l2.03,-1.58c0.18,-0.14 0.23,-0.41 0.12,-0.61l-1.92,-3.32c-0.12,-0.22 -0.37,-0.29 -0.59,-0.22l-2.39,0.96c-0.5,-0.38 -1.03,-0.7 -1.62,-0.94L14.4,2.81c-0.04,-0.24 -0.24,-0.41 -0.48,-0.41h-3.84c-0.24,0 -0.43,0.17 -0.47,0.41L9.25,5.35C8.66,5.59 8.12,5.92 7.63,6.29L5.24,5.33c-0.22,-0.08 -0.47,0 -0.59,0.22L2.74,8.87C2.62,9.08 2.66,9.34 2.86,9.48l2.03,1.58C4.84,11.36 4.8,11.69 4.8,12s0.02,0.64 0.07,0.94l-2.03,1.58c-0.18,0.14 -0.23,0.41 -0.12,0.61l1.92,3.32c0.12,0.22 0.37,0.29 0.59,0.22l2.39,-0.96c0.5,0.38 1.03,0.7 1.62,0.94l0.36,2.54c0.05,0.24 0.24,0.41 0.48,0.41h3.84c0.24,0 0.44,-0.17 0.47,-0.41l0.36,-2.54c0.59,-0.24 1.13,-0.56 1.62,-0.94l2.39,0.96c0.22,0.08 0.47,0 0.59,-0.22l1.92,-3.32c0.12,-0.22 0.07,-0.47 -0.12,-0.61L19.14,12.94zM12,15.6c-1.98,0 -3.6,-1.62 -3.6,-3.6s1.62,-3.6 3.6,-3.6s3.6,1.62 3.6,3.6S13.98,15.6 12,15.6z"/>`,
    chevronLeft: `<path d="M14.5 5 8 12l6.5 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    chevronRight: `<path d="M9.5 5 16 12l-6.5 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    close: `<path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
    dots: `<circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/>`,
    folder: `<path d="M3.5 6.2a1 1 0 0 1 1-1H10l1.8 2.1h7.7a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>`,
    trash: `<path d="M4.5 7h15M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6.5 7l.8 12.2a1 1 0 0 0 1 .8h7.4a1 1 0 0 0 1-.8L17.5 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M10 10.5v6M14 10.5v6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
    alert: `<path d="M12 3.5 2.5 20h19z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M12 9.5v4.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="17" r="1.05" fill="currentColor"/>`,
    copy: `<rect x="8.3" y="8.3" width="12.2" height="12.2" rx="1.8" stroke="currentColor" stroke-width="1.7" fill="none"/><path d="M15.7 8.3V5.5a1.8 1.8 0 0 0-1.8-1.8H5.5a1.8 1.8 0 0 0-1.8 1.8v8.4a1.8 1.8 0 0 0 1.8 1.8h2.8" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none"/>`,
    edit: `<path d="M4 20l.9-4L16 4.9a1.8 1.8 0 0 1 2.5 0l.6.6a1.8 1.8 0 0 1 0 2.5L8 19.1z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M14.3 6.6l3.1 3.1" stroke="currentColor" stroke-width="1.8"/>`,
    info: `<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M12 11v5.3" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="8" r="1.05" fill="currentColor"/>`,
    // Clima (Reloj -- pestaña "Clima"): dibujados a mano como el resto del
    // set, sin depender de ningún ícono bajado de internet -- a diferencia
    // de los íconos de modo de lectura (ver LectorDocs/icons.js), estos no
    // necesitan más detalle que un pictograma simple.
    wxSun: `<circle cx="12" cy="12" r="4.2" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M12 3v2.2M12 18.8V21M21 12h-2.2M5.2 12H3M18.4 5.6l-1.6 1.6M7.2 17.2l-1.6 1.6M18.4 18.4l-1.6-1.6M7.2 6.8 5.6 5.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    wxCloud: `<path d="M7 18.5a4.2 4.2 0 0 1-.6-8.36 5.4 5.4 0 0 1 10.4-1.9A4.35 4.35 0 0 1 17.5 18.5H7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>`,
    wxCloudSun: `<circle cx="8.6" cy="7.4" r="2.7" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M8.6 3.3v1.3M8.6 12.2v.5M13 7.4h-1.3M4.6 7.4h-.9M11.5 4.5l-.9.9M6.5 9.3l-.9.9M11.5 10.3l-.9-.9M6.5 5.5l-.9-.9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M9.5 19.5a4 4 0 0 1-.5-7.97 5.1 5.1 0 0 1 9.83-1.53A4.1 4.1 0 0 1 18.5 19.5h-9Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>`,
    wxFog: `<path d="M6.5 14.5a3.6 3.6 0 0 1-.4-7.18A4.6 4.6 0 0 1 15 5.65 3.7 3.7 0 0 1 16 13" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none"/><path d="M4 16.5h16M4 19.5h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
    wxRain: `<path d="M7 13.5a4.2 4.2 0 0 1-.6-8.36 5.4 5.4 0 0 1 10.4-1.9A4.35 4.35 0 0 1 17.5 13.5H7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M8.5 16.5 7.2 19.8M13 16.5l-1.3 3.3M17.5 16.5l-1.3 3.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
    wxSnow: `<path d="M7 13.5a4.2 4.2 0 0 1-.6-8.36 5.4 5.4 0 0 1 10.4-1.9A4.35 4.35 0 0 1 17.5 13.5H7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M9 17v3.4M9 17l-1.6 1M9 17l1.6 1M9 20.4l-1.6-1M9 20.4l1.6-1M15 17v3.4M15 17l-1.6 1M15 17l1.6 1M15 20.4l-1.6-1M15 20.4l1.6-1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>`,
    wxStorm: `<path d="M7 12.5a4.2 4.2 0 0 1-.6-8.36 5.4 5.4 0 0 1 10.4-1.9A4.35 4.35 0 0 1 17.5 12.5H7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M13 14.5 10 19h3l-1.6 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    eye: `<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none"/><circle cx="12" cy="12" r="2.6" stroke="currentColor" stroke-width="1.7" fill="none"/>`,
    camera: `<rect x="3" y="7" width="18" height="13" rx="2.2" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M8.3 7 9.6 4.6h4.8L15.7 7" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><circle cx="12" cy="13.5" r="3.6" stroke="currentColor" stroke-width="1.8" fill="none"/>`,
    image: `<rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="8.3" cy="9.3" r="1.7" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M4 17.5 9 12l3.5 3.5L15.5 12 20 16.5" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" fill="none"/>`,
    check: `<path d="M4.5 12.5 9.5 17.5 19.5 6.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    // NUEVO: set para Generador de Escenas -- esa herramienta es de antes
    // del pedido de "sin emoji" y quedó con pictogramas de colores sueltos
    // (🎥🕹️🎨🌸🕵️🩸🤖🌿🌀🏛️🔺🌾🎩☢️⚔️🚀🤠 para cada estética +
    // 🖌🕐📷💡📦🌧🎲✦💾 para tags/botones) -- se reemplazan acá por el
    // mismo estilo de trazo simple que el resto del set, sin tocar
    // engine.js (que es copia verbatim del escritorio, ver nota grande en
    // GeneradorEscenas/ui.js).
    dice: `<rect x="4" y="4" width="16" height="16" rx="3" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="16" cy="8" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="8" cy="16" r="1.3" fill="currentColor"/><circle cx="16" cy="16" r="1.3" fill="currentColor"/>`,
    gamepad: `<rect x="2.5" y="8" width="19" height="10" rx="5" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M7 11v4M5 13h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="15.5" cy="12" r="1" fill="currentColor"/><circle cx="18" cy="14.5" r="1" fill="currentColor"/>`,
    flower: `<circle cx="12" cy="12" r="2.2" fill="currentColor"/><circle cx="12" cy="6.5" r="2.6" stroke="currentColor" stroke-width="1.5" fill="none"/><circle cx="17" cy="9.5" r="2.6" stroke="currentColor" stroke-width="1.5" fill="none"/><circle cx="15" cy="16" r="2.6" stroke="currentColor" stroke-width="1.5" fill="none"/><circle cx="9" cy="16" r="2.6" stroke="currentColor" stroke-width="1.5" fill="none"/><circle cx="7" cy="9.5" r="2.6" stroke="currentColor" stroke-width="1.5" fill="none"/>`,
    hat: `<ellipse cx="12" cy="15.5" rx="9" ry="2.2" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M8 15.5V9.5a4 4 0 0 1 8 0v6" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M8.3 10.5h7.4" stroke="currentColor" stroke-width="1.6"/>`,
    drop: `<path d="M12 3.5c3 4 6 7.6 6 11a6 6 0 1 1-12 0c0-3.4 3-7 6-11Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>`,
    robot: `<rect x="5" y="9" width="14" height="11" rx="2.5" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M12 9V5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="4.3" r="1.1" fill="currentColor"/><circle cx="9" cy="14" r="1.2" fill="currentColor"/><circle cx="15" cy="14" r="1.2" fill="currentColor"/><path d="M9 17.5h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M2.5 12.5v3M21.5 12.5v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
    leaf: `<path d="M5 19c0-8 4-14.5 14-14.5C19 14.5 12.5 19 5 19Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><path d="M5 19c3-3 6.5-6.5 9-11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
    swirl: `<path d="M12 12a4 4 0 1 1 4-4c0 3-2.5 5.5-5.5 5.5A6.5 6.5 0 1 1 17 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/>`,
    columns: `<path d="M4 20h16M4 4h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M6.5 4v16M12 4v16M17.5 4v16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    triangle: `<path d="M12 3.5 21 19.5H3Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><circle cx="12" cy="14.5" r="1.6" fill="currentColor"/>`,
    wheat: `<path d="M12 21V8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 8 9 5.5M12 8l3-2.5M12 11l-3-2.2M12 11l3-2.2M12 14l-3-2M12 14l3-2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
    tophat: `<rect x="7.5" y="3.5" width="9" height="9" rx="1" stroke="currentColor" stroke-width="1.8" fill="none"/><ellipse cx="12" cy="17.5" rx="9" ry="2.3" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M7.5 12.5h9" stroke="currentColor" stroke-width="1.6"/>`,
    radiation: `<circle cx="12" cy="12" r="2.2" fill="currentColor"/><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M12 6v3.3M16.7 14.5l-2.9-1.7M7.3 14.5l2.9-1.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
    sword: `<path d="M5 19 18 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M14.5 9.5l3-3M9.5 14.5l3-3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="5" cy="19" r="1.3" fill="currentColor"/>`,
    rocket: `<path d="M12 2.5c3 2.5 4.5 6 4.5 10 0 2-.6 3.7-1.3 5H8.8c-.7-1.3-1.3-3-1.3-5 0-4 1.5-7.5 4.5-10Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/><circle cx="12" cy="10" r="1.8" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M8.8 17.5 6.5 21M15.2 17.5l2.3 3.5M10.3 17.5v3M13.7 17.5v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
    cowboyhat: `<path d="M2.5 15.5c3-1.2 6-1.8 9.5-1.8s6.5.6 9.5 1.8c-1 1.5-3 1.7-4.3 1.2-1.7 1-3.4 1.4-5.2 1.4s-3.5-.4-5.2-1.4c-1.3.5-3.3.3-4.3-1.2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none"/><path d="M8 13.7c0-3.3 1.6-6.2 4-6.2s4 2.9 4 6.2" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none"/>`,
    bulb: `<path d="M9 17.5h6M9.5 20h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M12 3.5a6 6 0 0 0-3.3 11c.6.4 1 1.1 1 1.9v.6h4.6v-.6c0-.8.4-1.5 1-1.9a6 6 0 0 0-3.3-11Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>`,
    box: `<path d="M3.5 8.5 12 4l8.5 4.5L12 13z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none"/><path d="M3.5 8.5V16l8.5 4.5V13M20.5 8.5V16L12 20.5" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none"/>`,
    bookmark: `<path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4-6.5 4v-16a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>`,
    sparkle: `<path d="M12 2.5c.6 4 3 6.9 7.5 7.5-4.5.6-6.9 3.5-7.5 7.5-.6-4-3-6.9-7.5-7.5C9 9.4 11.4 6.5 12 2.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none"/>`,
    arrowUp: `<path d="M12 19V6M6 11l6-6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    arrowDown: `<path d="M12 5v13M6 13l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    // NUEVO (Hub/navegación por pilares): lupa del buscador universal y
    // casa de la pestaña "Favoritos" -- mismo estilo de trazo que el
    // resto del set.
    search: `<circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" stroke-width="1.9" fill="none"/><path d="M15.3 15.3 20 20" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>`,
    home: `<path d="M4 11.2 12 4l8 7.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M6.3 10v9.3h5v-5.3h1.4v5.3h5V10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    // NUEVO (gestor de descargas de Descargar Música): ícono de estado
    // play/pausa para la fila de un mp3 ya bajado.
    play: `<path d="M7 4.5v15l13-7.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="currentColor"/>`,
    pause: `<rect x="6.5" y="4.5" width="4" height="15" rx="1" fill="currentColor"/><rect x="13.5" y="4.5" width="4" height="15" rx="1" fill="currentColor"/>`,
    // NUEVO (pedido del usuario -- cada pestaña de pilar necesita un ícono
    // PROPIO, no el mismo que la primera herramienta de esa categoría --
    // ver PILLAR_INFO en main.js, antes usaba "sync"/"clock"/"palette" por
    // coincidencia porque son los mismos glifos que syncmanager/reloj/
    // paletacolores). "sparkle" ya existía en el set (sin ningún
    // TOOL_GLYPH que lo use) y se reusa tal cual para Suite Creativa.
    pillarConnect: `<circle cx="7" cy="7.5" r="3.3" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="17" cy="16.5" r="3.3" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M9.4 9.9l5.2 5.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    pillarProduct: `<path d="M13.2 2.5 5 14h5.6l-1.3 7.5L18 10h-5.6z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none"/>`,
    // NUEVO (favoritos elegidos por el usuario, botón chico en cada
    // tarjeta compacta del Hub): estrella vacía/llena según el estado --
    // dos glifos separados en vez de un solo path con fill dinámico
    // porque currentColor+fill:none no se puede "invertir" con CSS solo.
    star: `<path d="M12 3.5l2.6 5.6 6 .8-4.4 4.2 1.1 6-5.3-3-5.3 3 1.1-6-4.4-4.2 6-.8Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none"/>`,
    starFill: `<path d="M12 3.5l2.6 5.6 6 .8-4.4 4.2 1.1 6-5.3-3-5.3 3 1.1-6-4.4-4.2 6-.8Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="currentColor"/>`,
};

/** SVG completo (sin badge) de un glifo -- currentColor, para usar suelto
 * (botones de barra, menús, etc.) en vez de dentro de una badge. */
function glyph(name, size = 22) {
    const inner = GLYPHS[name] || GLYPHS.dots;
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
}

const TOOL_GLYPH = {
    syncmanager: "sync",
    enviar: "arrowUp",
    descargarmusica: "music",
    leerdespues: "bookmark",
    escanerodocs: "doc",
    reloj: "clock",
    ideasrapidas: "note",
    gastos: "money",
    paletacolores: "palette",
    creadortexturas: "bricks",
    scene: "clapper",
    lectordocs: "doc",
    settings: "gear",
};

/** Ícono "badge" de una herramienta: cuadrado redondeado de color sólido
 * (asignado por herramienta) con el glifo blanco centrado adentro. */
function toolBadge(toolInput, size = 40) {
    const color = iconColor(toolInput);
    const g = TOOL_GLYPH[toolInput] || "dots";
    const iconSize = Math.round(size * 0.56);
    return `<span class="tool-badge" style="width:${size}px;height:${size}px;background:${color}">${glyph(g, iconSize)}</span>`;
}

window.AlejoIcons = { glyph, toolBadge, iconColor, GLYPHS, TOOL_PILLAR, PILLAR_BADGE_COLOR };
