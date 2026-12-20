package com.ddastoor.ai2epub.plugins

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.util.Locale

/**
 * Native Android Voice Dictation plugin for AI-to-EPUB.
 *
 * Primary path: android.speech.SpeechRecognizer for real-time in-place streaming partial + final
 * transcripts directly inside the chat composer.
 * Automatic fallback: RecognizerIntent.ACTION_RECOGNIZE_SPEECH activity dialog when a device
 * provides voice input via an Activity rather than a bound RecognitionService.
 */
@CapacitorPlugin(
    name = "VoiceDictation",
    permissions = [
        Permission(
            alias = "microphone",
            strings = [Manifest.permission.RECORD_AUDIO]
        )
    ]
)
class VoiceDictationPlugin : Plugin() {

    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening: Boolean = false
    private var lastPartialText: String = ""

    private fun hasIntentFallback(): Boolean {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        return context.packageManager.resolveActivity(intent, 0) != null
    }

    @PluginMethod
    fun checkAvailability(call: PluginCall) {
        val directAvailable = SpeechRecognizer.isRecognitionAvailable(context)
        val intentAvailable = hasIntentFallback()
        val hasPerm = getPermissionState("microphone") == PermissionState.GRANTED

        val res = JSObject()
        when {
            directAvailable -> {
                res.put("available", true)
                res.put("engine", "android_speech_recognizer")
                res.put("hasPermission", hasPerm)
            }
            intentAvailable -> {
                res.put("available", true)
                res.put("engine", "android_intent_fallback")
                res.put("hasPermission", hasPerm)
            }
            else -> {
                res.put("available", false)
                res.put("engine", "unsupported")
                res.put("hasPermission", hasPerm)
                res.put(
                    "reason",
                    "No Android Speech Recognition service is installed on this device. Install or enable Google Speech Services / Voice Typing in Android Settings."
                )
            }
        }
        call.resolve(res)
    }

    @PluginMethod
    fun start(call: PluginCall) {
        val directAvailable = SpeechRecognizer.isRecognitionAvailable(context)
        val intentAvailable = hasIntentFallback()

        if (!directAvailable && !intentAvailable) {
            call.reject("No Android Speech Recognition service is installed on this device.")
            return
        }

        if (directAvailable && getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback")
            return
        }

        if (directAvailable) {
            startDirectRecognizer(call)
        } else {
            startActivityFallback(call)
        }
    }

