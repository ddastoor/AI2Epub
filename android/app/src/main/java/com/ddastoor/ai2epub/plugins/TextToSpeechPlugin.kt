package com.ddastoor.ai2epub.plugins

import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.Locale
import java.util.UUID

@CapacitorPlugin(name = "TextToSpeech")
class TextToSpeechPlugin : Plugin(), TextToSpeech.OnInitListener {

    private var tts: TextToSpeech? = null
    private var isInitialized = false
    private var initSuccess = false
    private var pendingSpeak: (() -> Unit)? = null
    private var lastUtteranceId: String? = null

    private fun ensureInitialized(onReady: () -> Unit) {
        if (isInitialized) {
            onReady()
            return
        }
        pendingSpeak = onReady
        if (tts == null) {
            tts = TextToSpeech(context.applicationContext, this)
        }
    }

    override fun onInit(status: Int) {
        isInitialized = true
        initSuccess = (status == TextToSpeech.SUCCESS)
        if (initSuccess) {
            tts?.language = Locale.getDefault()
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {
                    notifyListeners("ttsState", JSObject().put("state", "speaking"))
                }

                override fun onDone(utteranceId: String?) {
                    if (utteranceId == lastUtteranceId) {
                        notifyListeners("ttsState", JSObject().put("state", "idle"))
                    }
                }

                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) {
                    notifyListeners("ttsError", JSObject().put("message", "Android Text-to-Speech failed."))
                    notifyListeners("ttsState", JSObject().put("state", "idle"))
                }

                override fun onError(utteranceId: String?, errorCode: Int) {
                    notifyListeners("ttsError", JSObject().put("message", "Android TTS error code $errorCode"))
                    notifyListeners("ttsState", JSObject().put("state", "idle"))
                }
            })
        }
        val action = pendingSpeak
        pendingSpeak = null
        action?.invoke()
    }

    @PluginMethod
    fun isSupported(call: PluginCall) {
        call.resolve(JSObject().put("supported", true))
    }

    @PluginMethod
    fun speak(call: PluginCall) {
        val text = call.getString("text")?.trim().orEmpty()
        val rate = call.getFloat("rate", 1.0f) ?: 1.0f
        if (text.isEmpty()) {
            call.resolve(JSObject().put("started", false))
            return
        }

        ensureInitialized {
            val engine = tts
            if (!initSuccess || engine == null) {
                call.reject("Android Text-to-Speech engine is unavailable on this device.")
                return@ensureInitialized
            }
            engine.setSpeechRate(rate.coerceIn(0.5f, 2.0f))

            // Chunk long replies under Android's 4000-character per-utterance limit
            val maxLen = 3200
            val chunks = mutableListOf<String>()
            var pos = 0
            while (pos < text.length) {
                var end = (pos + maxLen).coerceAtMost(text.length)
                if (end < text.length) {
                    val spaceIdx = text.lastIndexOf(' ', end)
                    if (spaceIdx > pos + 500) end = spaceIdx
                }
                val piece = text.substring(pos, end).trim()
                if (piece.isNotEmpty()) chunks.add(piece)
                pos = end
            }

            if (chunks.isEmpty()) {
                call.resolve(JSObject().put("started", false))
                return@ensureInitialized
            }

            val baseId = UUID.randomUUID().toString()
            lastUtteranceId = "${baseId}_${chunks.size - 1}"
            chunks.forEachIndexed { idx, chunk ->
                val queueMode = if (idx == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
                engine.speak(chunk, queueMode, Bundle(), "${baseId}_$idx")
            }
            call.resolve(JSObject().put("started", true))
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        lastUtteranceId = null
        tts?.stop()
        notifyListeners("ttsState", JSObject().put("state", "idle"))
        call.resolve()
    }

    override fun handleOnDestroy() {
        tts?.stop()
        tts?.shutdown()
        tts = null
        isInitialized = false
        super.handleOnDestroy()
    }
}
