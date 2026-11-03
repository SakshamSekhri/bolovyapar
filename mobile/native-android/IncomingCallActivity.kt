package com.bolovyapar.app

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.FrameLayout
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
    val gradient = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
      intArrayOf(Color.rgb(21, 14, 32), Color.rgb(57, 48, 77), Color.rgb(119, 123, 146)))
    val root = FrameLayout(this).apply { background = gradient }
    val heading = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(24), dp(68), dp(24), 0)
    }
    heading.addView(TextView(this).apply {
      text = "BOLOVYAPAR AUDIO CALL"
      textSize = 15f
      setTextColor(Color.rgb(225, 218, 232))
      gravity = Gravity.CENTER
    })
    heading.addView(TextView(this).apply {
      text = caller
      textSize = 34f
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      setPadding(0, dp(34), 0, dp(12))
    })
    heading.addView(TextView(this).apply {
      text = "Incoming call"
      textSize = 18f
      setTextColor(Color.rgb(225, 218, 232))
      gravity = Gravity.CENTER
    })
    root.addView(heading, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))

    val controls = LinearLayout(this).apply {
      gravity = Gravity.CENTER
      setPadding(dp(20), 0, dp(20), dp(84))
    }
    fun callButton(symbol: String, label: String, color: Int, actionName: String): LinearLayout {
      val column = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
      }
      val circle = TextView(this).apply {
        text = symbol
        textSize = 37f
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(color)
        }
        setOnClickListener { respond(callId, actionName) }
      }
      column.addView(circle, LinearLayout.LayoutParams(dp(82), dp(82)))
      column.addView(TextView(this).apply {
        text = label
        textSize = 16f
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        setPadding(0, dp(12), 0, 0)
        setOnClickListener { respond(callId, actionName) }
      })
      return column
    }
    controls.addView(callButton("✕", "Decline", Color.rgb(219, 56, 56), "decline"),
      LinearLayout.LayoutParams(0, -2, 1f))
    controls.addView(callButton("✓", "Answer", Color.rgb(20, 163, 107), "accept"),
      LinearLayout.LayoutParams(0, -2, 1f))
    root.addView(controls, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
    setContentView(root)
  }

  private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

  private fun respond(callId: String, action: String) {
    IncomingCallNotification.cancel(this, callId)
    val caller = intent.getStringExtra(IncomingCallNotification.EXTRA_CALLER) ?: "Your caller"
    startActivity(Intent(this, MainActivity::class.java).apply {
      this.action = Intent.ACTION_VIEW
      data = android.net.Uri.Builder().scheme("bolovyapar").authority("call").appendPath(callId)
        .appendQueryParameter("action", action).appendQueryParameter("caller", caller).build()
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    })
    finish()
  }
}
