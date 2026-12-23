package com.alejo.toolsmobile

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/// Aviso nativo al terminar una fase del Pomodoro. El temporizador de la
/// interfaz es JavaScript y Android lo pausa con la pantalla apagada, así
/// que al empezar cada fase se programa una alarma del sistema (AlarmManager)
/// que despierta a PomodoroReceiver aunque la app esté en segundo plano.
/// Rust lo invoca por JNI (ver pomodoro.rs); por eso @JvmStatic.
object PomodoroAlert {
    /// true mientras la app está visible: ahí la interfaz ya avisa sola
    /// (sonido y vibración), y una notificación encima sería ruido.
    @Volatile
    var inForeground = false

    private const val CHANNEL_ID = "pomodoro"
    private const val NOTIFICATION_ID = 4001
    private const val REQUEST_CODE = 4002

    private fun alarmIntent(context: Context, title: String, body: String, flags: Int = 0): PendingIntent? {
        val intent = Intent(context, PomodoroReceiver::class.java)
            .putExtra("title", title)
            .putExtra("body", body)
        return PendingIntent.getBroadcast(
            context, REQUEST_CODE, intent,
            flags or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    /// Programa el aviso para el instante atMs (milisegundos desde epoch).
    /// Reemplaza el anterior: solo hay un Pomodoro en curso.
    @JvmStatic
    fun schedule(context: Context, atMs: Long, title: String, body: String) {
        try {
            val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pending = alarmIntent(context, title, body, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
            val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
            try {
                if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pending)
                else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pending)
            } catch (_: SecurityException) {
                // Sin permiso de alarma exacta: llega igual, con algo de retraso.
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pending)
            }
        } catch (_: Exception) {
            // Un aviso que falla nunca debe romper el temporizador.
        }
    }

    @JvmStatic
    fun cancel(context: Context) {
        try {
            val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pending = alarmIntent(context, "", "", PendingIntent.FLAG_NO_CREATE) ?: return
            alarms.cancel(pending)
            pending.cancel()
        } catch (_: Exception) {
        }
    }

    @Suppress("DEPRECATION")
    fun show(context: Context, title: String, body: String) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "Pomodoro", NotificationManager.IMPORTANCE_HIGH)
            channel.description = "Aviso al terminar cada fase del Pomodoro"
            channel.enableVibration(true)
            manager.createNotificationChannel(channel)
        }
        val open = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CHANNEL_ID)
        } else {
            Notification.Builder(context)
        }
        builder
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(open)
            .setAutoCancel(true)
        manager.notify(NOTIFICATION_ID, builder.build())
    }
}

class PomodoroReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (PomodoroAlert.inForeground) return
        PomodoroAlert.show(
            context,
            intent.getStringExtra("title") ?: "Pomodoro",
            intent.getStringExtra("body") ?: "",
        )
    }
}
