package com.bolovyapar.app

import android.content.Intent
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.ToneGenerator
import android.media.audiofx.LoudnessEnhancer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.net.Uri
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class OngoingCallModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "BoloOngoingCall"
  private val toneHandler = Handler(Looper.getMainLooper())
  private var ringback: ToneGenerator? = null
  private var reviewPlayer: MediaPlayer? = null
  private var reviewEnhancer: LoudnessEnhancer? = null
  private var reviewPromise: Promise? = null
  private var reviewRanges: List<Pair<Int, Int>> = emptyList()
  private var reviewRangeIndex = 0
  private val reviewTick = object : Runnable {
    override fun run() {
      val player = reviewPlayer ?: return
      try {
        val range = reviewRanges.getOrNull(reviewRangeIndex)
        if (range != null && player.currentPosition >= range.second) {
          reviewRangeIndex++
          val next = reviewRanges.getOrNull(reviewRangeIndex)
          if (next == null) { finishReview(); return }
          player.pause()
          player.seekTo(next.first)
        }
        toneHandler.postDelayed(this, 80)
      } catch (error: Exception) { finishReview(error) }
    }
  }
  private val ringbackTick = object : Runnable {
    override fun run() {
      ringback?.startTone(ToneGenerator.TONE_SUP_RINGTONE, 1200)
      if (ringback != null) toneHandler.postDelayed(this, 3600)
    }
  }

  private fun releaseRingback() {
    toneHandler.removeCallbacks(ringbackTick)
    ringback?.stopTone()
    ringback?.release()
    ringback = null
  }

  private fun finishReview(error: Exception? = null) {
    toneHandler.removeCallbacks(reviewTick)
    try { reviewEnhancer?.release() } catch (_: Exception) { }
    reviewEnhancer = null
    val player = reviewPlayer
    reviewPlayer = null
    try { player?.stop() } catch (_: Exception) { }
    player?.release()
    val pending = reviewPromise
    reviewPromise = null
    reviewRanges = emptyList()
    if (error == null) pending?.resolve(null) else pending?.reject("REVIEW_AUDIO_FAILED", error)
  }

  override fun invalidate() {
    releaseRingback()
    finishReview()
    super.invalidate()
  }

  private fun manager() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  @Suppress("DEPRECATION")
  private fun restoreMediaRoute(forceSpeaker: Boolean = false) {
    val audio = manager()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice()
    audio.mode = AudioManager.MODE_NORMAL
    if (forceSpeaker) audio.isSpeakerphoneOn = true
  }

  private fun route(device: AudioDeviceInfo?): String = when (device?.type) {
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET -> "headset"
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      AudioDeviceInfo.TYPE_BLE_HEADSET -> "bluetooth"
    else -> "unknown"
  }

  private fun available(manager: AudioManager): List<AudioDeviceInfo> =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) manager.availableCommunicationDevices
    else manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()

  private fun routeState(): com.facebook.react.bridge.WritableMap {
    val manager = manager()
    val devices = available(manager)
    val names = devices.map(::route).filter { it != "unknown" }.distinct()
    val current = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) route(manager.communicationDevice)
      else if (manager.isSpeakerphoneOn) "speaker" else if (names.contains("earpiece")) "earpiece" else "unknown"
    return Arguments.createMap().apply {
      putString("current", current)
      putArray("available", Arguments.fromList(names))
    }
  }

  @ReactMethod
  fun start(callId: String, caller: String, promise: Promise) {
    try {
      val intent = Intent(context, OngoingCallService::class.java).apply {
        putExtra(OngoingCallService.EXTRA_CALL_ID, callId)
        putExtra(OngoingCallService.EXTRA_CALLER, caller)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
      else context.startService(intent)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1)
        context.currentActivity?.runOnUiThread { context.currentActivity?.setShowWhenLocked(true) }
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("CALL_SERVICE_START_FAILED", error)
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    try {
      context.stopService(Intent(context, OngoingCallService::class.java))
      restoreMediaRoute()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1)
        context.currentActivity?.runOnUiThread { context.currentActivity?.setShowWhenLocked(false) }
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("CALL_SERVICE_STOP_FAILED", error)
    }
  }

  @ReactMethod
  fun prepareMediaPlayback(promise: Promise) {
    try { restoreMediaRoute(forceSpeaker = true); promise.resolve(null) }
    catch (error: Exception) { promise.reject("MEDIA_ROUTE_FAILED", error) }
  }

  @ReactMethod
  fun playReviewAudio(uri: String, ranges: ReadableArray, promise: Promise) {
    try {
      finishReview()
      restoreMediaRoute(forceSpeaker = true)
      val segments = (0 until ranges.size()).map { index ->
        val entry = ranges.getMap(index) ?: throw IllegalArgumentException("Missing playback range")
        val start = entry.getDouble("start_sec")
        val end = entry.getDouble("end_sec")
        if (!start.isFinite() || !end.isFinite() || start < 0 || end <= start || end > 7200)
          throw IllegalArgumentException("Invalid playback range")
        Pair((start * 1000).toInt(), (end * 1000).toInt())
      }
      if (segments.zipWithNext().any { (first, second) -> second.first < first.second })
        throw IllegalArgumentException("Playback ranges overlap")
      val player = MediaPlayer()
      reviewPlayer = player
      reviewPromise = promise
      player.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
      if (uri.startsWith("https://")) player.setDataSource(uri)
      else player.setDataSource(context, Uri.parse(uri))
      val speaker = manager().getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        .firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        ?: throw IllegalStateException("Phone speaker is unavailable")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && !player.setPreferredDevice(speaker))
        throw IllegalStateException("Could not select the phone speaker")
      reviewRanges = segments
      reviewRangeIndex = 0
      player.setOnPreparedListener {
        try {
          if (reviewPlayer !== player) return@setOnPreparedListener
          try {
            reviewEnhancer = LoudnessEnhancer(player.audioSessionId).apply {
              setTargetGain(2400)
              enabled = true
            }
            Log.i("BoloReviewAudio", "loudness boost active: ${reviewEnhancer?.targetGain} mB")
          } catch (error: Exception) {
            Log.w("BoloReviewAudio", "loudness boost unavailable", error)
          }
          if (segments.isNotEmpty()) player.seekTo(segments[0].first)
          else player.start()
          toneHandler.postDelayed({
            if (reviewPlayer === player) Log.i("BoloReviewAudio", "route=${route(player.routedDevice)}")
          }, 400)
          toneHandler.post(reviewTick)
        } catch (error: Exception) { finishReview(error) }
      }
      player.setOnSeekCompleteListener { if (reviewPlayer === player && !player.isPlaying) player.start() }
      player.setOnCompletionListener { finishReview() }
      player.setOnErrorListener { _, _, _ ->
        finishReview(IllegalStateException("Could not play review audio")); true
      }
      player.prepareAsync()
    } catch (error: Exception) {
      if (reviewPromise === promise) finishReview(error)
      else promise.reject("REVIEW_AUDIO_FAILED", error)
    }
  }

  @ReactMethod
  fun stopReviewAudio(promise: Promise) {
    finishReview()
    promise.resolve(null)
  }

  @ReactMethod
  fun getReviewAudioRoute(promise: Promise) {
    promise.resolve(route(reviewPlayer?.routedDevice))
  }

  @ReactMethod
  fun getAudioRoute(promise: Promise) {
    try { promise.resolve(routeState()) }
    catch (error: Exception) { promise.reject("CALL_ROUTE_READ_FAILED", error) }
  }

  @ReactMethod
  fun setAudioRoute(name: String, promise: Promise) {
    try {
      val manager = manager()
      if (name !in listOf("earpiece", "speaker", "headset", "bluetooth"))
        throw IllegalArgumentException("Unknown audio route")
      val device = available(manager).firstOrNull { route(it) == name }
        ?: throw IllegalStateException("$name audio is not available")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        if (!manager.setCommunicationDevice(device)) throw IllegalStateException("Could not switch to $name")
      } else {
        if (name !in listOf("speaker", "earpiece"))
          throw IllegalStateException("This Android version cannot switch to $name")
        @Suppress("DEPRECATION")
        manager.isSpeakerphoneOn = name == "speaker"
      }
      promise.resolve(routeState())
    } catch (error: Exception) { promise.reject("CALL_ROUTE_SWITCH_FAILED", error) }
  }

  @ReactMethod
  fun startRingback(promise: Promise) {
    try {
      if (ringback != null) { promise.resolve(null); return }
      ringback = ToneGenerator(AudioManager.STREAM_MUSIC, 45)
      toneHandler.post(ringbackTick)
      promise.resolve(null)
    } catch (error: Exception) { promise.reject("RINGBACK_START_FAILED", error) }
  }

  @ReactMethod
  fun stopRingback(promise: Promise) {
    releaseRingback()
    promise.resolve(null)
  }
}

class OngoingCallPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(OngoingCallModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
