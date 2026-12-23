# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

## Users

Público general que instala el APK desde la página pública de releases (`Amariless/atelier-mobile-releases`). Lo abren en el teléfono, a menudo de pasada, con una mano, para resolver una tarea chica: bajar una canción, escanear un papel, anotar un gasto, medir un pomodoro. Muchos la abren por primera vez sin haber leído nada, así que cada herramienta tiene que entenderse sola.

El autor es el primer usuario y la usa a diario; su flujo (Syncthing, PC de escritorio, texturas para 3D) explica varias herramientas.

## Product Purpose

Atelier reúne en una sola app de Android las herramientas pequeñas que de otro modo exigirían una app suelta cada una. Éxito: la persona resuelve su tarea en pocos toques, no pierde lo que escribió o escaneó, y no necesita crear cuenta ni salir de la app.

## Positioning

Cuatro cosas que juntas no ofrece una app de utilidades corriente:
- **Todo local:** sin cuentas, anuncios ni analítica; lo que se guarda se queda en el teléfono.
- **Enlazada con la PC:** Syncthing, "Enviar a la PC" y la app de escritorio hermana (`alejo-tools`) forman un solo flujo.
- **Una sola app para todo:** reemplaza una app por cada tarea chica.
- **Herramientas creativas poco comunes:** texturas con normal map para 3D, generador de escenas, paleta de colores desde una foto.

## Operating Context

- Se usa en el teléfono, en cualquier lugar, con una mano y a veces sin conexión.
- Cada herramienta es una carpeta en `src-tauri/tools/<Id>/` con `tool.json`, `ui.js` y `style.css` opcionales, y el shell las descubre solas.
- Las herramientas se agrupan en tres pilares (Conecta, Productividad, Creativa) más Favoritos; Configuración va siempre al final.
- Se actualiza desde la propia app ("Buscar actualización"), que baja el APK del release público y verifica su sha256.
- El código es abierto (MIT, `Amariless/Atelier-Mobile-source`); los APK se publican en `Amariless/atelier-mobile-releases`.

## Capabilities and Constraints

- Herramientas actuales: Sincronización (cliente de Syncthing-Android), Enviar a la PC, Descargar Música (yt-dlp), Reloj (Pomodoro, reloj mundial, clima), Ideas rápidas, Leer después, Gastos, Escáner de Documentos, Paleta de Colores, Creador de Texturas, Generador de Escenas, Lector de Documentos (PDF y EPUB), Configuración.
- Stack: Tauri 2 (Rust + WebView), Kotlin para los puentes de Android, JavaScript y CSS sin framework. `applicationId` `com.alejo.toolsmobile`; minSdk 24.
- El botón "atrás" de Android hace `WebView.goBack()`, por lo que cada nivel de la interfaz empuja una entrada de historial (módulo `src/back.js`).
- Permisos que la app pide, con su motivo publicado en el README de releases: cámara, almacenamiento, instalar actualizaciones, entre otros.
- Terminología fija: "herramienta", "pilar", "favoritos", "Atelier".
- Sin decidir: notificaciones del Pomodoro, accesos directos de Android, versión en otros idiomas.

## Brand Commitments

- Nombre: **Atelier** en el teléfono; **Atelier Mobile** en la página pública de releases.
- Voz confirmada: español con voseo ("Poné un monto", "¿Ya tenés el link?"). No se cambia.
- Ícono publicado en `docs/icon.png` del repo de releases.

## Evidence on Hand

- README público con la descripción de cada herramienta y las advertencias de permisos (repo de releases).
- No hay testimonios, métricas de uso ni capturas oficiales: no inventar ninguno.

## Product Principles

1. **Privado por diseño.** Nada sale del teléfono sin que la persona lo pida.
2. **Una tarea, pocos toques.** Cada herramienta resuelve una cosa y la deja terminada.
3. **Se entiende sola.** Una persona nueva debe poder usar cualquier herramienta sin guía.
4. **Teléfono y PC, un solo flujo.** Lo que empieza en uno debe poder seguir en el otro.
5. **Es una app de Android, no un sitio.** Respeta atrás, compartir, permisos y notificaciones del sistema.

## Accessibility & Inclusion

No hay un estándar formal declarado. El código ya apunta a contraste AA (4,5:1) y áreas táctiles de al menos 48 px, y respeta `prefers-reduced-motion`; mantenerlo. Interfaz solo en español.
