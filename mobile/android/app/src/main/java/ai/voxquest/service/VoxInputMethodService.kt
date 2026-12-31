package ai.voxquest.service

import ai.voxquest.data.EnhancementMode
import ai.voxquest.data.VoxLocalStore
import ai.voxquest.data.VoxTranscriptFormatter
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import java.util.Locale

class VoxInputMethodService : InputMethodService() {

    companion object {
        private const val BG_LINEN = "#DFDFD4"
        private const val KEY_LINEN = "#EAEAE2"
        private const val DARK_TEAL = "#07514C"
        private const val TERRACOTTA = "#DA6C4C"
        private const val CHARCOAL = "#212121"
        private const val MUTED_TEXT = "#5A6562"
        private const val BORDER_SOFT = "#C5C5B8"
    }

    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false
    private var micButton: Button? = null
    private var statusView: TextView? = null
    private lateinit var store: VoxLocalStore

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    override fun onCreate() {
        super.onCreate()
        store = VoxLocalStore(this)
    }

    override fun onCreateInputView(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor(BG_LINEN))
            setPadding(dp(14), dp(12), dp(14), dp(18))
        }

        statusView = TextView(this).apply {
            text = "VoxQuest Voice Keyboard"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(MUTED_TEXT))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(10))
        }

        micButton = makeKeyButton("Tap to Dictate", DARK_TEAL, Color.WHITE) {
            toggleDictation()
        }

        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(10), 0, 0)
        }

        val spaceBtn = makeKeyButton("Space", KEY_LINEN, Color.parseColor(CHARCOAL)) {
            currentInputConnection?.commitText(" ", 1)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.3f).apply {
                setMargins(0, 0, dp(6), 0)
            }
        }

        val backBtn = makeKeyButton("Backspace", KEY_LINEN, Color.parseColor(CHARCOAL)) {
            currentInputConnection?.deleteSurroundingText(1, 0)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(0, 0, dp(6), 0)
            }
        }

        val enterBtn = makeKeyButton("Enter", DARK_TEAL, Color.WHITE) {
            currentInputConnection?.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
            currentInputConnection?.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val switchBtn = makeKeyButton("Switch Keyboard", KEY_LINEN, Color.parseColor(MUTED_TEXT)) {
            val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
            imm.showInputMethodPicker()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                setMargins(0, dp(8), 0, 0)
            }
        }

        actionRow.addView(spaceBtn)
        actionRow.addView(backBtn)
        actionRow.addView(enterBtn)

        root.addView(statusView)
        root.addView(micButton)
        root.addView(actionRow)
        root.addView(switchBtn)
        return root
    }

    override fun onFinishInput() {
        super.onFinishInput()
        stopAndReleaseRecognizer()
    }

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) {
            statusView?.text = "Grant Microphone in VoxQuest app first"
            micButton?.text = "Open VoxQuest to Allow Mic"
        } else if (!isListening) {
            statusView?.text = "VoxQuest Voice Keyboard"
            setMicButtonAppearance(false)
        }
    }

    private fun setMicButtonAppearance(listening: Boolean) {
        val bg = if (listening) TERRACOTTA else DARK_TEAL
        micButton?.text = if (listening) "Listening… Tap to Stop" else "Tap to Dictate"
        micButton?.background = GradientDrawable().apply {
            setColor(Color.parseColor(bg))
            cornerRadius = dp(24).toFloat()
        }
    }

    private fun toggleDictation() {
        val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) {
            packageManager.getLaunchIntentForPackage(packageName)?.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(this)
            }
            return
        }

        if (isListening) {
            speechRecognizer?.stopListening()
            isListening = false
            setMicButtonAppearance(false)
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            statusView?.text = "Speech recognizer unavailable on this device"
            return
        }

        speechRecognizer?.destroy()
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    statusView?.text = "Listening…"
                }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    statusView?.text = "Formatting…"
                }
                override fun onError(error: Int) {
                    isListening = false
                    setMicButtonAppearance(false)
                    statusView?.text = when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH -> "No speech detected — tap to retry"
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Timed out — tap to retry"
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Grant Microphone in VoxQuest"
                        else -> "Speech error ($error) — tap to retry"
                    }
                }
                override fun onResults(results: Bundle?) {
                    isListening = false
                    setMicButtonAppearance(false)
                    statusView?.text = "VoxQuest Voice Keyboard"
                    val raw = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!raw.isNullOrBlank()) {
                        val formatted = VoxTranscriptFormatter.format(raw, EnhancementMode.NATURAL)
                        currentInputConnection?.commitText("$formatted ", 1)
                        store.saveTranscript(formatted, "keyboard")
                    }
                }
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                putExtra("android.speech.extra.ENABLE_FORMATTING", "quality")
            }
        }
        isListening = true
        setMicButtonAppearance(true)
        speechRecognizer?.startListening(intent)
    }

    private fun stopAndReleaseRecognizer() {
        isListening = false
        speechRecognizer?.destroy()
        speechRecognizer = null
        setMicButtonAppearance(false)
        statusView?.text = "VoxQuest Voice Keyboard"
    }

    override fun onDestroy() {
        stopAndReleaseRecognizer()
        super.onDestroy()
    }

    private fun makeKeyButton(label: String, hexColor: String, textColor: Int, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setTextColor(textColor)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(hexColor))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1).coerceAtLeast(1), Color.parseColor(BORDER_SOFT))
            }
            setOnClickListener { onClick() }
        }
    }
}
