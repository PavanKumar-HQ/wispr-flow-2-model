package ai.voxquest.service

import ai.voxquest.data.VoxLocalStore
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

class VoxInputMethodService : InputMethodService() {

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
            setBackgroundColor(Color.parseColor("#071A19"))
            setPadding(dp(14), dp(14), dp(14), dp(18))
        }

        statusView = TextView(this).apply {
            text = "VoxQuest Voice Keyboard"
            textSize = 13f
            setTextColor(Color.parseColor("#94C5BF"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(10))
        }

        micButton = makeKeyButton("Tap to Dictate", "#0D6E67") {
            toggleDictation()
        }

        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(10), 0, 0)
        }

        val spaceBtn = makeKeyButton("Space", "#134E4A") {
            currentInputConnection?.commitText(" ", 1)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(0, 0, dp(4), 0)
            }
        }

        val backBtn = makeKeyButton("Backspace", "#1E293B") {
            currentInputConnection?.deleteSurroundingText(1, 0)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(dp(4), 0, dp(4), 0)
            }
        }

        val enterBtn = makeKeyButton("Enter", "#1E293B") {
            currentInputConnection?.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
            currentInputConnection?.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(dp(4), 0, 0, 0)
            }
        }

        val switchBtn = makeKeyButton("Switch Keyboard", "#0F172A") {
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
            statusView?.text = "Grant Microphone permission in VoxQuest app first"
            micButton?.text = "Open VoxQuest to Grant Mic"
        } else if (!isListening) {
            statusView?.text = "VoxQuest Voice Keyboard"
            micButton?.text = "Tap to Dictate"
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
            micButton?.text = "Tap to Dictate"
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
                    statusView?.text = "Listening..."
                }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    statusView?.text = "Transcribing..."
                }
                override fun onError(error: Int) {
                    isListening = false
                    micButton?.text = "Tap to Dictate"
                    statusView?.text = when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH -> "No speech detected — tap to retry"
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Timed out — tap to retry"
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Grant Microphone permission in VoxQuest"
                        else -> "Speech error ($error) — tap to retry"
                    }
                }
                override fun onResults(results: Bundle?) {
                    isListening = false
                    micButton?.text = "Tap to Dictate"
                    statusView?.text = "VoxQuest Voice Keyboard"
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!text.isNullOrBlank()) {
                        currentInputConnection?.commitText("$text ", 1)
                        store.saveTranscript(text, "keyboard")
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
        micButton?.text = "Stop Listening"
        speechRecognizer?.startListening(intent)
    }

    private fun stopAndReleaseRecognizer() {
        isListening = false
        speechRecognizer?.destroy()
        speechRecognizer = null
        micButton?.text = "Tap to Dictate"
        statusView?.text = "VoxQuest Voice Keyboard"
    }

    override fun onDestroy() {
        stopAndReleaseRecognizer()
        super.onDestroy()
    }

    private fun makeKeyButton(label: String, hexColor: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(hexColor))
                cornerRadius = dp(10).toFloat()
            }
            setOnClickListener { onClick() }
        }
    }
}
