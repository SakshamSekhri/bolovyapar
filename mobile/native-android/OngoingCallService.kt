package com.bolovyapar.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

class OngoingCallService : Service() {
  companion object {
    const val ACTION_STOP = "com.bolovyapar.app.STOP_ONGOING_CALL"
    const val EXTRA_CALL_ID = "bolovyapar_active_call_id"
    const val EXTRA_CALLER = "bolovyapar_active_caller"
    private const val CHANNEL = "bolovyapar-active-call-v2"
    private const val NOTIFICATION_ID = 3018
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }

    val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Active BoloVyapar calls",
      NotificationManager.IMPORTANCE_DEFAULT))
    val callId = intent?.getStringExtra(EXTRA_CALL_ID)
    val caller = intent?.getStringExtra(EXTRA_CALLER)?.take(80) ?: "BoloVyapar"
    val openApp = PendingIntent.getActivity(this, 0,
      Intent(this, MainActivity::class.java).apply {
        if (callId != null) {
          action = Intent.ACTION_VIEW
          data = Uri.Builder().scheme("bolovyapar").authority("call").appendPath(callId)
            .appendQueryParameter("action", "open").build()
        }
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(caller)
      .setContentText("Call in progress · tap for speaker, mute and end")
      .setContentIntent(openApp)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    return START_NOT_STICKY
  }
}
