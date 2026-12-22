package com.ddastoor.ai2epub.plugins

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.Scope
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors

@CapacitorPlugin(name = "GoogleAuth")
class GoogleAuthPlugin : Plugin() {

    private var authResolutionLauncher: ActivityResultLauncher<IntentSenderRequest>? = null
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private var pendingCall: PluginCall? = null
    private var pendingScopes: List<String> = emptyList()
    private var pendingAndroidClientId: String = ""

    // PKCE state for Chrome Custom Tabs OAuth 2.0 fallback
    private var pendingPkceState: String? = null
    private var pendingPkceVerifier: String? = null
    private var pendingPkceRedirectUri: String? = null

    companion object {
        @Volatile
        private var activeInstance: GoogleAuthPlugin? = null

        @JvmStatic
        fun handleOAuthRedirect(intent: Intent?): Boolean {
            val data = intent?.data ?: return false
            if (Intent.ACTION_VIEW != intent.action) return false
            if (data.path != "/oauth2redirect") return false
            val plugin = activeInstance ?: return false
            plugin.completePkceRedirect(data)
            return true
        }

        fun computeReversedClientScheme(clientId: String): String {
            val clean = clientId.trim()
            if (clean.isEmpty()) return ""
            val parts = clean.split(".").filter { it.isNotEmpty() }
            return if (parts.size >= 2) parts.reversed().joinToString(".") else ""
        }
    }

    override fun load() {
        super.load()
        activeInstance = this
        authResolutionLauncher = bridge.registerForActivityResult(
            ActivityResultContracts.StartIntentSenderForResult()
        ) { result ->
            val call = pendingCall
            if (call == null) return@registerForActivityResult
            if (result.resultCode == Activity.RESULT_OK && result.data != null) {
                try {
                    val authResult = Identity.getAuthorizationClient(activity)
                        .getAuthorizationResultFromIntent(result.data)
                    val token = authResult.accessToken
                    if (!token.isNullOrEmpty()) {
                        pendingCall = null
                        val res = JSObject().apply {
                            put("accessToken", token)
                            put("expiresIn", 3500)
                            put("method", "play_services")
                        }
                        call.resolve(res)
                    } else {
                        fallbackOrReject(call, "Google Play Services did not return an access token.")
                    }
                } catch (e: Exception) {
                    fallbackOrReject(call, "Failed to read Google authorization result: ${e.message}")
                }
            } else {
                pendingCall = null
                call.reject("Google Sign-In was cancelled.")
            }
        }
    }

    override fun handleOnDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        ioExecutor.shutdownNow()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun isAvailable(call: PluginCall) {
        val playStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
        val res = JSObject().apply {
            put("playServicesAvailable", playStatus == ConnectionResult.SUCCESS)
            put("customTabsAvailable", true)
        }
        call.resolve(res)
    }

    @PluginMethod
    fun authorize(call: PluginCall) {
        val scopesArr = call.getArray("scopes")
        val scopes = mutableListOf<String>()
        if (scopesArr != null) {
            for (i in 0 until scopesArr.length()) {
                val s = scopesArr.optString(i, "").trim()
                if (s.isNotEmpty()) scopes.add(s)
            }
        }
        if (scopes.isEmpty()) {
            scopes.add("https://www.googleapis.com/auth/drive")
            scopes.add("https://www.googleapis.com/auth/drive.appdata")
            scopes.add("https://www.googleapis.com/auth/userinfo.email")
        }

        val androidClientId = call.getString("androidClientId")?.trim().orEmpty()
        val forceAccountChooser = call.getBoolean("forceAccountChooser", false) ?: false

        pendingCall = call
        pendingScopes = scopes
        pendingAndroidClientId = androidClientId

        val playAvailable =
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS

        // Primary: Native Google Play Services AuthorizationClient (one-tap native account sheet)
        if (playAvailable && !forceAccountChooser) {
            try {
                val request = AuthorizationRequest.builder()
                    .setRequestedScopes(scopes.map { Scope(it) })
                    .build()

                Identity.getAuthorizationClient(activity)
                    .authorize(request)
                    .addOnSuccessListener { authResult ->
                        if (authResult.hasResolution()) {
                            val pendingIntent = authResult.pendingIntent
                            val launcher = authResolutionLauncher
                            if (pendingIntent != null && launcher != null) {
                                try {
                                    launcher.launch(
                                        IntentSenderRequest.Builder(pendingIntent.intentSender).build()
                                    )
                                } catch (e: Exception) {
                                    fallbackOrReject(call, "Could not launch Google consent UI: ${e.message}")
                                }
                            } else {
                                fallbackOrReject(call, "Google authorization resolution unavailable.")
                            }
                        } else {
                            val token = authResult.accessToken
                            if (!token.isNullOrEmpty()) {
                                pendingCall = null
                                call.resolve(
                                    JSObject().apply {
                                        put("accessToken", token)
                                        put("expiresIn", 3500)
                                        put("method", "play_services")
                                    }
                                )
                            } else {
                                fallbackOrReject(call, "Google Play Services returned an empty access token.")
                            }
                        }
                    }
                    .addOnFailureListener { err ->
                        fallbackOrReject(call, err.message ?: "Google Play Services authorization failed.")
                    }
                return
            } catch (e: Exception) {
                fallbackOrReject(call, e.message ?: "Google Play Services error.")
                return
            }
        }

        // Fallback (or explicit Switch Account): Chrome Custom Tabs OAuth 2.0 + PKCE
        launchCustomTabsPkce(call, androidClientId, scopes, null)
    }

