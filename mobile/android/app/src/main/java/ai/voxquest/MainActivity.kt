package ai.voxquest

import ai.voxquest.data.VoxLocalStore
import ai.voxquest.service.FloatingPillService
import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var store: VoxLocalStore
    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false

    private lateinit var rootScroll: ScrollView
    private lateinit var greetingText: TextView
    private lateinit var statusText: TextView
    private lateinit var transcriptBox: TextView
    private lateinit var dictateBtn: Button
    private lateinit var pillBtn: Button
    private lateinit var historySummaryText: TextView
    private lateinit var backupStatusText: TextView

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = VoxLocalStore(this)

        if (!store.hasCompletedOnboarding()) {
            showFirstRunOnboarding()
        } else {
            showMainCompanion()
        }
    }

    private fun showFirstRunOnboarding() {
        val wrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#071A19"))
            setPadding(dp(24), dp(32), dp(24), dp(32))
            alpha = 0f
            scaleX = 0.94f
            scaleY = 0.94f
        }

        val badge = TextView(this).apply {
            text = "VoxQuest"
            textSize = 32f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#34A89E"))
            gravity = Gravity.CENTER
        }

        val tagline = TextView(this).apply {
            text = "Offline-first voice dictation & floating companion"
            textSize = 14f
            setTextColor(Color.parseColor("#94C5BF"))
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(28))
        }

        val prompt = TextView(this).apply {
            text = "What should VoxQuest call you?"
            textSize = 16f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#F5F2EB"))
            setPadding(0, 0, 0, dp(10))
        }

        val nameInput = EditText(this).apply {
            hint = "Enter your name"
            setHintTextColor(Color.parseColor("#64748B"))
            setTextColor(Color.parseColor("#F5F2EB"))
            textSize = 16f
            setSingleLine(true)
            setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0C2826"))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor("#1D4E4A"))
            }
        }

        val continueBtn = makeButton("Continue to VoxQuest", "#0D6E67") {
            val entered = nameInput.text?.toString()?.trim().orEmpty()
            if (entered.isEmpty()) {
                Toast.makeText(this, "Please enter your name", Toast.LENGTH_SHORT).show()
                return@makeButton
            }
            store.setUserName(entered)
            showMainCompanion()
        }

        wrapper.addView(badge)
        wrapper.addView(tagline)
        wrapper.addView(prompt)
        wrapper.addView(nameInput)
        wrapper.addView(spacerDp(18))
        wrapper.addView(continueBtn)

        setContentView(wrapper)
        ViewCompat.setOnApplyWindowInsetsListener(wrapper) { view, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(
                dp(24) + sysBars.left,
                dp(32) + sysBars.top,
                dp(24) + sysBars.right,
                dp(32) + sysBars.bottom
            )
            insets
        }

        wrapper.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(420L)
            .start()
    }

    private fun showMainCompanion() {
        rootScroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#071A19"))
            isFillViewport = true
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(28))
        }

        greetingText = TextView(this).apply {
            text = "Welcome back, ${store.getUserName()}"
            textSize = 24f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#F5F2EB"))
        }

        val subtitle = TextView(this).apply {
            text = "VoxQuest Mobile • Local storage & auto-backup active"
            textSize = 13f
            setTextColor(Color.parseColor("#94C5BF"))
            setPadding(0, dp(4), 0, dp(16))
        }

        statusText = TextView(this).apply {
            text = "Ready to dictate"
            textSize = 13f
            setTextColor(Color.parseColor("#34A89E"))
            setPadding(0, 0, 0, dp(10))
        }

        transcriptBox = TextView(this).apply {
            text = store.getTranscripts().firstOrNull()?.text
                ?: "Tap 'Dictate Now' to speak, or summon the Floating Pill to dictate over any app."
            textSize = 15f
            setTextColor(Color.parseColor("#F5F2EB"))
            setPadding(dp(16), dp(16), dp(16), dp(16))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0C2826"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor("#1D4E4A"))
            }
        }

        dictateBtn = makeButton("Dictate Now", "#0D6E67") {
            toggleDictation()
        }

        pillBtn = makeButton("Summon Floating Pill", "#0F766E") {
            toggleFloatingPill()
        }

        val copyBtn = makeButton("Copy Latest Transcript", "#134E4A") {
            val txt = transcriptBox.text?.toString().orEmpty()
            if (txt.isNotBlank()) {
                val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cb.setPrimaryClip(ClipData.newPlainText("VoxQuest", txt))
                Toast.makeText(this, "Copied to clipboard", Toast.LENGTH_SHORT).show()
            }
        }

        historySummaryText = TextView(this).apply {
            textSize = 13f
            setTextColor(Color.parseColor("#CBD5E1"))
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0A2220"))
                cornerRadius = dp(12).toFloat()
            }
        }

        backupStatusText = TextView(this).apply {
            textSize = 12f
            setTextColor(Color.parseColor("#94C5BF"))
            setPadding(0, dp(8), 0, dp(8))
        }

        val backupBtn = makeButton("Backup / Export Transcripts (JSON)", "#1E293B") {
            val backupFile = store.writeAutoBackup()
            val payload = store.exportBackupJson()
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "application/json"
                putExtra(Intent.EXTRA_SUBJECT, "VoxQuest Local Backup")
                putExtra(Intent.EXTRA_TEXT, payload)
            }
            refreshStatus()
            Toast.makeText(
                this,
                if (backupFile != null) "Auto-backup saved locally" else "Backup ready to share",
                Toast.LENGTH_SHORT
            ).show()
            startActivity(Intent.createChooser(shareIntent, "Export VoxQuest Backup"))
        }

        val inviteBtn = makeButton("Invite Friends to VoxQuest", "#1E3A8A") {
            val inviteIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, "Try VoxQuest — Offline Voice Dictation")
                putExtra(
                    Intent.EXTRA_TEXT,
                    "Try VoxQuest for fast offline-first voice typing on Android, macOS, Windows, and Linux: https://github.com/PavanKumar-HQ/wispr-flow-2-model/releases"
                )
            }
            startActivity(Intent.createChooser(inviteIntent, "Invite via"))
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

        container.addView(greetingText)
        container.addView(subtitle)
        container.addView(statusText)
        container.addView(transcriptBox)
        container.addView(spacerDp(14))
        container.addView(dictateBtn)
        container.addView(spacerDp(10))
        container.addView(pillBtn)
        container.addView(spacerDp(10))
        container.addView(copyBtn)
        container.addView(spacerDp(16))
        container.addView(historySummaryText)
        container.addView(backupStatusText)
        container.addView(backupBtn)
        container.addView(spacerDp(10))
        container.addView(inviteBtn)
        container.addView(spacerDp(20))
        container.addView(micPermBtn)
        container.addView(spacerDp(10))
        container.addView(keyboardBtn)
        container.addView(spacerDp(10))
        container.addView(pickKeyboardBtn)

        rootScroll.addView(container)
        setContentView(rootScroll)

        ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(
                dp(20) + sysBars.left,
                dp(20) + sysBars.top,
                dp(20) + sysBars.right,
                dp(24) + sysBars.bottom
            )
            insets
        }

        refreshStatus()
    }

    override fun onResume() {
        super.onResume()
        if (::statusText.isInitialized) {
            refreshStatus()
        }
    }

    private fun refreshStatus() {
        val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val hasOverlay = Settings.canDrawOverlays(this)
        statusText.text = buildString {
            append(if (hasMic) "Mic: Ready" else "Mic: Permission needed")
            append(" • ")
            append(if (hasOverlay) "Pill: Permitted" else "Pill: Overlay permission needed")
        }
        pillBtn.text = if (FloatingPillService.isRunning) "Hide Floating Pill" else "Summon Floating Pill"

        val items = store.getTranscripts()
        historySummaryText.text = if (items.isEmpty()) {
            "Saved Transcripts (0): Your local history will appear here."
        } else {
            val preview = items.take(3).joinToString("\n") { "• [${it.source}] ${it.text}" }
            "Saved Transcripts (${items.size}):\n$preview"
        }

        val lastBackup = store.getLastBackupMs()
        backupStatusText.text = if (lastBackup > 0L) {
            val fmt = SimpleDateFormat("MMM d, HH:mm:ss", Locale.getDefault())
            "Last local auto-backup: ${fmt.format(Date(lastBackup))}"
        } else {
            "Local auto-backup runs automatically on every dictation"
        }
    }

    private fun toggleFloatingPill() {
        if (FloatingPillService.isRunning) {
            stopService(Intent(this, FloatingPillService::class.java))
            refreshStatus()
            return
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 101)
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 102)
            return
        }
        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(this, "Allow 'Display over other apps' for VoxQuest Pill", Toast.LENGTH_LONG).show()
            startActivity(
                Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                )
            )
            return
        }
        val intent = Intent(this, FloatingPillService::class.java)
        ContextCompat.startForegroundService(this, intent)
        pillBtn.postDelayed({ refreshStatus() }, 250)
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
                        store.saveTranscript(text, "app")
                        val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cb.setPrimaryClip(ClipData.newPlainText("VoxQuest", text))
                        Toast.makeText(this@MainActivity, "Saved & copied to clipboard", Toast.LENGTH_SHORT).show()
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
        speechRecognizer = null
        super.onDestroy()
    }

    private fun makeButton(label: String, hexBg: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(hexBg))
                cornerRadius = dp(12).toFloat()
            }
            setOnClickListener { onClick() }
        }
    }

    private fun spacerDp(dpHeight: Int): View {
        return View(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(dpHeight)
            )
        }
    }
}
