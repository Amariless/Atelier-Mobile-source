# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# ═══ NUEVO: el CI ya no publica el build --debug (ver android-release.yml)
# ═══ -- estas keeps son las que hacen que el release con R8 funcione.

# 1) Puentes Kotlin que Rust invoca por REFLEXIÓN vía JNI
#    (wry::prelude::find_class + call_static_method en installer.rs,
#    camera.rs, folder_picker.rs, downloader.rs, pdf.rs, storage.rs):
#    PdfBridge, CameraCapture, FolderPicker, ShareBridge, YtDlpBridge.
#    R8 no ve esas referencias (no hay ningún call-site Kotlin) y los
#    renombra o los elimina -- el FindClass por nombre quedaría sin
#    objetivo. Se mantiene la clase entera: son ~6 archivos chicos.
-keep class com.alejo.toolsmobile.** { *; }

# 2) youtubedl-android: lanza su intérprete Python + ffmpeg con JNI y
#    reflexión propios y arma clases desde el runtime; sin keep,
#    minifyEnabled rompe YoutubeDL.init() de formas difíciles de
#    diagnosticar en el teléfono.
-keep class io.github.junkfood02.youtubedl.** { *; }
-dontwarn io.github.junkfood02.youtubedl.**

# El resto (androidx, material, CameraX) trae sus consumer rules propios.