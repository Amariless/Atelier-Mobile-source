package com.alejo.toolsmobile

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/// Haptics nativos de la app (F2 del rediseño): micro-vibraciones en
/// acciones clave (long-press de favoritos, confirmar un borrado,
/// completar una fase del Pomodoro). Mismo patrón que ShareBridge: objeto
/// estático invocado por reflexión desde Rust (ver haptic.rs) --
/// los estáticos de Kotlin viven en la clase "HapticsBridge$Companion"
/// como @JvmStatic, por eso hace falta @JvmStatic (si no, rust no la
/// encuentra por FindClass + call_static_method).
object HapticsBridge {
    /// kind: "light" (tap/confirmación), "warning" (acción destructiva),
    /// "success" (completado -- doble pulso corto).
    @JvmStatic
    fun trigger(context: Context, kind: String) {
        try {
            val vibrator: Vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val manager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                manager?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            } ?: return
            if (!vibrator.hasVibrator()) return

            val effect: VibrationEffect = when (kind) {
                "warning" -> VibrationEffect.createWaveform(longArrayOf(0, 18, 60, 18), -1)
                "success" -> VibrationEffect.createWaveform(longArrayOf(0, 14, 50, 22), -1)
                else -> VibrationEffect.createOneShot(12, VibrationEffect.DEFAULT_AMPLITUDE)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(effect)
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(12)
            }
        } catch (_: Exception) {
            // Sin vibrador o sin permiso: nunca romper la acción del usuario
            // por una micro-vibración.
        }
    }
}
