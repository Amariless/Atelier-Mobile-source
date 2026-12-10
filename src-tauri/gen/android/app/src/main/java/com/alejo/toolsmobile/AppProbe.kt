package com.alejo.toolsmobile

import android.content.Context
import android.content.Intent
import android.net.Uri

/// Sonda/lanzador de OTRAS apps instaladas (F3 del rediseño: Syncthing).
/// Con Android 11+, sin el elemento <queries> en el manifest la
/// PackageManager filtra TODO lo que la app no declara -- los package
/// names de Syncthing-Android ya están declarados ahí (ver
/// AndroidManifest.xml), así que estas consultas funcionan.
/// Mismo patrón que ShareBridge/HapticsBridge: objeto @JvmStatic llamado
/// por reflexión desde Rust (app_probe.rs).
object AppProbe {
    /// Los dos package names vigentes de Syncthing para Android: el
    /// original (com.nutomic.syncthingandroid, hoy mantenido por la
    /// comunidad como "Syncthing-Fork") y el fork de Catfriend1.
    private val SYNCTHING_PACKAGES = listOf(
        "com.nutomic.syncthingandroid",
        "com.github.catfriend1.syncthingandroid",
    )

    @JvmStatic
    fun syncthingPackage(context: Context): String? {
        return SYNCTHING_PACKAGES.firstOrNull { isInstalled(context, it) }
    }

    @JvmStatic
    fun isInstalled(context: Context, packageName: String): Boolean {
        return try {
            context.packageManager.getPackageInfo(packageName, 0)
            true
        } catch (_: Exception) {
            false
        }
    }

    /// Abre la app (su activity de lanzar). Devuelve true si se pudo
    /// lanzar -- si no hay launch intent, prueba abrir su ficha en la
    /// Play Store (por si está instalada pero deshabilitada, o para
    /// ofrecer "instalar").
    @JvmStatic
    fun launchPackage(context: Context, packageName: String): Boolean {
        return try {
            val intent = context.packageManager.getLaunchIntentForPackage(packageName)
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                true
            } else {
                val market = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageName"))
                market.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(market)
                true
            }
        } catch (_: Exception) {
            false
        }
    }
}
