package space.quiet.arprobe

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.os.Build
import android.provider.Settings
import android.view.View
import android.widget.LinearLayout

/** Same six primary stars, two branches and reveal order as pair-sky.js. */
internal class PairSky(context: Context) : View(context) {
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG)
    private val x = FloatArray(8)
    private val y = FloatArray(8)
    private val from = intArrayOf(0, 1, 2, 3, 4, 1, 4)
    private var shown = ""
    private var progress = 1f
    private var reveal: ValueAnimator? = null

    init {
        visibility = GONE
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, (144 * resources.displayMetrics.density).toInt(),
        )
    }

    fun showDigits(digits: String) {
        if (shown == digits) return
        reveal?.cancel()
        shown = digits
        if (digits.length != 6 || !digits.all { it in '0'..'9' }) {
            visibility = GONE
            return
        }
        for (i in 0..5) {
            x[i] = 25f + 54f*i
            y[i] = 27f + 10f*((digits[i].digitToInt() + i*(3 + digits[0].digitToInt())) % 10)
        }
        for (i in 6..7) {
            val parent = if (i == 6) 1 else 4
            x[i] = x[parent] + if (i == 6) 24f else -24f
            y[i] = y[parent] + if (y[parent] < 72f) 44f else -44f
        }
        visibility = VISIBLE
        val animate = if (Build.VERSION.SDK_INT >= 26) ValueAnimator.areAnimatorsEnabled()
            else Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0
        progress = if (animate) 0f else 1f
        invalidate()
        if (animate) reveal = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 900
            interpolator = android.view.animation.LinearInterpolator()
            addUpdateListener { progress = it.animatedFraction; invalidate() }
            start()
        }
    }

    override fun onDetachedFromWindow() {
        reveal?.cancel()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val scale = minOf(width / 320f, height / 144f)
        canvas.save()
        canvas.translate((width - scale*320f)/2, (height - scale*144f)/2)
        canvas.scale(scale, scale)
        ink.strokeWidth = 1.2f
        ink.color = 0xAB91BCD5.toInt()
        for (i in from.indices) {
            val a = from[i]
            val b = i+1
            val p = (progress*8-i).coerceIn(0f, 1f)
            canvas.drawLine(x[a], y[a], x[a]+(x[b]-x[a])*p, y[a]+(y[b]-y[a])*p, ink)
        }
        for (i in x.indices) {
            val fade = (progress*9-i).coerceIn(0f, 1f)
            val r = if (i >= 6) .62f else 1f
            ink.color = if (i == 0 || i == 5) 0xFFFFDD94.toInt() else 0xFFCBEFFF.toInt()
            ink.alpha = (fade*15).toInt()
            canvas.drawCircle(x[i], y[i], r*13, ink)
            ink.alpha = (fade*31).toInt()
            canvas.drawCircle(x[i], y[i], r*8, ink)
            ink.alpha = (fade*255).toInt()
            canvas.drawCircle(x[i], y[i], r*3.6f, ink)
        }
        canvas.restore()
    }
}
