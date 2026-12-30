package ai.voxquest.service

import ai.voxquest.R
import ai.voxquest.data.PillGeometry
import ai.voxquest.data.VoxLocalStore
import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat

class FloatingPillService : Service() {

    companion object {
        @Volatile
        var isRunning: Boolean = false
        private const val CHANNEL_ID = "voxquest_pill_channel"
        private const val NOTIF_ID = 4041
    }

    private lateinit var windowManager: WindowManager
    private lateinit var store: VoxLocalStore
    private var pillView: TextView? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    override fun onCreate() {
        super.onCreate()
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        isRunning = true
        store = VoxLocalStore(this)
        createNotificationChannel()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(NOTIF_ID, buildNotification())
        }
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
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pendingIntent = if (launchIntent != null) {
            PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
        } else null

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("VoxQuest Pill Active")
            .setContentText("Tap the floating pill anywhere to dictate")
            .setSmallIcon(R.drawable.ic_mic)
            .apply { if (pendingIntent != null) setContentIntent(pendingIntent) }
            .build()
    }

    private fun showFloatingPill() {
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        val dm = resources.displayMetrics
        val (savedX, savedY) = store.getPillPosition(dp(16), dp(140))

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            },
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = savedX.coerceIn(0, (dm.widthPixels - dp(100)).coerceAtLeast(0))
            y = PillGeometry.clampY(savedY, dp(44), dm.heightPixels, dp(48), dp(64))
        }
        layoutParams = params

        val pill = TextView(this).apply {
            text = "VoxQuest"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(dp(16), dp(10), dp(16), dp(10))
            elevation = dp(6).toFloat()
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0D6E67"))
                cornerRadius = dp(24).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor("#34A89E"))
            }
        }

        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        var moved = false

        pill.setOnTouchListener { view, event ->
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
                    if (kotlin.math.abs(dx) > dp(4) || kotlin.math.abs(dy) > dp(4)) {
                        moved = true
                        val metrics = resources.displayMetrics
                        params.x = (initialX + dx).coerceIn(0, (metrics.widthPixels - view.width).coerceAtLeast(0))
                        params.y = PillGeometry.clampY(
                            initialY + dy,
                            view.height.coerceAtLeast(dp(44)),
                            metrics.heightPixels,
                            dp(36),
                            dp(56)
                        )
                        windowManager.updateViewLayout(pill, params)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        toggleDictation()
                    } else {
                        val metrics = resources.displayMetrics
                        params.x = PillGeometry.snapX(
                            params.x,
                            view.width.coerceAtLeast(dp(100)),
                            metrics.widthPixels,
                            dp(12)
                        )
                        params.y = PillGeometry.clampY(
                            params.y,
                            view.height.coerceAtLeast(dp(44)),
                            metrics.heightPixels,
                            dp(36),
                            dp(56)
                        )
                        windowManager.updateViewLayout(pill, params)
                        store.savePillPosition(params.x, params.y)
                    }
                    true
                }
                else -> false
            }
        }

        pillView = pill
        windowManager.addView(pill, params)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val pill = pillView ?: return
        val params = layoutParams ?: return
        val metrics = resources.displayMetrics
        params.x = PillGeometry.snapX(params.x, pill.width.coerceAtLeast(dp(100)), metrics.widthPixels, dp(12))
        params.y = PillGeometry.clampY(params.y, pill.height.coerceAtLeast(dp(44)), metrics.heightPixels, dp(36), dp(56))
        windowManager.updateViewLayout(pill, params)
        store.savePillPosition(params.x, params.y)
    }

    private fun toggleDictation() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            Toast.makeText(this, "Grant Microphone permission in VoxQuest first", Toast.LENGTH_SHORT).show()
            return
        }
        if (isListening) {
            speechRecognizer?.stopListening()
            isListening = false
            updatePillAppearance(false)
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            Toast.makeText(this, "Speech recognizer unavailable on this device", Toast.LENGTH_SHORT).show()
            return
        }

        speechRecognizer?.destroy()
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    pillView?.text = "Thinking..."
                }
                override fun onError(error: Int) {
                    isListening = false
                    updatePillAppearance(false)
                    if (error != SpeechRecognizer.ERROR_NO_MATCH && error != SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                        Toast.makeText(this@FloatingPillService, "Dictation error ($error)", Toast.LENGTH_SHORT).show()
                    }
                }
                override fun onResults(results: Bundle?) {
                    isListening = false
                    updatePillAppearance(false)
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!text.isNullOrBlank()) {
                        store.saveTranscript(text, "pill")
                        val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cb.setPrimaryClip(ClipData.newPlainText("VoxQuest", text))
                        Toast.makeText(this@FloatingPillService, "Saved & copied: $text", Toast.LENGTH_SHORT).show()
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
        speechRecognizer = null
        pillView?.let {
            if (it.isAttachedToWindow) {
                windowManager.removeView(it)
            }
        }
        pillView = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
