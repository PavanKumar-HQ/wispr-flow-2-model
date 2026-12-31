package ai.voxquest.ui

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.animation.AccelerateDecelerateInterpolator
import kotlin.math.sin

enum class VoxBotState {
    IDLE,
    LISTENING,
    TRANSCRIBING,
    SUCCESS
}

/**
 * Native Android VoxBot Personal Companion matching Desktop VoxBotFullBody.tsx:
 * - Warm Linen / Charcoal articulated chassis with Dark Teal visor
 * - Glowing expressive eyes (#FFD07B idle, #FFE6A8 listening, #FFD27D transcribing) with natural blink
 * - Tappable glowing chest core (#34A89E ready, #DA6C4C listening, #DDA44D transcribing)
 */
class VoxBotView(context: Context) : View(context) {

    var botState: VoxBotState = VoxBotState.IDLE
        set(value) {
            field = value
            invalidate()
        }

    private var bobPhase = 0f
    private var isBlinking = false
    private val blinkHandler = Handler(Looper.getMainLooper())
    private val blinkRunnable = object : Runnable {
        override fun run() {
            isBlinking = true
            invalidate()
            blinkHandler.postDelayed({
                isBlinking = false
                invalidate()
                blinkHandler.postDelayed(this, 3200L)
            }, 140L)
        }
    }

    private val bobAnimator = ValueAnimator.ofFloat(0f, (2f * Math.PI).toFloat()).apply {
        duration = 2600L
        repeatCount = ValueAnimator.INFINITE
        interpolator = AccelerateDecelerateInterpolator()
        addUpdateListener {
            bobPhase = it.animatedValue as Float
            invalidate()
        }
    }

