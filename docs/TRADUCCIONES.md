# Idiomas de Atelier

Idiomas incluidos: español (con voseo) e inglés. La app sigue el idioma del sistema; si no lo tiene, usa inglés. En Ajustes > Idioma se puede fijar uno a mano («Automático (idioma)», Español, English).

El código se escribe en español. Ese texto es la clave de cada traducción, así que no hay que inventar identificadores ni envolver cada cadena.

## Cómo funciona

- `src/i18n.js` elige el idioma, carga `src/lang/<código>.json` y traduce el DOM a medida que cambia: textos, `title`, `placeholder`, `aria-label`, `alt` y los mensajes de `alert`/`confirm`/`prompt`. Corre antes del primer pintado.
- Lo que no pasa por el DOM se pide a mano con `window.AtelierI18n.t("texto")` (por ejemplo, el aviso del Pomodoro que Android muestra con la app cerrada).
- Los errores de Rust llegan en español a la interfaz y se traducen igual que cualquier otro texto: están en `en.json`. Un mensaje que acaba en `:` seguido de un detalle (`"Error: …"`) se traduce por partes.
- `translate="no"` en un elemento deja su contenido como está (contenido del usuario, nombres de idiomas).
- Los huecos `{s1}`, `{s2}`… representan lo que cambia: `"{s1} páginas": "{s1} pages"`. En la traducción se pueden reordenar. Solo se puede omitir un hueco pegado a una palabra (`archivo{s2}`), que es la «s» del plural en español.
- Las fechas y horas del Reloj usan `AtelierI18n.locale` (`es-AR`, `en-US`). El resto usa el formato del sistema.
- Las partes nativas de Android (Kotlin) usan recursos: `res/values/strings.xml` (español) y `res/values-en/strings.xml` (inglés). Eso incluye el nombre en la hoja de «Compartir» y los textos de la cámara macro.
- Los errores que lanza Kotlin (`PdfBridge.kt`, `YtDlpBridge.kt`) también están en `en.json`, aunque el comprobador no los vea: si añadís uno, agregalo a mano.

## Añadir un idioma

1. Copiá `src/lang/en.json` a `src/lang/<código>.json`.
2. Cambiá `_meta.name` y `_meta.locale` (por ejemplo `"Français"` y `"fr-FR"`).
3. Traducí los **valores** de `strings`. Las claves se quedan en español. `ignore` son textos que no se traducen.
4. Sumá el código y el nombre a `src/lang/languages.json`.
5. Agregá `res/values-<código>/strings.xml` con los mismos nombres que `values-en`.
6. Comprobá que no falte nada ni cambien las variables:

```bash
python3 scripts/i18n-extract.py
```

## Al cambiar la interfaz

El mismo comando lista, por idioma, los textos que faltan y las traducciones que pierden o inventan una variable. Sale con error si hay algo (también en la comprobación de cada PR). Agregá lo que falte a `strings` de **todos** los idiomas, o a `ignore` si no es texto de la interfaz.

El comprobador lee el código, así que no ve los textos que se arman en marcha. Para ver en vivo lo que no se tradujo, abrí la consola y mirá `AtelierI18n.missing`.

## Lo que no sale del diccionario

- El vocabulario del generador de escenas: el español vive en `ui.js` y el inglés en `vocab-en.js`, con su propia gramática (`adjetivar`, `conArticulo`) para armar las frases. `get_tool_ui` antepone `vocab-en.js` a `ui.js`.
- Lo que la persona escribió (ideas, categorías, nombres de archivos, escenas guardadas): se muestra tal como está.
