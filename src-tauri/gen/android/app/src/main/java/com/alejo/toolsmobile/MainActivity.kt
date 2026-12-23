package com.alejo.toolsmobile

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import java.io.File

class MainActivity : TauriActivity() {
  // NUEVO (selector de carpeta nativo, pedido del usuario en vez de
  // escribir rutas a mano): ActivityResultLauncher tiene que registrarse
  // ANTES de que la Activity llegue a STARTED -- por eso va acá, al
  // arrancar onCreate, no en el momento en que folder_picker.rs lo
  // dispara por JNI (para entonces ya sería tarde).
  private lateinit var folderPickerLauncher: ActivityResultLauncher<Uri?>

  // NUEVO (cámara completa para Creador de Texturas, pedido del usuario):
  // mismo motivo que folderPickerLauncher -- tiene que registrarse acá,
  // no en el momento en que camera.rs lo dispara por JNI. TakePicture()
  // (a diferencia de ACTION_IMAGE_CAPTURE crudo) ya maneja el permiso de
  // la URI de salida por nosotros.
  private lateinit var cameraCaptureLauncher: ActivityResultLauncher<Uri>
  @Volatile
  private var pendingCameraOutputPath: String = ""

  // NUEVO (Creador de Texturas -- modo macro real, ver
  // MacroCameraActivity.kt): a diferencia de cameraCaptureLauncher (que
  // delega a la app de cámara del sistema, sin permiso propio necesario),
  // abrir NUESTRA propia pantalla de cámara con CameraX sí requiere pedir
  // CAMERA en tiempo de ejecución -- mismo motivo de "registrar ANTES de
  // STARTED" que los demás launchers de acá arriba.
  private lateinit var cameraPermissionLauncher: ActivityResultLauncher<String>
  @Volatile
  private var pendingMacroCameraKey: String = ""

  // NUEVO (F4a, Escáner de Documentos): ML Kit Document Scanner devuelve un
  // IntentSender (no un Intent normal), por eso un launcher propio con el
  // contrato StartIntentSenderForResult (input = IntentSenderRequest). El
  // resultado trae las páginas ya recortadas/enderezadas como URIs content:
  // -- se copian al cache en el acto (permiso efímero de la URI) y se
  // entregan por ScanBridge (job+poll+key, igual que CameraCapture).
  private lateinit var scanLauncher: ActivityResultLauncher<IntentSenderRequest>
  @Volatile
  private var pendingScanKey: String = ""

  // NUEVO -- qué configuración pidió el picker (ej. "music"), para que
  // FolderPicker.deliver() pueda avisarle al JS correcto incluso si el
  // proceso se reinició mientras el picker de DocumentsUI estaba al
  // frente (ver nota grande en FolderPicker.kt). Persistido en
  // savedInstanceState -- si Android mata y recrea esta Activity, este
  // valor tiene que sobrevivir junto con el propio ActivityResultLauncher
  // (que la propia librería ya restaura solo).
  // NUEVO (auditoría -- hallazgo MEDIO): mismo patrón @Volatile que los
  // dos campos de arriba -- se escriben en el hilo que ejecuta la llamada
  // JNI (no garantizado que sea el hilo de UI) y se leen en el callback
  // del launcher (hilo de UI).
  @Volatile
  private var pendingFolderPickKey: String = ""
  @Volatile
  private var pendingCameraKey: String = ""

  override fun onCreate(savedInstanceState: Bundle?) {
    pendingFolderPickKey = savedInstanceState?.getString(STATE_PENDING_FOLDER_KEY) ?: ""
    pendingCameraKey = savedInstanceState?.getString(STATE_PENDING_CAMERA_KEY) ?: ""
    pendingCameraOutputPath = savedInstanceState?.getString(STATE_PENDING_CAMERA_PATH) ?: ""
    pendingMacroCameraKey = savedInstanceState?.getString(STATE_PENDING_MACRO_CAMERA_KEY) ?: ""
    pendingScanKey = savedInstanceState?.getString(STATE_PENDING_SCAN_KEY) ?: ""

    folderPickerLauncher = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
      val forKey = pendingFolderPickKey
      pendingFolderPickKey = ""
      if (uri != null) {
        try {
          contentResolver.takePersistableUriPermission(
            uri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
          )
        } catch (e: Exception) { /* best effort -- si falla, igual devolvemos el path */ }
        FolderPicker.deliver(resolvePathFromTreeUri(uri) ?: "", forKey)
      } else {
        FolderPicker.deliver("", forKey) // usuario canceló el picker
      }
    }