    private val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = Color.parseColor("#07514C")
    }
    private val visorPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.parseColor("#0F2422")
    }
    private val eyePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val corePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

    private val rect = RectF()
    private val hatPath = Path()

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        bobAnimator.start()
        blinkHandler.postDelayed(blinkRunnable, 2000L)
    }

    override fun onDetachedFromWindow() {
        bobAnimator.cancel()
        blinkHandler.removeCallbacksAndMessages(null)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val unit = minOf(w, h) / 120f
        val cx = w / 2f
        val bobAmplitude = when (botState) {
            VoxBotState.LISTENING -> 4.2f * unit
            VoxBotState.TRANSCRIBING -> 2.8f * unit
            VoxBotState.SUCCESS -> 5.0f * unit
            VoxBotState.IDLE -> 2.2f * unit
        }
        val bobY = sin(bobPhase.toDouble()).toFloat() * bobAmplitude

        val coreColor = when (botState) {
            VoxBotState.LISTENING -> Color.parseColor("#DA6C4C")
            VoxBotState.TRANSCRIBING -> Color.parseColor("#DDA44D")
            VoxBotState.SUCCESS -> Color.parseColor("#2CE6D3")
            VoxBotState.IDLE -> Color.parseColor("#34A89E")
        }

        val eyeColor = when (botState) {
            VoxBotState.LISTENING -> Color.parseColor("#FFE6A8")
            VoxBotState.TRANSCRIBING -> Color.parseColor("#FFD27D")
            VoxBotState.SUCCESS -> Color.parseColor("#7DF9EC")
            VoxBotState.IDLE -> Color.parseColor("#FFD07B")
        }

        canvas.save()
        canvas.translate(0f, bobY)

        // Subtle shadow at base
        glowPaint.color = Color.argb(38, 7, 81, 76)
        rect.set(cx - 24f * unit, 106f * unit - bobY * 0.5f, cx + 24f * unit, 114f * unit - bobY * 0.5f)
        canvas.drawOval(rect, glowPaint)

        // Antenna stem & glowing tip
        strokePaint.strokeWidth = 3f * unit
        canvas.drawLine(cx, 12f * unit, cx, 22f * unit, strokePaint)
        corePaint.color = coreColor
        canvas.drawCircle(cx, 10f * unit, 4.2f * unit, corePaint)

        // Head shell (Warm Linen Cream #EAEAE2 with Dark Teal outline)
        bodyPaint.color = Color.parseColor("#EAEAE2")
        strokePaint.strokeWidth = 2.4f * unit
        rect.set(cx - 28f * unit, 21f * unit, cx + 28f * unit, 57f * unit)
        canvas.drawRoundRect(rect, 15f * unit, 15f * unit, bodyPaint)
        canvas.drawRoundRect(rect, 15f * unit, 15f * unit, strokePaint)

        // Visor
        rect.set(cx - 21f * unit, 27f * unit, cx + 21f * unit, 50f * unit)
        canvas.drawRoundRect(rect, 10f * unit, 10f * unit, visorPaint)

        // Expressive Eyes
        eyePaint.color = eyeColor
        val eyeH = if (isBlinking) 1.5f * unit else 6.5f * unit
        val eyeY = 38.5f * unit
        rect.set(cx - 12f * unit, eyeY - eyeH, cx - 5f * unit, eyeY + eyeH)
        canvas.drawRoundRect(rect, 3.5f * unit, 3.5f * unit, eyePaint)
        rect.set(cx + 5f * unit, eyeY - eyeH, cx + 12f * unit, eyeY + eyeH)
        canvas.drawRoundRect(rect, 3.5f * unit, 3.5f * unit, eyePaint)

        // Arms (animated slightly with bobPhase)
        val armSwing = sin((bobPhase + 1.1f).toDouble()).toFloat() * 3.5f * unit
        bodyPaint.color = Color.parseColor("#D5D5C8")
        // Left arm
        rect.set(cx - 34f * unit, 62f * unit + armSwing, cx - 23f * unit, 86f * unit + armSwing)
        canvas.drawRoundRect(rect, 5.5f * unit, 5.5f * unit, bodyPaint)
        canvas.drawRoundRect(rect, 5.5f * unit, 5.5f * unit, strokePaint)
        // Right arm
        rect.set(cx + 23f * unit, 62f * unit - armSwing, cx + 34f * unit, 86f * unit - armSwing)
        canvas.drawRoundRect(rect, 5.5f * unit, 5.5f * unit, bodyPaint)
        canvas.drawRoundRect(rect, 5.5f * unit, 5.5f * unit, strokePaint)

        // Torso
        bodyPaint.color = Color.parseColor("#EAEAE2")
        rect.set(cx - 21f * unit, 59f * unit, cx + 21f * unit, 92f * unit)
        canvas.drawRoundRect(rect, 12f * unit, 12f * unit, bodyPaint)
        canvas.drawRoundRect(rect, 12f * unit, 12f * unit, strokePaint)

        // Glowing Chest Core (Tap Target)
        glowPaint.color = Color.argb(65, Color.red(coreColor), Color.green(coreColor), Color.blue(coreColor))
        canvas.drawCircle(cx, 75.5f * unit, 12.5f * unit, glowPaint)
        corePaint.color = coreColor
        canvas.drawCircle(cx, 75.5f * unit, 8.2f * unit, corePaint)

        // Feet / Legs
        bodyPaint.color = Color.parseColor("#07514C")
        rect.set(cx - 14f * unit, 92f * unit, cx - 4f * unit, 104f * unit)
        canvas.drawRoundRect(rect, 4f * unit, 4f * unit, bodyPaint)
        rect.set(cx + 4f * unit, 92f * unit, cx + 14f * unit, 104f * unit)
        canvas.drawRoundRect(rect, 4f * unit, 4f * unit, bodyPaint)

        // Seasonal Holiday Hat & Particles (synced with Desktop: Dec 20-31 Christmas, Jan 1-3 New Year)
        val season = getActiveHolidaySeason()
        if (season == HolidaySeason.CHRISTMAS) {
            // Red Santa hat tilted slightly on head
            bodyPaint.color = Color.parseColor("#C92222")
            hatPath.reset()
            hatPath.moveTo(cx - 16f * unit, 22f * unit)
            hatPath.lineTo(cx + 6f * unit, 2f * unit)
            hatPath.lineTo(cx + 18f * unit, 22f * unit)
            hatPath.close()
            canvas.drawPath(hatPath, bodyPaint)

            // White fur trim & pom-pom
            bodyPaint.color = Color.WHITE
            rect.set(cx - 19f * unit, 19f * unit, cx + 19f * unit, 25f * unit)
            canvas.drawRoundRect(rect, 3f * unit, 3f * unit, bodyPaint)
            canvas.drawCircle(cx + 6f * unit, 2.5f * unit, 3.6f * unit, bodyPaint)
        } else if (season == HolidaySeason.NEW_YEAR) {
            // Teal & Gold New Year party cone hat
            bodyPaint.color = Color.parseColor("#0D6E67")
            hatPath.reset()
            hatPath.moveTo(cx - 14f * unit, 22f * unit)
            hatPath.lineTo(cx, 1.5f * unit)
            hatPath.lineTo(cx + 14f * unit, 22f * unit)
            hatPath.close()
            canvas.drawPath(hatPath, bodyPaint)

            strokePaint.color = Color.parseColor("#DDA44D")
            strokePaint.strokeWidth = 1.6f * unit
            canvas.drawPath(hatPath, strokePaint)
            canvas.drawLine(cx - 7f * unit, 12f * unit, cx + 7f * unit, 12f * unit, strokePaint)
            canvas.drawLine(cx - 10.5f * unit, 17f * unit, cx + 10.5f * unit, 17f * unit, strokePaint)
            strokePaint.color = Color.parseColor("#07514C")

            // Gold pom-pom
            bodyPaint.color = Color.parseColor("#FBBF24")
            canvas.drawCircle(cx, 1.8f * unit, 3.2f * unit, bodyPaint)

            // Subtle animated New Year confetti sparkles around VoxBot
            val confettiColors = intArrayOf(
                Color.parseColor("#FBBF24"),
                Color.parseColor("#34A89E"),
                Color.parseColor("#DDA44D")
            )
            for (i in 0 until 6) {
                val angle = bobPhase + i * 1.05f
                val px = cx + sin(angle.toDouble()).toFloat() * (36f + (i % 2) * 8f) * unit
                val py = (18f + ((i * 17f + bobPhase * 12f) % 85f)) * unit
                bodyPaint.color = confettiColors[i % confettiColors.size]
                canvas.drawCircle(px, py, 2.0f * unit, bodyPaint)
            }
        }

        canvas.restore()
    }
}
