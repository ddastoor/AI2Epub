package com.ddastoor.ai2epub.plugins

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec

@CapacitorPlugin(name = "SecureCredentials")
class SecureCredentialsPlugin : Plugin() {

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "ai2epub_master_aes_gcm_v1"
        private const val PREFS_NAME = "ai2epub_encrypted_credentials"
        private const val GCM_TAG_BITS = 128
    }

    private fun getOrCreateMasterKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build()
        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    private fun isKeyHardwareBacked(secretKey: SecretKey): Boolean {
        return try {
            val factory = SecretKeyFactory.getInstance(secretKey.algorithm, ANDROID_KEYSTORE)
            val keyInfo = factory.getKeySpec(secretKey, KeyInfo::class.java) as KeyInfo
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                keyInfo.securityLevel == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT ||
                    keyInfo.securityLevel == KeyProperties.SECURITY_LEVEL_STRONGBOX
            } else {
                @Suppress("DEPRECATION")
                keyInfo.isInsideSecureHardware
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun prefs() = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @PluginMethod
    fun getStatus(call: PluginCall) {
        try {
            val key = getOrCreateMasterKey()
            val hw = isKeyHardwareBacked(key)
            val res = JSObject()
            res.put("isHardwareBacked", hw)
            res.put(
                "securitySummary",
                if (hw) "Android Hardware-Backed Keystore (AES-256-GCM)"
                else "Android Keystore (AES-256-GCM Software/TEE)"
            )
            res.put(
                "detailedDisclosure",
                "API keys are individually encrypted with AES-256-GCM using a non-exportable Android Keystore key, excluded from Android cloud backups (allowBackup=false), and never logged or included in ordinary conversation/EPUB exports."
            )
            call.resolve(res)
        } catch (e: Exception) {
            call.reject("Failed to query Android Keystore status: ${e.message}")
        }
    }

    @PluginMethod
    fun setSecret(call: PluginCall) {
        val ref = call.getString("credentialRef")?.trim()
        val rawApiKey = call.getString("rawApiKey")?.trim()
        if (ref.isNullOrEmpty() || rawApiKey.isNullOrEmpty()) {
            call.reject("credentialRef and rawApiKey are required.")
            return
        }
        try {
            val key = getOrCreateMasterKey()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val iv = cipher.iv
            val ciphertext = cipher.doFinal(rawApiKey.toByteArray(StandardCharsets.UTF_8))
            val encoded = Base64.encodeToString(iv, Base64.NO_WRAP) + ":" +
                Base64.encodeToString(ciphertext, Base64.NO_WRAP)
            prefs().edit().putString(ref, encoded).apply()
            call.resolve()
        } catch (e: Exception) {
            call.reject("Failed to encrypt credential in Android Keystore: ${e.message}")
        }
    }

    @PluginMethod
    fun getSecret(call: PluginCall) {
        val ref = call.getString("credentialRef")?.trim()
        if (ref.isNullOrEmpty()) {
            call.reject("credentialRef is required.")
            return
        }
        try {
            val stored = prefs().getString(ref, null)
            val res = JSObject()
            if (stored.isNullOrEmpty()) {
                res.put("value", JSObject.NULL)
                call.resolve(res)
                return
            }
            val parts = stored.split(":", limit = 2)
            if (parts.size != 2) {
                res.put("value", JSObject.NULL)
                call.resolve(res)
                return
            }
            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP)
            val key = getOrCreateMasterKey()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
            val plaintext = String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8)
            res.put("value", plaintext)
            call.resolve(res)
        } catch (e: Exception) {
            call.reject("Failed to decrypt credential: ${e.message}")
        }
    }

    @PluginMethod
    fun hasSecret(call: PluginCall) {
        val ref = call.getString("credentialRef")?.trim()
        if (ref.isNullOrEmpty()) {
            call.reject("credentialRef is required.")
            return
        }
        val res = JSObject()
        res.put("exists", prefs().contains(ref))
        call.resolve(res)
    }

    @PluginMethod
    fun deleteSecret(call: PluginCall) {
        val ref = call.getString("credentialRef")?.trim()
        if (!ref.isNullOrEmpty()) {
            prefs().edit().remove(ref).apply()
        }
        call.resolve()
    }
}
