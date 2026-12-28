package ai.voxquest

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false
    private lateinit var statusText: TextView
    private lateinit var transcriptBox: TextView
    private lateinit var dictateBtn: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#071A19"))
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 64, 48, 64)
        }

        val title = TextView(this).apply {
            text = "VoxQuest Mobile"
            textSize = 26f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#F5F2EB"))
        }

        val subtitle = TextView(this).apply {
            text = "Offline-first voice dictation & VoxQuest Voice Keyboard"
            textSize = 14f
            setTextColor(Color.parseColor("#94C5BF"))
            setPadding(0, 8, 0, 32)
        }

        statusText = TextView(this).apply {
            text = "Ready to dictate"
            textSize = 13f
            setTextColor(Color.parseColor("#34A89E"))
            setPadding(0, 0, 0, 16)
        }

        transcriptBox = TextView(this).apply {
            text = "Tap 'Dictate Now' to speak (auto-copies to clipboard), or enable the VoxQuest Voice Keyboard to dictate directly inside WhatsApp, Gmail, or Notes."
            textSize = 15f
            setTextColor(Color.parseColor("#F5F2EB"))
            setPadding(32, 32, 32, 32)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0C2826"))
                cornerRadius = 28f
                setStroke(2, Color.parseColor("#1D4E4A"))
            }
        }

        dictateBtn = makeButton("Dictate Now", "#0D6E67") {
            toggleDictation()
        }

        val copyBtn = makeButton("Copy Transcript", "#134E4A") {
            val txt = transcriptBox.text?.toString() ?: ""
            if (txt.isNotBlank()) {
                val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cb.setPrimaryClip(ClipData.newPlainText("VoxQuest", txt))
                Toast.makeText(this, "Copied to clipboard", Toast.LENGTH_SHORT).show()
            }
        }

        val micPermBtn = makeButton("1. Grant Microphone Permission", "#1E293B") {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 101)
        }

        val keyboardBtn = makeButton("2. Enable VoxQuest Voice Keyboard", "#1E293B") {
            startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
        }

        val pickKeyboardBtn = makeButton("3. Switch to VoxQuest Keyboard", "#1E293B") {
            val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
            imm.showInputMethodPicker()
        }

        container.addView(title)
        container.addView(subtitle)
        container.addView(statusText)
        container.addView(transcriptBox)
        container.addView(spacer(24))
        container.addView(dictateBtn)
        container.addView(spacer(16))
        container.addView(copyBtn)
        container.addView(spacer(32))
        container.addView(micPermBtn)
        container.addView(spacer(12))
        container.addView(keyboardBtn)
        container.addView(spacer(12))
        container.addView(pickKeyboardBtn)

        root.addView(container)
        setContentView(root)
        refreshStatus()
    }

    override fun onResume() {
        super.onResume()
        refreshStatus()
    }

    private fun refreshStatus() {
        val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        statusText.text = if (hasMic) "Mic: Ready • Voice Keyboard Ready" else "Mic permission needed"
    }

    private fun toggleDictation() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 101)
            return
        }
        if (isListening) {
            speechRecognizer?.stopListening()
            isListening = false
            dictateBtn.text = "Dictate Now"
            return
        }

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            Toast.makeText(this, "Speech recognition service unavailable on this device", Toast.LENGTH_LONG).show()
            return
        }

        speechRecognizer?.destroy()
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    statusText.text = "Listening..."
                }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    statusText.text = "Transcribing..."
                }
                override fun onError(error: Int) {
                    isListening = false
                    dictateBtn.text = "Dictate Now"
                    statusText.text = "Speech error ($error)"
                }
                override fun onResults(results: Bundle?) {
                    isListening = false
                    dictateBtn.text = "Dictate Now"
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!text.isNullOrBlank()) {
                        transcriptBox.text = text
                        val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cb.setPrimaryClip(ClipData.newPlainText("VoxQuest", text))
                        Toast.makeText(this@MainActivity, "Copied to clipboard", Toast.LENGTH_SHORT).show()
                    } else {
                        transcriptBox.text = "(no speech detected)"
                    }
                    refreshStatus()
                }
                override fun onPartialResults(partialResults: Bundle?) {
                    val partial = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!partial.isNullOrBlank()) {
                        transcriptBox.text = partial
                    }
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        }
        isListening = true
        dictateBtn.text = "Stop Listening"
        speechRecognizer?.startListening(intent)
    }

    override fun onDestroy() {
        speechRecognizer?.destroy()
        super.onDestroy()
    }

    private fun makeButton(label: String, hexBg: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 15f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(32, 28, 32, 28)
            background = GradientDrawable().apply {
                setColor(Color.parseColor(hexBg))
                cornerRadius = 24f
            }
            setOnClickListener { onClick() }
        }
    }

    private fun spacer(dpHeight: Int): android.view.View {
        return android.view.View(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dpHeight
            )
        }
    }
}
