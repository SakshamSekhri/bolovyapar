package com.bolovyapar.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

class IncomingCallMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val callId = remoteMessage.data["call_id"]
    when (remoteMessage.data["kind"]) {
      "incoming" -> {
        if (callId != null && callId.matches(Regex("[0-9a-fA-F-]{36}"))) {
          IncomingCallNotification.show(this, callId, remoteMessage.data["caller_name"] ?: "Supplier")
        }
      }
      "cancelled" -> if (callId != null) IncomingCallNotification.cancel(this, callId)
      else -> super.onMessageReceived(remoteMessage)
    }
  }
}

object IncomingCallNotification {
  private const val CHANNEL = "bolovyapar-incoming-v2"
  const val EXTRA_CALL_ID = "bolovyapar_call_id"
  const val EXTRA_CALLER = "bolovyapar_caller"
  const val EXTRA_ACTION = "bolovyapar_action"

  private fun notificationId(callId: String) = callId.hashCode() and Int.MAX_VALUE

  fun cancel(context: Context, callId: String) {
    (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
      .cancel(notificationId(callId))
  }

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL) != null) return
    val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    val channel = NotificationChannel(CHANNEL, "BoloVyapar calls", NotificationManager.IMPORTANCE_HIGH)
    channel.setSound(sound, attributes)
    channel.enableVibration(true)
    manager.createNotificationChannel(channel)
  }

  private fun actionIntent(context: Context, callId: String, caller: String, action: String): PendingIntent {
    val intent = Intent(context, IncomingCallActivity::class.java).apply {
      putExtra(EXTRA_CALL_ID, callId)
      putExtra(EXTRA_CALLER, caller)
      putExtra(EXTRA_ACTION, action)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val offset = if (action == "accept") 1 else 2
    return PendingIntent.getActivity(context, notificationId(callId) * 3 + offset, intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun show(context: Context, callId: String, caller: String) {
    ensureChannel(context)
    val incoming = Intent(context, IncomingCallActivity::class.java).apply {
      putExtra(EXTRA_CALL_ID, callId)
      putExtra(EXTRA_CALLER, caller)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val fullScreen = PendingIntent.getActivity(context, notificationId(callId), incoming,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val person = Person.Builder().setName(caller).setImportant(true).build()
    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("BoloVyapar call")
      .setContentText("Incoming call from $caller")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
      .setStyle(NotificationCompat.CallStyle.forIncomingCall(person,
        actionIntent(context, callId, caller, "decline"), actionIntent(context, callId, caller, "accept")))
      .setContentIntent(fullScreen)
      .setFullScreenIntent(fullScreen, true)
      .setTimeoutAfter(90_000)
      .build()
    (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
      .notify(notificationId(callId), notification)
  }
}