    @PermissionCallback
    private fun microphonePermissionCallback(call: PluginCall) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            if (SpeechRecognizer.isRecognitionAvailable(context)) {
                startDirectRecognizer(call)
            } else if (hasIntentFallback()) {
                startActivityFallback(call)
            } else {
                call.reject("No Android Speech Recognition service is available.")
            }
        } else {
            notifyListeners("dictationState", JSObject().put("state", "idle"))
            call.reject("Microphone permission was denied. Enable Microphone permission for AI-to-EPUB in Android Settings.")
        }
    }

    private fun buildRecognizerIntent(languageTag: String?): Intent {
        val resolvedLang = languageTag?.takeIf { it.isNotBlank() } ?: Locale.getDefault().toLanguageTag()
        return Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, resolvedLang)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
            putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak your message...")
        }
    }

    private fun startDirectRecognizer(call: PluginCall) {
        val language = call.getString("language")
        val act = activity
        if (act == null) {
            call.reject("Activity unavailable for voice dictation.")
            return
        }

        act.runOnUiThread {
            try {
                destroyRecognizerOnMainThread()
                val recognizer = SpeechRecognizer.createSpeechRecognizer(context)
                speechRecognizer = recognizer
                lastPartialText = ""

                recognizer.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {
                        isListening = true
                        notifyListeners("dictationState", JSObject().put("state", "listening"))
                    }

                    override fun onBeginningOfSpeech() {
                        isListening = true
                    }

                    override fun onRmsChanged(rmsdB: Float) {
                        // Optional audio level meter hook
                    }

                    override fun onBufferReceived(buffer: ByteArray?) {
                        // Unused
                    }

                    override fun onEndOfSpeech() {
                        isListening = false
                        notifyListeners("dictationState", JSObject().put("state", "processing"))
                    }

                    override fun onError(error: Int) {
                        isListening = false
                        // If partial text was captured right before a timeout/no-match, keep it rather than dropping
                        if (error == SpeechRecognizer.ERROR_NO_MATCH && lastPartialText.isNotBlank()) {
                            notifyListeners("dictationFinal", JSObject().put("text", lastPartialText.trim()))
                            lastPartialText = ""
                        } else if (error != SpeechRecognizer.ERROR_CLIENT) {
                            notifyListeners(
                                "dictationError",
                                JSObject()
                                    .put("code", error)
                                    .put("message", mapAndroidSpeechError(error))
                            )
                        }
                        notifyListeners("dictationPartial", JSObject().put("text", ""))
                        notifyListeners("dictationState", JSObject().put("state", "idle"))
                    }

                    override fun onResults(results: Bundle?) {
                        isListening = false
                        val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        val best = matches?.firstOrNull()?.trim().orEmpty()
                        lastPartialText = ""
                        if (best.isNotEmpty()) {
                            notifyListeners("dictationFinal", JSObject().put("text", best))
                        }
                        notifyListeners("dictationPartial", JSObject().put("text", ""))
                        notifyListeners("dictationState", JSObject().put("state", "idle"))
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        val partial = matches?.firstOrNull()?.trim().orEmpty()
                        if (partial.isNotEmpty()) {
                            lastPartialText = partial
                            notifyListeners("dictationPartial", JSObject().put("text", partial))
                        }
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) {
                        // Unused
                    }
                })

                notifyListeners("dictationState", JSObject().put("state", "listening"))
                recognizer.startListening(buildRecognizerIntent(language))
                call.resolve(JSObject().put("started", true).put("engine", "android_speech_recognizer"))
            } catch (e: Exception) {
                destroyRecognizerOnMainThread()
                notifyListeners("dictationState", JSObject().put("state", "idle"))
                call.reject("Failed to start Android voice dictation: ${e.message}")
            }
        }
    }

    private fun startActivityFallback(call: PluginCall) {
        val language = call.getString("language")
        try {
            notifyListeners("dictationState", JSObject().put("state", "listening"))
            startActivityForResult(call, buildRecognizerIntent(language), "handleSpeechIntentResult")
        } catch (e: Exception) {
            notifyListeners("dictationState", JSObject().put("state", "idle"))
            call.reject("Failed to launch Android speech dialog: ${e.message}")
        }
    }

    @ActivityCallback
    private fun handleSpeechIntentResult(call: PluginCall?, result: ActivityResult) {
        notifyListeners("dictationPartial", JSObject().put("text", ""))
        notifyListeners("dictationState", JSObject().put("state", "idle"))
        if (result.resultCode == Activity.RESULT_OK) {
            val matches = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            val best = matches?.firstOrNull()?.trim().orEmpty()
            if (best.isNotEmpty()) {
                notifyListeners("dictationFinal", JSObject().put("text", best))
            }
        }
        call?.resolve(JSObject().put("started", true).put("engine", "android_intent_fallback"))
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        val act = activity
        if (act == null) {
            call.resolve()
            return
        }
        act.runOnUiThread {
            try {
                if (isListening) {
                    notifyListeners("dictationState", JSObject().put("state", "processing"))
                    speechRecognizer?.stopListening()
                } else {
                    notifyListeners("dictationState", JSObject().put("state", "idle"))
                }
            } catch (_: Exception) {
                notifyListeners("dictationState", JSObject().put("state", "idle"))
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        val act = activity
        if (act == null) {
            call.resolve()
            return
        }
        act.runOnUiThread {
            lastPartialText = ""
            destroyRecognizerOnMainThread()
            notifyListeners("dictationPartial", JSObject().put("text", ""))
            notifyListeners("dictationState", JSObject().put("state", "idle"))
            call.resolve()
        }
    }

    override fun handleOnDestroy() {
        activity?.runOnUiThread {
            destroyRecognizerOnMainThread()
        }
        super.handleOnDestroy()
    }

    private fun destroyRecognizerOnMainThread() {
        isListening = false
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {
            // Safe cleanup
        } finally {
            speechRecognizer = null
        }
    }

    private fun mapAndroidSpeechError(errorCode: Int): String {
        return when (errorCode) {
            SpeechRecognizer.ERROR_AUDIO -> "Audio recording error. Check your device microphone."
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                "Microphone permission is required for voice dictation."
            SpeechRecognizer.ERROR_NETWORK,
            SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                "Speech recognition network error. Check your internet connection or download an offline voice pack in Android Settings."
            SpeechRecognizer.ERROR_NO_MATCH ->
                "Could not understand speech. Try speaking clearly closer to the mic."
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
                "Speech recognizer is busy. Wait a moment and try again."
            SpeechRecognizer.ERROR_SERVER ->
                "Android speech recognition service returned a server error. Please retry."
            SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                "No speech was heard. Tap the mic icon to try again."
            else -> "Voice dictation error (code $errorCode). Please try again."
        }
    }
}
