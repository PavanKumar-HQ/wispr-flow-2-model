package ai.voxquest.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.TextView
import android.widget.Toast
import ai.voxquest.R

class FloatingPillService : Service() {

    companion object {
        @Volatile
        var isRunning: Boolean = false
        private const val CHANNEL_ID = "voxquest_pill_channel"
        private const val NOTIF_ID = 4041
    }

    private lateinit var windowManager: WindowManager
    private var pillView: TextView? = null
    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        createNotificationChannel()
        startForeground(NOTIF_ID, buildNotification())
        showFloatingPill()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "VoxQuest Floating Pill",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("VoxQuest Dictation Ready")
            .setContentText("Tap the floating pill anywhere to dictate")
            .setSmallIcon(R.drawable.ic_mic)
            .build()
    }

    private fun showFloatingPill() {
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = 40
            y = 320
        }

        val pill = TextView(this).apply {
            text = "VoxQuest"
            textSize = 13f
            setTextColor(Color.WHITE)
            setPadding(36, 20, 36, 20)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0D6E67"))
                cornerRadius = 50f
                setStroke(3, Color.parseColor("#34A89E"))
            }
        }

        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        var moved = false

        pill.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - initialTouchX).toInt()
                    val dy = (event.rawY - initialTouchY).toInt()
                    if (kotlin.math.abs(dx) > 8 || kotlin.math.abs(dy) > 8) {
                        moved = true
                        params.x = initialX + dx
                        params.y = initialY + dy
                        windowManager.updateViewLayout(pill, params)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) toggleDictation()
                    true
                }
                else -> false
            }
        }

        pillView = pill
        windowManager.addView(pill, params)
    }

    private fun toggleDictation() {
        if (isListening) {
            speechRecognizer?.stopListening()
            isListening = false
            updatePillAppearance(false)
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            Toast.makeText(this, "Speech recognizer unavailable", Toast.LENGTH_SHORT).show()
            return
        }
        speechRecognizer?.destroy()
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onError(error: Int) {
                    isListening = false
                    updatePillAppearance(false)
                }
                override fun onResults(results: Bundle?) {
                    isListening = false
                    updatePillAppearance(false)
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!text.isNullOrBlank()) {
                        val injected = VoxAccessibilityService.injectText(this@FloatingPillService, text)
                        if (!injected) {
                            Toast.makeText(this@FloatingPillService, "Copied: $text", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        }
        isListening = true
        updatePillAppearance(true)
        speechRecognizer?.startListening(intent)
    }

    private fun updatePillAppearance(listening: Boolean) {
        pillView?.apply {
            text = if (listening) "Listening..." else "VoxQuest"
            (background as? GradientDrawable)?.setColor(
                Color.parseColor(if (listening) "#DC2626" else "#0D6E67")
            )
        }
    }

    override fun onDestroy() {
        isRunning = false
        speechRecognizer?.destroy()
        pillView?.let { windowManager.removeView(it) }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
