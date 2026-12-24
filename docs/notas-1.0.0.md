# Atelier 1.0.0

La primera versión estable. Todas tus notas, gastos, enlaces y ajustes se conservan al actualizar desde la 0.1.x.

## Novedades

- **Atelier en inglés.** La app sigue el idioma del teléfono: en español se mantiene tal cual (con voseo) y en cualquier otro idioma aparece en inglés. Si preferís elegirlo vos, está en *Ajustes → Idioma* («Automático», «Español» o «English»). Incluye los textos de la cámara macro, la notificación del Pomodoro y el generador de escenas, que ahora arma frases en inglés correctas.
- **Escáner de documentos más seguro.** Si Android cierra la app mientras escaneabas, al volver recuperás las páginas que ya habías hecho en lugar de perderlas.
- **Accesibilidad.** Los botones con solo un icono, los campos de texto y los interruptores tienen nombre para lectores de pantalla (TalkBack); los avisos se anuncian solos y los cuadros de diálogo se marcan como modales.
- **Búsqueda del inicio** encuentra herramientas tanto por su nombre original como por el traducido.

## Seguridad

- Revisión completa de todo lo que se inserta como HTML: el texto que viene de afuera (títulos de enlaces, notas, estado de sincronización, errores) siempre se muestra como texto, nunca se interpreta como código.
- Hay una prueba automática (`tests/innerhtml.test.mjs`) que falla si alguien agrega una interpolación sin escapar, y corre en cada compilación.

## Para quien quiera traducir

Los textos viven en `src/lang/` y el procedimiento está en `docs/TRADUCCIONES.md`.

---

# Atelier 1.0.0 (English)

The first stable release. All your notes, expenses, links and settings are kept when updating from 0.1.x.

- **Atelier in English.** The app follows the phone's language: Spanish stays as it is, any other language shows English. You can choose it in *Settings → Language* ("Automatic", "Español", "English"). It covers the macro camera, the Pomodoro notification and the scene generator, which now writes proper English sentences.
- **Safer document scanner.** If Android closes the app while you are scanning, the pages you already captured are recovered when you come back.
- **Accessibility.** Icon-only buttons, text fields and switches have names for screen readers (TalkBack); notices are announced automatically and dialogs are marked as modal.
- **Home search** matches tools by both their original and translated names.
- **Security.** Every place that inserts HTML was reviewed: text coming from outside (link titles, notes, sync status, errors) is always shown as text, never run as code. An automated test (`tests/innerhtml.test.mjs`) fails the build if an unescaped interpolation is added.
