package com.ddastoor.ai2epub.plugins

import android.content.Intent
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "SharedIntent")
class SharedIntentPlugin : Plugin() {

    companion object {
        @Volatile
        private var pendingSharedText: String? = null

        @Volatile
        private var pendingSharedSubject: String? = null

        @Volatile
        private var activeInstance: SharedIntentPlugin? = null

        @JvmStatic
        fun handleIncomingIntent(intent: Intent?) {
            if (intent == null) return
            if (Intent.ACTION_SEND == intent.action && intent.type?.startsWith("text/") == true) {
                val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
                val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim()
                if (!text.isNullOrEmpty()) {
                    pendingSharedText = text
                    pendingSharedSubject = subject
                    activeInstance?.emitPendingShare()
                }
            }
        }
    }

    override fun load() {
        super.load()
        activeInstance = this
        // Also check the launch intent on cold start
        handleIncomingIntent(activity?.intent)
    }

    override fun handleOnDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        super.handleOnDestroy()
    }

    private fun emitPendingShare() {
        val text = pendingSharedText ?: return
        val payload = JSObject().apply {
            put("text", text)
            if (!pendingSharedSubject.isNullOrEmpty()) {
                put("subject", pendingSharedSubject)
            }
        }
        notifyListeners("sharedTextReceived", payload, true)
    }

    @PluginMethod
    fun consumePendingShare(call: PluginCall) {
        val text = pendingSharedText
        val subject = pendingSharedSubject
        pendingSharedText = null
        pendingSharedSubject = null
        val res = JSObject()
        res.put("text", text ?: JSObject.NULL)
        res.put("subject", subject ?: JSObject.NULL)
        call.resolve(res)
    }
}
