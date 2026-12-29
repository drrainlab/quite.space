package space.quiet.arprobe

import android.Manifest
import android.content.pm.PackageManager
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import space.quiet.quietcore.Quietcore
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Before the first unlock there is no web UI, or node, to listen for us. */
internal class PairMicrophone(private val activity: ComponentActivity) {
    private var capture: AudioCaptureSession? = null
    private var active: Button? = null
    private var level: ProgressBar? = null
    private var onPermission: ((Boolean) -> Unit)? = null
    private val permission = activity.registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        val resume = onPermission
        onPermission = null
        resume?.invoke(granted)
    }

    fun stop() {
        onPermission = null
        active?.text = "Listen for pairing code"
        active = null
        level?.visibility = View.GONE
        level = null
        capture?.cancel()
        capture = null
    }

    fun attach(panel: LinearLayout, note: TextView, onCode: (String) -> Unit): Button {
        val meter = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            visibility = View.GONE
            progressTintList = android.content.res.ColorStateList.valueOf(SpaceLook.STAR)
            max = 100
        }
        panel.addView(meter)
        val button = SpaceLook.plain(activity, "Listen for pairing code")
        panel.addView(button)
        button.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) {}
            override fun onViewDetachedFromWindow(v: View) { if (active === v) stop() }
        })
        button.setOnClickListener {
            if (active != null) {
                stop()
                note.text = "Stopped listening."
                return@setOnClickListener
            }
            active = button
            level = meter
            if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                listen(button, meter, note, onCode)
            } else {
                onPermission = { granted ->
                    if (granted) listen(button, meter, note, onCode)
                    else {
                        stop()
                        note.text = "Microphone permission denied. Paste the code instead."
                    }
                }
                permission.launch(Manifest.permission.RECORD_AUDIO)
            }
        }
        return button
    }

    private fun listen(button: Button, meter: ProgressBar, note: TextView, onCode: (String) -> Unit) {
        val decoder = Quietcore.newPairListener()
        var received = false
        var partial = ""
        var loudest = 0
        lateinit var session: AudioCaptureSession
        session = AudioCaptureSession(30_000, { peak ->
            loudest = maxOf(peak, loudest)
            button.post {
                if (capture === session) {
                    meter.progress = (100 * kotlin.math.sqrt(peak / 12000.0)).toInt().coerceIn(0, 100)
                }
            }
        }, {
            button.post {
                if (capture === session) {
                    stop()
                    note.text = when {
                        loudest < 24 -> "The microphone was quiet. Check input and volume."
                        partial.isEmpty() -> "Sound heard, but no pairing signal. Move closer and replay."
                        else -> "Signal incomplete. Listen again and replay the whole sound."
                    }
                }
            }
        }) { samples, size ->
            if (!received) {
                val pcm = ByteBuffer.allocate(size * 2).order(ByteOrder.LITTLE_ENDIAN)
                pcm.asShortBuffer().put(samples, 0, size)
                val code = decoder.push(pcm.array())
                if (!code.isNullOrEmpty()) {
                    received = true
                    button.post {
                        if (capture === session) {
                            stop()
                            onCode(code)
                        }
                    }
                } else {
                    val progress = decoder.progress()
                    if (progress.isNotEmpty() && progress != partial) {
                        partial = progress
                        button.post {
                            if (capture === session) {
                                note.text = if (progress == "signal") "Pairing signal detected…"
                                    else "Receiving code: $progress. Replay if it stops here."
                            }
                        }
                    }
                }
            }
        }
        capture = session
        if (session.start()) {
            meter.progress = 0
            meter.visibility = View.VISIBLE
            button.text = "Stop listening"
            note.text = "Listening… play the code on the other device."
        } else {
            stop()
            note.text = "Microphone unavailable. Paste the code instead."
        }
    }
}