    cameraCaptureLauncher = registerForActivityResult(ActivityResultContracts.TakePicture()) { success ->
      val forKey = pendingCameraKey
      val path = pendingCameraOutputPath
      pendingCameraKey = ""
      pendingCameraOutputPath = ""
      CameraCapture.deliver(if (success) path else "", forKey)
    }

    cameraPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      val forKey = pendingMacroCameraKey
      pendingMacroCameraKey = ""
      if (granted) {
        startActivity(Intent(this, MacroCameraActivity::class.java).putExtra(MacroCameraActivity.EXTRA_KEY, forKey))
      } else {
        // Usuario negó el permiso -- se resuelve como "cancelado sin
        // foto", mismo contrato que cuando se cancela la cámara del
        // sistema (path vacío), así el JS (captureFullCamera en main.js)
        // no necesita distinguir los dos casos.
        CameraCapture.deliver("", forKey)
      }
    }

    // F4a (Escáner de Documentos): ML Kit devuelve un IntentSender, y el
    // resultado (páginas ya recortadas/enderezadas) son URIs content://
    // efímeras -- se copian al cache en el acto (copyUriToScannerCache) y
    // se entregan por ScanBridge. Cancelado = lista vacía (mismo contrato
    // "sin resultado" que la cámara).
    scanLauncher = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
      val forKey = pendingScanKey
      pendingScanKey = ""
      if (result.resultCode == RESULT_OK && result.data != null) {
        try {
          val scanResult = GmsDocumentScanningResult.fromActivityResultIntent(result.data)
          val pages = scanResult?.pages
            ?.map { copyUriToScannerCache(it.imageUri) }
            ?.filter { it.isNotEmpty() }
            ?: emptyList()
          ScanBridge.deliver(pages, forKey)
        } catch (e: Exception) {
          ScanBridge.deliver(emptyList(), forKey)
        }
      } else {
        ScanBridge.deliver(emptyList(), forKey)
      }
    }

    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    capturePdfIntent(intent)
    captureShareIntent(intent)
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putString(STATE_PENDING_FOLDER_KEY, pendingFolderPickKey)
    outState.putString(STATE_PENDING_CAMERA_KEY, pendingCameraKey)
    outState.putString(STATE_PENDING_CAMERA_PATH, pendingCameraOutputPath)
    outState.putString(STATE_PENDING_MACRO_CAMERA_KEY, pendingMacroCameraKey)
    outState.putString(STATE_PENDING_SCAN_KEY, pendingScanKey)
  }

  companion object {
    private const val STATE_PENDING_FOLDER_KEY = "pendingFolderPickKey"
    private const val STATE_PENDING_CAMERA_KEY = "pendingCameraKey"
    private const val STATE_PENDING_CAMERA_PATH = "pendingCameraOutputPath"
    private const val STATE_PENDING_MACRO_CAMERA_KEY = "pendingMacroCameraKey"
    private const val STATE_PENDING_SCAN_KEY = "pendingScanKey"
  }

  // NUEVO (Lector de PDF, manejador por defecto): launchMode="singleTask"
  // (ver AndroidManifest.xml) hace que abrir un PDF con la app YA corriendo
  // reuse la misma Activity en vez de crear una nueva -- eso NO pasa por
  // onCreate() de nuevo, pasa por acá. Sin este override, "Abrir con..."
  // desde otra app funcionaría la primera vez (app cerrada) pero se
  // quedaría sin efecto si Atelier ya estaba abierta.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    capturePdfIntent(intent)
    captureShareIntent(intent)
  }

  private fun capturePdfIntent(intent: Intent?) {
    if (intent?.action == Intent.ACTION_VIEW && intent.data != null) {
      PdfBridge.pendingUri = intent.data.toString()
    }
  }

  /// Compartir a la app (estilo Snaptube): captura lo que llega por
  /// ACTION_SEND / ACTION_SEND_MULTIPLE desde otra app (YouTube, un
  /// navegador, la galería -- ver el activity-alias ShareReceiverActivity
  /// en AndroidManifest.xml). F4: además del texto captura la APP DE
  /// ORIGEN (referrer -> label, para agrupar en "Leer después") y copia
  /// los ARCHIVOS compartidos al cache propio en el acto (el permiso de
  /// la content URI es efímero; ver ShareBridge.kt). ShareBridge ahora es
  /// una COLA -- varios shares seguidos no se pisan.
  private fun captureShareIntent(intent: Intent?) {
    if (intent == null) return
    val appLabel = ShareBridge.appLabelFromReferrer(this, intent.getParcelableExtra(Intent.EXTRA_REFERRER))
    when (intent.action) {
      Intent.ACTION_SEND -> {
        val files = mutableListOf<String>()
        intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { uri ->
          val p = ShareBridge.copySharedUri(this, uri)
          if (p.isNotEmpty()) files.add(p)
        }
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)
        ShareBridge.enqueue(text, appLabel, files)
      }
      Intent.ACTION_SEND_MULTIPLE -> {
        val files = mutableListOf<String>()
        intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.forEach { uri ->
          val p = ShareBridge.copySharedUri(this, uri)
          if (p.isNotEmpty()) files.add(p)
        }
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)
        ShareBridge.enqueue(text, appLabel, files)
      }
    }
  }

  // La interfaz ya avisa sola cuando la app está visible; la notificación
  // del Pomodoro (PomodoroAlert.kt) solo sale si no lo está.
  override fun onStart() {
    super.onStart()
    PomodoroAlert.inForeground = true
  }

  override fun onStop() {
    PomodoroAlert.inForeground = false
    super.onStop()
  }

  /// Llamado por JNI desde pomodoro.rs: en Android 13+ las notificaciones
  /// requieren permiso en tiempo de ejecución. Si ya está concedido (o la
  /// versión no lo exige) no hace nada.
  fun requestNotificationPermission() {
    if (Build.VERSION.SDK_INT >= 33 &&
      checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      runOnUiThread {
        try { requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 4711) }
        catch (_: Exception) {}
      }
    }
  }

  /// Llamado por JNI desde folder_picker.rs (pick_folder_start) -- lanza
  /// el picker nativo de carpetas de Android (Storage Access Framework).
  /// "key" identifica para qué configuración es (ej. "music"), para que
  /// FolderPicker.poll() pueda devolverlo junto con el resultado -- ver
  /// nota grande en FolderPicker.kt sobre por qué hace falta. runOnUiThread
  /// porque JNI desde jni_handle().exec() no corre necesariamente en el
  /// hilo principal.
  fun launchFolderPicker(key: String) {
    pendingFolderPickKey = key
    // NUEVO (auditoría -- hallazgo MENOR): .launch() puede lanzar
    // IllegalStateException en una carrera rara con la recreación de la
    // Activity -- sin capturarla acá, una excepción no atrapada en el
    // hilo de UI crashea toda la app.
    runOnUiThread {
      try { folderPickerLauncher.launch(null) }
      catch (e: Exception) { FolderPicker.deliver("", key) }
    }
  }

  /// Lanza la app de cámara COMPLETA del sistema vía intent
  /// (MediaStore.ACTION_IMAGE_CAPTURE + EXTRA_OUTPUT). Es lo más completo
  /// que permite la API pública de Android para delegarle la captura a
  /// OTRA app -- pero "completo" según la API no significa "con todos los
  /// modos": cada fabricante decide qué UI mostrarle a un intent de
  /// terceros, y en varios (confirmado en vivo en MIUI/Xiaomi) eso es una
  /// versión simplificada sin selector de modos. YA NO la usa Creador de
  /// Texturas (ver launchMacroCamera, abajo, y camera.rs) pero se deja el
  /// mecanismo funcionando -- es la forma más simple de sacar una foto sin
  /// pedir el permiso CAMERA, por si alguna herramienta futura solo
  /// necesita eso.
  fun launchCameraCapture(key: String) {
    val dir = File(cacheDir, "camera_capture")
    dir.mkdirs()
    val file = File(dir, "capture_${System.currentTimeMillis()}.jpg")
    pendingCameraKey = key
    pendingCameraOutputPath = file.absolutePath
    val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
    runOnUiThread {
      try { cameraCaptureLauncher.launch(uri) }
      catch (e: Exception) { CameraCapture.deliver("", key) }
    }
  }

  /// Llamado por JNI desde camera.rs (camera_capture_start) -- Creador de
  /// Texturas. Lanza NUESTRA propia pantalla de cámara (MacroCameraActivity,
  /// CameraX) en vez de delegar a la app de cámara del sistema: es la única
  /// forma de garantizar enfoque manual real (modo macro) sin depender de
  /// qué tan completa decida ser la UI de la cámara de cada fabricante ante
  /// un intent de terceros (ver el comentario de launchCameraCapture).
  /// Pide el permiso CAMERA en tiempo de ejecución si todavía no lo tiene
  /// -- MacroCameraActivity en sí NO lo pide (asume que ya está concedido
  /// para cuando arranca).
  fun launchMacroCamera(key: String) {
    if (checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
      runOnUiThread {
        startActivity(Intent(this, MacroCameraActivity::class.java).putExtra(MacroCameraActivity.EXTRA_KEY, key))
      }
    } else {
      pendingMacroCameraKey = key
      runOnUiThread {
        try { cameraPermissionLauncher.launch(android.Manifest.permission.CAMERA) }
        catch (e: Exception) { CameraCapture.deliver("", key) }
      }
    }
  }

  /// F4a (Escáner de Documentos): lanza la UI nativa de ML Kit Document
  /// Scanner (detección de bordes, recorte, dewarp, multi-página). No pide
  /// permiso de cámara propio (ML Kit gestiona el suyo) ni guarda nada por
  /// sí solo -- las páginas se copian acá al cache y ScanBridge las entrega
  /// a scanner.rs (scan_poll) para el post-proceso en JS (filtros) y el
  /// export a PDF.
  fun launchDocumentScanner(key: String) {
    pendingScanKey = key
    runOnUiThread {
      try {
        val options = GmsDocumentScannerOptions.Builder()
          .setGalleryImportAllowed(false)
          .setPageLimit(50)
          .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
          .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
          .build()
        val scanner = GmsDocumentScanning.getClient(options)
        scanner.getStartScanIntent(this)
          .addOnSuccessListener { intentSender -> scanLauncher.launch(IntentSenderRequest.Builder(intentSender).build()) }
          .addOnFailureListener { ScanBridge.deliver(emptyList(), key) }
      } catch (e: Exception) {
        ScanBridge.deliver(emptyList(), key)
      }
    }
  }

  /// Copia una URI content:// (página del escáner) al cache propio en
  /// cache/scanner/page_<millis>_<i>.jpg. El permiso de lectura de la URI
  /// del resultado de ML Kit es efímero: hay que copiar YA, no guardar la
  /// URI para después.
  private fun copyUriToScannerCache(uri: Uri): String {
    return try {
      val dir = File(cacheDir, "scanner").apply { mkdirs() }
      val dest = File(dir, "page_${System.currentTimeMillis()}_${(100..999).random()}.jpg")
      contentResolver.openInputStream(uri)?.use { input ->
        dest.outputStream().use { output -> input.copyTo(output) }
      } ?: return ""
      dest.absolutePath
    } catch (_: Exception) { "" }
  }

  /// El picker devuelve una URI content://tree (ej.
  /// "content://com.android.externalstorage.documents/tree/primary%3AMusic%2FAlejoTools"),
  /// no una ruta de archivo cruda. Como esta app ya pide "Acceso a todos
  /// los archivos" (MANAGE_EXTERNAL_STORAGE) para todo el resto del
  /// manejo de archivos, no tiene sentido migrar pdf_list_folder/
  /// book_list_folder/etc. a leer por DocumentsContract solo por esto --
  /// alcanza con decodificar la URI de vuelta a una ruta cruda cuando es
  /// del volumen "primary" (un solo almacenamiento interno, el caso
  /// normal). Si el usuario elige una carpeta de una SD externa (volumen
  /// != "primary"), no la resolvemos a una ruta cruda -- devolvemos null
  /// y el frontend lo trata como "no se pudo usar esa carpeta".
  private fun resolvePathFromTreeUri(uri: Uri): String? {
    val docId = try { DocumentsContract.getTreeDocumentId(uri) } catch (e: Exception) { return null }
    val colonIndex = docId.indexOf(':')
    if (colonIndex < 0) return null
    val volume = docId.substring(0, colonIndex)
    val relativePath = docId.substring(colonIndex + 1)
    if (volume != "primary") return null
    val base = Environment.getExternalStorageDirectory().absolutePath
    return if (relativePath.isEmpty()) base else "$base/$relativePath"
  }
}