    private fun fallbackOrReject(call: PluginCall, primaryError: String) {
        if (pendingAndroidClientId.isNotEmpty()) {
            launchCustomTabsPkce(call, pendingAndroidClientId, pendingScopes, primaryError)
        } else {
            pendingCall = null
            call.reject(
                "Android Google Sign-In failed ($primaryError). Ensure your Android OAuth Client ID for package com.ddastoor.ai2epub (with the release SHA-1) is configured in Google Cloud Console."
            )
        }
    }

    private fun launchCustomTabsPkce(
        call: PluginCall,
        androidClientId: String,
        scopes: List<String>,
        priorError: String?
    ) {
        val scheme = computeReversedClientScheme(androidClientId)
        if (androidClientId.isEmpty() || scheme.isEmpty()) {
            pendingCall = null
            val detail = if (priorError != null) " ($priorError)" else ""
            call.reject("Android OAuth Client ID is not configured yet$detail.")
            return
        }

        val redirectUri = "$scheme:/oauth2redirect"
        val verifier = generateRandomUrlSafe(64)
        val challenge = sha256Base64Url(verifier)
        val state = generateRandomUrlSafe(24)

        pendingPkceVerifier = verifier
        pendingPkceState = state
        pendingPkceRedirectUri = redirectUri

        val authUri = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth")
            .buildUpon()
            .appendQueryParameter("client_id", androidClientId)
            .appendQueryParameter("redirect_uri", redirectUri)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("scope", scopes.joinToString(" "))
            .appendQueryParameter("code_challenge", challenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .appendQueryParameter("state", state)
            .appendQueryParameter("prompt", "select_account consent")
            .build()

        activity.runOnUiThread {
            try {
                val customTabs = CustomTabsIntent.Builder().build()
                customTabs.launchUrl(activity, authUri)
            } catch (e: Exception) {
                try {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, authUri))
                } catch (inner: Exception) {
                    pendingCall = null
                    call.reject("Unable to open browser for Google Sign-In: ${inner.message}")
                }
            }
        }
    }

    private fun completePkceRedirect(uri: Uri) {
        val call = pendingCall ?: return
        val error = uri.getQueryParameter("error")
        if (!error.isNullOrEmpty()) {
            pendingCall = null
            call.reject("Google Sign-In error: $error")
            return
        }

        val returnedState = uri.getQueryParameter("state")
        val code = uri.getQueryParameter("code")
        val verifier = pendingPkceVerifier
        val redirectUri = pendingPkceRedirectUri
        val clientId = pendingAndroidClientId

        if (returnedState == null || returnedState != pendingPkceState || code.isNullOrEmpty() || verifier.isNullOrEmpty() || redirectUri.isNullOrEmpty()) {
            pendingCall = null
            call.reject("Invalid OAuth redirect state or missing authorization code.")
            return
        }

        pendingPkceState = null
        pendingPkceVerifier = null

        ioExecutor.execute {
            try {
                val form = listOf(
                    "client_id" to clientId,
                    "code" to code,
                    "code_verifier" to verifier,
                    "redirect_uri" to redirectUri,
                    "grant_type" to "authorization_code"
                ).joinToString("&") { (k, v) ->
                    "${URLEncoder.encode(k, "UTF-8")}=${URLEncoder.encode(v, "UTF-8")}"
                }

                val conn = (URL("https://oauth2.googleapis.com/token").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                    connectTimeout = 15000
                    readTimeout = 15000
                }
                OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use { it.write(form) }

                val status = conn.responseCode
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                val body = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()
                conn.disconnect()

                if (status !in 200..299) {
                    pendingCall = null
                    call.reject("Google OAuth token exchange failed ($status): ${body.take(220)}")
                    return@execute
                }

                val json = JSONObject(body)
                val accessToken = json.optString("access_token", "")
                val expiresIn = json.optInt("expires_in", 3500)
                if (accessToken.isEmpty()) {
                    pendingCall = null
                    call.reject("Google OAuth response did not contain an access token.")
                    return@execute
                }

                pendingCall = null
                call.resolve(
                    JSObject().apply {
                        put("accessToken", accessToken)
                        put("expiresIn", expiresIn)
                        put("method", "custom_tabs_pkce")
                    }
                )
            } catch (e: Exception) {
                pendingCall = null
                call.reject("Google OAuth token exchange error: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun signOut(call: PluginCall) {
        val token = call.getString("accessToken")?.trim().orEmpty()
        if (token.isNotEmpty()) {
            ioExecutor.execute {
                try {
                    val url = URL("https://oauth2.googleapis.com/revoke?token=${URLEncoder.encode(token, "UTF-8")}")
                    val conn = (url.openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                        connectTimeout = 8000
                        readTimeout = 8000
                    }
                    conn.responseCode
                    conn.disconnect()
                } catch (_: Exception) {
                    // Best-effort token revocation
                }
            }
        }
        call.resolve()
    }

    private fun generateRandomUrlSafe(lengthBytes: Int): String {
        val bytes = ByteArray(lengthBytes)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    private fun sha256Base64Url(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(StandardCharsets.US_ASCII))
        return Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }
}
