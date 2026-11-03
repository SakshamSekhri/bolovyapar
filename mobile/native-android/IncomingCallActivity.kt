package com.bolovyapar.app

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

class IncomingCallActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    val callId = intent.getStringExtra(IncomingCallNotification.EXTRA_CALL_ID) ?: run { finish(); return }
    val action = intent.getStringExtra(IncomingCallNotification.EXTRA_ACTION)
    if (action == "accept" || action == "decline") { respond(callId, action); return }
    val caller = intent.getStringExtra(IncomingCallNotification.EXTRA_CALLER) ?: "Supplier"
    val layout = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setPadding(32, 48, 32, 48)
      setBackgroundColor(Color.rgb(0, 72, 65))
    }
    val heading = TextView(this).apply {
      text = "BoloVyapar incoming call"
      textSize = 24f
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
    }
    val name = TextView(this).apply {
      text = caller
      textSize = 32f
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      setPadding(0, 30, 0, 50)
    }
    val accept = Button(this).apply {
      text = "Accept"
      setOnClickListener { respond(callId, "accept") }
    }
    val decline = Button(this).apply {
      text = "Reject"
      setOnClickListener { respond(callId, "decline") }
    }
    layout.addView(heading)
    layout.addView(name)
    layout.addView(accept, LinearLayout.LayoutParams(-1, -2))
    layout.addView(decline, LinearLayout.LayoutParams(-1, -2))
    setContentView(layout)
  }

  private fun respond(callId: String, action: String) {
    IncomingCallNotification.cancel(this, callId)
    startActivity(Intent(this, MainActivity::class.java).apply {
      this.action = Intent.ACTION_VIEW
      data = android.net.Uri.parse("bolovyapar://call/$callId?action=$action")
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    })
    finish()
  }
}
