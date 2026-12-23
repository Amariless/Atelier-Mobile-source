package com.alejo.toolsmobile

import org.json.JSONArray
import org.json.JSONObject

// ScanBridge — resultado del escáner de documentos ML Kit (F4a), mismo
// patrón "consume-once + key" que CameraCapture/FolderPicker (ver
// CameraCapture.kt para la nota sobre por qué la key sobrevive a una
// recreación del proceso). La lista de páginas la llena
// MainActivity.launchDocumentScanner (copia cada page.imageUri de ML Kit
// a cache/scanner/ en el acto -- el permiso de la URI es efímero) y
// scanner.rs la consume por polling (scan_poll).
object ScanBridge {
    @Volatile
    private var ready: Boolean = false

    @Volatile
    private var pagesJson: String = "[]"

    @Volatile
    private var key: String = ""

    fun deliver(pages: List<String>, forKey: String) {
        val arr = JSONArray()
        pages.forEach { arr.put(it) }
        pagesJson = arr.toString()
        key = forKey
        ready = true
    }

    @JvmStatic
    fun poll(): String {
        val j = JSONObject()
        if (!ready) {
            j.put("ready", false)
            return j.toString()
        }
        ready = false
        j.put("ready", true)
        j.put("pages", JSONArray(pagesJson))
        j.put("key", key)
        return j.toString()
    }
}
