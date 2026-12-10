package com.alejo.toolsmobile

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Collections

// ShareBridge — puente Kotlin<->Rust para "Compartir a Alejo Tools" (ver
// AndroidManifest.xml, activity-alias ShareReceiverActivity para ACTION_SEND
// y ACTION_SEND_MULTIPLE).
//
// F4 del rediseño: antes era UN slot consume-once de texto (si compartías
// dos cosas seguidas, la segunda pisaba a la primera) y no capturaba de qué
// app venía ni archivos. Ahora:
//  - COLA (varios shares seguidos no se pisan),
//  - app de ORIGEN (getReferrer -> package -> label, para agrupar en
//    "Leer después" por la app desde la que compartiste),
//  - ARCHIVOS: las imágenes/archivos del share se COPIAN en el acto a
//    cache/share_in/ (el permiso de lectura de la content URI que da el
//    Intent es efímero -- si se guardara solo la URI, al rato no se puede
//    leer; copiando ya tenemos el archivo propio).
//
// Contratos:
//  - takePendingText(): el de siempre (Descargar Música) -- saca de la
//    cola el primer item CON texto y lo devuelve.
//  - takePendingJson(): devuelve TODA la cola como JSON y la vacía:
//    [{text, app, files:[rutas absolutas]}]. Lo usa el selector global
//    del shell (main.js) para preguntar "¿qué hago con esto?".
object ShareBridge {
    private val queue = Collections.synchronizedList(mutableListOf<JSONObject>())

    @JvmStatic
    fun enqueue(text: String?, appLabel: String?, files: List<String>) {
        if ((text.isNullOrBlank()) && files.isEmpty()) return
        val item = JSONObject()
        item.put("text", text ?: "")
        item.put("app", appLabel ?: "")
        item.put("files", JSONArray(files))
        queue.add(item)
    }

    /// Compatibilidad con el comportamiento anterior (Descargar Música):
    /// primer item con TEXTO no vacío, consumido.
    @JvmStatic
    fun takePendingText(): String {
        synchronized(queue) {
            val idx = queue.indexOfFirst { it.optString("text").isNotBlank() }
            if (idx < 0) return ""
            return queue.removeAt(idx).optString("text")
        }
    }

    @JvmStatic
    fun takePendingJson(): String {
        synchronized(queue) {
            val arr = JSONArray()
            queue.forEach { arr.put(it) }
            queue.clear()
            return arr.toString()
        }
    }

    /// Etiqueta legible de la app desde la que se compartió, a partir del
    /// referrer del Intent ("android-app://com.google.android.youtube").
    /// Si no hay referrer (algunas apps no lo mandan), string vacío.
    @JvmStatic
    fun appLabelFromReferrer(context: Context, referrer: Uri?): String {
        val pkg = when {
            referrer == null -> return ""
            referrer.scheme == "android-app" -> referrer.host ?: return ""
            else -> return ""
        }
        return try {
            val info = context.packageManager.getApplicationInfo(pkg, 0)
            context.packageManager.getApplicationLabel(info).toString()
        } catch (_: Exception) { pkg }
    }

    /// Copia el contenido de una content:// URI compartida a un archivo
    /// propio en cache/share_in/. Devuelve la ruta, o "" si no se pudo.
    @JvmStatic
    fun copySharedUri(context: Context, uri: Uri): String {
        return try {
            val dir = File(context.cacheDir, "share_in").apply { mkdirs() }
            val ext = context.contentResolver.getType(uri)?.substringAfter('/', "")?.takeIf { it.isNotBlank() } ?: "bin"
            val dest = File(dir, "share_${System.currentTimeMillis()}.$ext")
            context.contentResolver.openInputStream(uri)?.use { input ->
                dest.outputStream().use { output -> input.copyTo(output) }
            } ?: return ""
            dest.absolutePath
        } catch (_: Exception) { "" }
    }
}
