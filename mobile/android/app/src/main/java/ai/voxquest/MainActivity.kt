package ai.voxquest

import ai.voxquest.data.EnhancementMode
import ai.voxquest.data.EnhancementMode
import ai.voxquest.data.VoxLocalStore
import ai.voxquest.data.VoxTranscriptFormatter
import ai.voxquest.ui.VoxBotState
import ai.voxquest.ui.VoxBotView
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
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    companion object {
        private const val BG_LINEN = "#DFDFD4"
        private const val CARD_LINEN = "#EAEAE2"
        private const val CARD_INNER = "#F3F3EC"
        private const val DARK_TEAL = "#07514C"
        private const val TERRACOTTA = "#DA6C4C"
        private const val CHARCOAL = "#212121"
        private const val MUTED_TEXT = "#5A6562"
        private const val BORDER_SOFT = "#C5C5B8"
    }

    private lateinit var store: VoxLocalStore
    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false
    private var isTranscribing = false
    private var currentMode = EnhancementMode.NATURAL
    private var lastRawTranscript = ""

    private lateinit var greetingText: TextView
    private lateinit var micStatusPill: TextView
    private lateinit var voxBotView: VoxBotView
    private lateinit var companionBubble: TextView
    private lateinit var transcriptBox: TextView
    private lateinit var modeChip: TextView
    private lateinit var pillContainer: LinearLayout
    private lateinit var pillDot: View
    private lateinit var pillLabel: TextView
    private lateinit var capsuleTray: LinearLayout
    private lateinit var historyContainer: LinearLayout
    private lateinit var backupFooterText: TextView
    private var trayExpanded = false

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = VoxLocalStore(this)

        if (!store.hasCompletedOnboarding()) {
            showFirstRunOnboarding()
        } else {
            showMainWorkspace()
        }
    }

    private fun showFirstRunOnboarding() {
        val wrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor(BG_LINEN))
            setPadding(dp(24), dp(32), dp(24), dp(32))
            alpha = 0f
            scaleX = 0.96f
            scaleY = 0.96f
        }

        val badge = TextView(this).apply {
            text = "VoxQuest"
            textSize = 32f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(DARK_TEAL))
            gravity = Gravity.CENTER
        }

        val tagline = TextView(this).apply {
            text = "Sovereign offline voice typing & workspace"
            textSize = 14f
            setTextColor(Color.parseColor(MUTED_TEXT))
            gravity = Gravity.CENTER
            setPadding(0, dp(6), 0, dp(28))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(22), dp(20), dp(22))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(CARD_LINEN))
                cornerRadius = dp(20).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor(DARK_TEAL))
            }
        }

        val prompt = TextView(this).apply {
            text = "Your name"
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(CHARCOAL))
            setPadding(0, 0, 0, dp(8))
        }

        val nameInput = EditText(this).apply {
            hint = "Enter your name"
            setHintTextColor(Color.parseColor(MUTED_TEXT))
            setTextColor(Color.parseColor(CHARCOAL))
            textSize = 15f
            setSingleLine(true)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(CARD_INNER))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor(BORDER_SOFT))
            }
        }

        val continueBtn = makeSolidButton("Continue to VoxQuest", DARK_TEAL, Color.WHITE) {
            val entered = nameInput.text?.toString()?.trim().orEmpty()
            if (entered.isEmpty()) {
                Toast.makeText(this, "Please enter your name", Toast.LENGTH_SHORT).show()
                return@makeSolidButton
            }
            store.setUserName(entered)
            showMainWorkspace()
        }

        card.addView(prompt)
        card.addView(nameInput)
        card.addView(spacerDp(14))
        card.addView(continueBtn)

        wrapper.addView(badge)
        wrapper.addView(tagline)
        wrapper.addView(card)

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
            .setDuration(350L)
            .start()
    }

    private fun showMainWorkspace() {
        val rootFrame = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor(BG_LINEN))
        }

        val scroll = ScrollView(this).apply {
            isFillViewport = true
        }

        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(110))
        }

        // 1. Top Header Bar (matches desktop top bar)
        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        greetingText = TextView(this).apply {
            text = "VoxQuest"
            textSize = 22f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(CHARCOAL))
        }

        val userSub = TextView(this).apply {
            text = "${store.getUserName()} • On-Device Workspace"
            textSize = 12f
            setTextColor(Color.parseColor(MUTED_TEXT))
        }

        titleCol.addView(greetingText)
        titleCol.addView(userSub)

        micStatusPill = TextView(this).apply {
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setOnClickListener {
                ActivityCompat.requestPermissions(this@MainActivity, arrayOf(Manifest.permission.RECORD_AUDIO), 101)
            }
        }

        val keyboardChip = makeHeaderChip("Keyboard") {
            showKeyboardSetupDialog()
        }

        val exportChip = makeHeaderChip("Export") {
            exportTranscripts()
        }

        headerRow.addView(titleCol)
        headerRow.addView(micStatusPill)
        headerRow.addView(horizontalSpacerDp(6))
        headerRow.addView(keyboardChip)
        headerRow.addView(horizontalSpacerDp(6))
        headerRow.addView(exportChip)

        // 1.5 Personal Companion Card (VoxBot + Speech Bubble — matches DesktopCompanion.tsx)
        val companionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(10), dp(14), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(CARD_LINEN))
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1).coerceAtLeast(1), Color.parseColor(BORDER_SOFT))
            }
        }

        voxBotView = VoxBotView(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(84), dp(84)).apply {
                setMargins(0, 0, dp(12), 0)
            }
            setOnClickListener { toggleDictation() }
        }

        val companionTextCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val companionTitle = TextView(this).apply {
            text = "VoxBot Companion"
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(DARK_TEAL))
        }

        companionBubble = TextView(this).apply {
            text = "Tap my core or the floating pill below to dictate with auto-caps & punctuation."
            textSize = 12f
            setTextColor(Color.parseColor(CHARCOAL))
            setPadding(0, dp(3), 0, 0)
        }

        companionTextCol.addView(companionTitle)
        companionTextCol.addView(companionBubble)
        companionRow.addView(voxBotView)
        companionRow.addView(companionTextCol)

        // 2. Main Transcript Card (Warm Linen Card with Dark Teal border + inline HUD actions)
        val transcriptCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(16), dp(16), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(CARD_LINEN))
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor(DARK_TEAL))
            }
        }

        val cardTopRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(10))
        }

        val cardLabel = TextView(this).apply {
            text = "ACTIVE TRANSCRIPT"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(DARK_TEAL))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        modeChip = makeActionChip("Mode: ${currentMode.label}", DARK_TEAL, Color.WHITE) {
            currentMode = currentMode.next()
            modeChip.text = "Mode: ${currentMode.label}"
            if (lastRawTranscript.isNotBlank()) {
                val updated = VoxTranscriptFormatter.format(lastRawTranscript, currentMode)
                transcriptBox.text = updated
            }
        }

        cardTopRow.addView(cardLabel)
        cardTopRow.addView(modeChip)

        transcriptBox = TextView(this).apply {
            val latest = store.getTranscripts().firstOrNull()?.text
            text = latest ?: "Tap the VoxQuest pill below to dictate. Capitalization and punctuation are applied automatically."
            textSize = 16f
            setLineSpacing(dp(4).toFloat(), 1f)
            setTextColor(Color.parseColor(CHARCOAL))
            setPadding(dp(14), dp(14), dp(14), dp(14))
            minHeight = dp(110)
            background = GradientDrawable().apply {
                setColor(Color.parseColor(CARD_INNER))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1).coerceAtLeast(1), Color.parseColor(BORDER_SOFT))
            }
        }

        // Inline HUD action bar (Restore, Copy, Clear — matches desktop FloatingPill actions)
        val hudRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            setPadding(0, dp(12), 0, 0)
        }

        val restoreChip = makeActionChip("Raw", CARD_INNER, Color.parseColor(CHARCOAL)) {
            if (lastRawTranscript.isNotBlank()) {
                transcriptBox.text = lastRawTranscript
                Toast.makeText(this, "Restored raw speech", Toast.LENGTH_SHORT).show()
            }
        }

        val copyChip = makeActionChip("Copy", DARK_TEAL, Color.WHITE) {
            val txt = transcriptBox.text?.toString().orEmpty()
            if (txt.isNotBlank()) {
                copyToClipboard(txt)
                Toast.makeText(this, "Copied to clipboard", Toast.LENGTH_SHORT).show()
            }
        }

        val clearChip = makeActionChip("Clear", CARD_INNER, Color.parseColor(TERRACOTTA)) {
            lastRawTranscript = ""
            transcriptBox.text = "Tap the VoxQuest pill below to dictate."
        }

        hudRow.addView(restoreChip)
        hudRow.addView(horizontalSpacerDp(8))
        hudRow.addView(clearChip)
        hudRow.addView(horizontalSpacerDp(8))
        hudRow.addView(copyChip)

        transcriptCard.addView(cardTopRow)
        transcriptCard.addView(transcriptBox)
        transcriptCard.addView(hudRow)

        // 3. Recent History Card
        val historyHeader = TextView(this).apply {
            text = "RECENT HISTORY"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(MUTED_TEXT))
            setPadding(dp(4), dp(18), 0, dp(8))
        }

        historyContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(CARD_LINEN))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1).coerceAtLeast(1), Color.parseColor(BORDER_SOFT))
            }
        }

        backupFooterText = TextView(this).apply {
            textSize = 11f
            setTextColor(Color.parseColor(MUTED_TEXT))
            gravity = Gravity.CENTER
            setPadding(0, dp(12), 0, 0)
        }

        content.addView(headerRow)
        content.addView(spacerDp(12))
        content.addView(companionRow)
        content.addView(spacerDp(12))
        content.addView(transcriptCard)
        content.addView(historyHeader)
        content.addView(historyContainer)
        content.addView(backupFooterText)

        scroll.addView(content)
        rootFrame.addView(scroll)

        // 4. Bottom Floating Capsule Pill + Expandable Tray (Desktop Locked UI Spec)
        val bottomDock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }

        capsuleTray = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            visibility = View.GONE
            setPadding(dp(10), dp(8), dp(10), dp(8))
            elevation = dp(8).toFloat()
            background = GradientDrawable().apply {
                setColor(Color.parseColor(CARD_LINEN))
                cornerRadius = dp(20).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor(DARK_TEAL))
            }
        }

        val trayMode = makeActionChip("Mode", DARK_TEAL, Color.WHITE) {
            currentMode = currentMode.next()
            modeChip.text = "Mode: ${currentMode.label}"
            if (lastRawTranscript.isNotBlank()) {
                transcriptBox.text = VoxTranscriptFormatter.format(lastRawTranscript, currentMode)
            }
            Toast.makeText(this, "Mode: ${currentMode.label}", Toast.LENGTH_SHORT).show()
        }
        val trayCopy = makeActionChip("Copy", DARK_TEAL, Color.WHITE) {
            val txt = transcriptBox.text?.toString().orEmpty()
            if (txt.isNotBlank()) {
                copyToClipboard(txt)
                Toast.makeText(this, "Copied", Toast.LENGTH_SHORT).show()
            }
        }
        val trayKb = makeActionChip("Keyboard", CARD_INNER, Color.parseColor(CHARCOAL)) {
            showKeyboardSetupDialog()
        }

        capsuleTray.addView(trayMode)
        capsuleTray.addView(horizontalSpacerDp(6))
        capsuleTray.addView(trayCopy)
        capsuleTray.addView(horizontalSpacerDp(6))
        capsuleTray.addView(trayKb)

        pillContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(18), dp(12), dp(16), dp(12))
            elevation = dp(10).toFloat()
            background = GradientDrawable().apply {
                setColor(Color.parseColor(BG_LINEN))
                cornerRadius = dp(32).toFloat()
                setStroke(dp(2), Color.parseColor(DARK_TEAL))
            }
            setOnClickListener { toggleDictation() }
        }

        pillDot = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(11), dp(11)).apply {
                setMargins(0, 0, dp(10), 0)
            }
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor(DARK_TEAL))
            }
        }

        pillLabel = TextView(this).apply {
            text = "Tap to Dictate"
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(CHARCOAL))
        }

        val trayToggle = TextView(this).apply {
            text = "Tools"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(DARK_TEAL))
            setPadding(dp(12), dp(4), dp(4), dp(4))
            setOnClickListener {
                trayExpanded = !trayExpanded
                capsuleTray.visibility = if (trayExpanded) View.VISIBLE else View.GONE
            }
        }

        pillContainer.addView(pillDot)
        pillContainer.addView(pillLabel)
        pillContainer.addView(trayToggle)

        bottomDock.addView(capsuleTray)
        bottomDock.addView(spacerDp(8))
        bottomDock.addView(pillContainer)

        val pillParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        ).apply {
            bottomMargin = dp(20)
        }
        rootFrame.addView(bottomDock, pillParams)

        setContentView(rootFrame)

        ViewCompat.setOnApplyWindowInsetsListener(rootFrame) { _, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            content.setPadding(
                dp(18) + sysBars.left,
                dp(18) + sysBars.top,
                dp(18) + sysBars.right,
                dp(135) + sysBars.bottom
            )
            pillParams.bottomMargin = dp(20) + sysBars.bottom
            bottomDock.layoutParams = pillParams
            insets
        }

        refreshStatus()
    }

    override fun onResume() {
        super.onResume()
        if (::micStatusPill.isInitialized) {
            refreshStatus()
        }
    }

    private fun refreshStatus() {
        val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        micStatusPill.text = if (hasMic) "Mic Ready" else "Allow Mic"
        micStatusPill.setTextColor(Color.WHITE)
        micStatusPill.background = GradientDrawable().apply {
            setColor(Color.parseColor(if (hasMic) DARK_TEAL else TERRACOTTA))
            cornerRadius = dp(14).toFloat()
        }

        updatePillVisual()

        historyContainer.removeAllViews()
        val items = store.getTranscripts()
        if (items.isEmpty()) {
            historyContainer.addView(
                TextView(this).apply {
                    text = "No saved transcripts yet. Tap the pill below to start."
                    textSize = 13f
                    setTextColor(Color.parseColor(MUTED_TEXT))
                }
            )
        } else {
            items.take(6).forEachIndexed { index, entry ->
                val row = TextView(this).apply {
                    text = "${entry.text}"
                    textSize = 13f
                    setTextColor(Color.parseColor(CHARCOAL))
                    setPadding(dp(8), dp(8), dp(8), dp(8))
                    setOnClickListener {
                        transcriptBox.text = entry.text
                        copyToClipboard(entry.text)
                        Toast.makeText(this@MainActivity, "Copied from history", Toast.LENGTH_SHORT).show()
                    }
                }
                historyContainer.addView(row)
                if (index < items.take(6).lastIndex) {
                    historyContainer.addView(
                        View(this).apply {
                            layoutParams = LinearLayout.LayoutParams(
                                LinearLayout.LayoutParams.MATCH_PARENT,
                                dp(1).coerceAtLeast(1)
                            )
                            setBackgroundColor(Color.parseColor(BORDER_SOFT))
                        }
                    )
                }
            }
        }

        val lastBackup = store.getLastBackupMs()
        backupFooterText.text = if (lastBackup > 0L) {
            val fmt = SimpleDateFormat("MMM d, HH:mm", Locale.getDefault())
            "Local auto-backup active • ${fmt.format(Date(lastBackup))}"
        } else {
            "100% On-Device Storage • Zero Cloud"
        }
    }

    private fun updatePillVisual() {
        val dotColor = when {
            isListening -> TERRACOTTA
            isTranscribing -> DARK_TEAL
            else -> DARK_TEAL
        }
        val borderColor = if (isListening) TERRACOTTA else DARK_TEAL
        pillDot.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.parseColor(dotColor))
        }
        pillContainer.background = GradientDrawable().apply {
            setColor(Color.parseColor(BG_LINEN))
            cornerRadius = dp(32).toFloat()
            setStroke(dp(2), Color.parseColor(borderColor))
        }
        pillLabel.text = when {
            isListening -> "Listening… Tap to Stop"
            isTranscribing -> "Formatting…"
            else -> "Tap to Dictate"
        }
        pillLabel.setTextColor(Color.parseColor(if (isListening) TERRACOTTA else CHARCOAL))

        if (::voxBotView.isInitialized) {
            voxBotView.botState = when {
                isListening -> VoxBotState.LISTENING
                isTranscribing -> VoxBotState.TRANSCRIBING
                else -> VoxBotState.IDLE
            }
            companionBubble.text = when {
                isListening -> "Listening closely… speak naturally."
                isTranscribing -> "Polishing capitalization & punctuation…"
                else -> "Tap my core or the floating pill below to dictate."
            }
        }
    }

    private fun toggleDictation() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 101)
            return
        }
        if (isListening) {
            isListening = false
            isTranscribing = true
            updatePillVisual()
            speechRecognizer?.stopListening()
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
                    isListening = true
                    isTranscribing = false
                    updatePillVisual()
                }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    isListening = false
                    isTranscribing = true
                    updatePillVisual()
                }
                override fun onError(error: Int) {
                    isListening = false
                    isTranscribing = false
                    updatePillVisual()
                    val msg = when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH -> "No speech detected"
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Listening timed out"
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission needed"
                        else -> "Speech error ($error)"
                    }
                    Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()
                }
                override fun onResults(results: Bundle?) {
                    isListening = false
                    isTranscribing = false
                    updatePillVisual()
                    val raw = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!raw.isNullOrBlank()) {
                        lastRawTranscript = raw
                        val formatted = VoxTranscriptFormatter.format(raw, currentMode)
                        transcriptBox.text = formatted
                        store.saveTranscript(formatted, "app")
                        copyToClipboard(formatted)
                        Toast.makeText(this@MainActivity, "Formatted & copied", Toast.LENGTH_SHORT).show()
                    }
                    refreshStatus()
                }
                override fun onPartialResults(partialResults: Bundle?) {
                    val partial = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!partial.isNullOrBlank()) {
                        transcriptBox.text = VoxTranscriptFormatter.format(partial, EnhancementMode.NATURAL)
                    }
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                putExtra("android.speech.extra.ENABLE_FORMATTING", "quality")
            }
        }
        isListening = true
        isTranscribing = false
        updatePillVisual()
        speechRecognizer?.startListening(intent)
    }

    private fun showKeyboardSetupDialog() {
        val items = arrayOf(
            "1. Enable VoxQuest Voice Keyboard",
            "2. Switch to VoxQuest Keyboard",
            "3. Invite Friends to VoxQuest"
        )
        AlertDialog.Builder(this)
            .setTitle("Type in Any App")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                    1 -> {
                        val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
                        imm.showInputMethodPicker()
                    }
                    2 -> {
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
                }
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun exportTranscripts() {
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
            if (backupFile != null) "Backup saved locally" else "Backup ready",
            Toast.LENGTH_SHORT
        ).show()
        startActivity(Intent.createChooser(shareIntent, "Export VoxQuest Backup"))
    }

    private fun copyToClipboard(txt: String) {
        val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cb.setPrimaryClip(ClipData.newPlainText("VoxQuest", txt))
    }

    override fun onDestroy() {
        speechRecognizer?.destroy()
        speechRecognizer = null
        super.onDestroy()
    }

    private fun makeHeaderChip(label: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(CHARCOAL))
            setPadding(dp(10), dp(5), dp(10), dp(5))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(CARD_LINEN))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1).coerceAtLeast(1), Color.parseColor(BORDER_SOFT))
            }
            setOnClickListener { onClick() }
        }
    }

    private fun makeActionChip(label: String, bgHex: String, textColor: Int, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(textColor)
            setPadding(dp(12), dp(7), dp(12), dp(7))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(bgHex))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1).coerceAtLeast(1), Color.parseColor(BORDER_SOFT))
            }
            setOnClickListener { onClick() }
        }
    }

    private fun makeSolidButton(label: String, hexBg: String, textColor: Int, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(textColor)
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(hexBg))
                cornerRadius = dp(14).toFloat()
            }
            setOnClickListener { onClick() }
        }
    }

    private fun spacerDp(dpHeight: Int): View = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(dpHeight))
    }

    private fun horizontalSpacerDp(dpWidth: Int): View = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(dp(dpWidth), 1)
    }
}
