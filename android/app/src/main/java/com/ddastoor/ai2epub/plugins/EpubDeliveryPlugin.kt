package com.ddastoor.ai2epub.plugins

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

@CapacitorPlugin(name = "EpubDelivery")
class EpubDeliveryPlugin : Plugin() {

    companion object {
        const val MIME_EPUB = "application/epub+zip"
        const val KINDLE_PACKAGE = "com.amazon.kindle"
        const val KOBO_PACKAGE = "com.kobobooks.android"
    }

    private var pendingSaveFile: File? = null

    private fun stageSharedEpubFile(
        binaryStorageKey: String,
        filename: String,
        epubBase64: String?
    ): File {
        val safeFilename = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_").let {
            if (it.endsWith(".epub", ignoreCase = true)) it else "$it.epub"
        }
        val sharedDir = File(context.filesDir, "shared_epubs").apply { if (!exists()) mkdirs() }
        val stagedFile = File(sharedDir, safeFilename)

        val safeKey = binaryStorageKey.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val persistedFile = File(File(context.filesDir, "epubs"), "$safeKey.epub")

        when {
            persistedFile.exists() -> persistedFile.copyTo(stagedFile, overwrite = true)
            !epubBase64.isNullOrEmpty() -> stagedFile.writeBytes(Base64.decode(epubBase64, Base64.DEFAULT))
            else -> throw IllegalStateException("EPUB binary file not found for key $binaryStorageKey")
        }
        return stagedFile
    }

    private fun buildContentUri(file: File): Uri {
        val authority = "${context.packageName}.fileprovider"
        return FileProvider.getUriForFile(context, authority, file)
    }

    private fun isPackageInstalled(pkg: String): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(pkg, 0)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun resolveHandlers(intent: Intent) =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.queryIntentActivities(
                intent,
                PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong())
            )
        } else {
            @Suppress("DEPRECATION")
            context.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
        }

    private fun grantUriPermissionToTargets(intent: Intent, uri: Uri) {
        val targets = resolveHandlers(intent)
        for (info in targets) {
            context.grantUriPermission(
                info.activityInfo.packageName,
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        }
    }

    @PluginMethod
    fun getInstalledReadersInfo(call: PluginCall) {
        val viewIntent = Intent(Intent.ACTION_VIEW).setType(MIME_EPUB)
        val sendIntent = Intent(Intent.ACTION_SEND).setType(MIME_EPUB)
        val viewCount = resolveHandlers(viewIntent).size
        val sendCount = resolveHandlers(sendIntent).size

        val res = JSObject()
        res.put("kindleInstalled", isPackageInstalled(KINDLE_PACKAGE))
        res.put("koboInstalled", isPackageInstalled(KOBO_PACKAGE))
        res.put("epubHandlerCount", maxOf(viewCount, sendCount))
        call.resolve(res)
    }

    /**
     * Best-supported native Android Send to Kindle handoff:
     * 1. Attempts direct ACTION_SEND (application/epub+zip + FileProvider URI + ClipData + READ grant)
     *    targeted to com.amazon.kindle (which invokes Kindle's official Send-to-Kindle import flow).
     * 2. Falls back to ACTION_VIEW targeted to com.amazon.kindle if supported.
     * 3. If Kindle is not installed or declines direct targeting, falls back cleanly to Android Sharesheet
     *    and reports honestly so the user can complete import or choose another reader.
     */
    @PluginMethod
    fun sendToKindle(call: PluginCall) {
        val binaryKey = call.getString("binaryStorageKey") ?: return call.reject("binaryStorageKey required")
        val filename = call.getString("filename") ?: "ebook.epub"
        val title = call.getString("title") ?: filename
        val epubBase64 = call.getString("epubBase64")

        try {
            val file = stageSharedEpubFile(binaryKey, filename, epubBase64)
            val uri = buildContentUri(file)

            if (isPackageInstalled(KINDLE_PACKAGE)) {
                val kindleSend = Intent(Intent.ACTION_SEND).apply {
                    type = MIME_EPUB
                    setPackage(KINDLE_PACKAGE)
                    putExtra(Intent.EXTRA_STREAM, uri)
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    putExtra(Intent.EXTRA_TITLE, title)
                    clipData = ClipData.newRawUri(title, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (resolveHandlers(kindleSend).isNotEmpty()) {
                    context.grantUriPermission(KINDLE_PACKAGE, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    activity.startActivity(kindleSend)
                    call.resolve(
                        JSObject().apply {
                            put("success", true)
                            put("action", "send_to_kindle")
                            put("usedFallback", false)
                            put("targetApp", "Amazon Kindle")
                            put(
                                "message",
                                "Handed \"$filename\" to Amazon Kindle via Android Share intent. Complete the Send to Kindle confirmation inside the Kindle app to add it to your library."
                            )
                        }
                    )
                    return
                }

                val kindleView = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, MIME_EPUB)
                    setPackage(KINDLE_PACKAGE)
                    clipData = ClipData.newRawUri(title, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (resolveHandlers(kindleView).isNotEmpty()) {
                    context.grantUriPermission(KINDLE_PACKAGE, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    activity.startActivity(kindleView)
                    call.resolve(
                        JSObject().apply {
                            put("success", true)
                            put("action", "send_to_kindle")
                            put("usedFallback", false)
                            put("targetApp", "Amazon Kindle")
                            put(
                                "message",
                                "Opened \"$filename\" in Amazon Kindle. Confirm import inside Kindle to finish adding it to your library."
                            )
                        }
                    )
                    return
                }
            }

            // Fallback to native Android Sharesheet
            launchSharesheet(uri, title)
            call.resolve(
                JSObject().apply {
                    put("success", true)
                    put("action", "send_to_kindle")
                    put("usedFallback", true)
                    put("targetApp", "Android Sharesheet (Kindle Fallback)")
                    put(
                        "message",
                        "Amazon Kindle direct handoff was not available on this device; opened Android Sharesheet so you can choose Kindle, Kobo, or another app."
                    )
                }
            )
        } catch (e: Exception) {
            call.reject("Send to Kindle failed: ${e.message}")
        }
    }

    /**
     * Universal e-reader handoff using ACTION_VIEW (application/epub+zip) chooser for Kobo,
     * ReadEra, PocketBook, Moon+ Reader, Google Play Books, and other installed readers.
     */
    @PluginMethod
    fun openWithEreader(call: PluginCall) {
        val binaryKey = call.getString("binaryStorageKey") ?: return call.reject("binaryStorageKey required")
        val filename = call.getString("filename") ?: "ebook.epub"
        val title = call.getString("title") ?: filename
        val epubBase64 = call.getString("epubBase64")

        try {
            val file = stageSharedEpubFile(binaryKey, filename, epubBase64)
            val uri = buildContentUri(file)

            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, MIME_EPUB)
                clipData = ClipData.newRawUri(title, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }

            val handlers = resolveHandlers(viewIntent)
            if (handlers.isNotEmpty()) {
                grantUriPermissionToTargets(viewIntent, uri)
                val chooser = Intent.createChooser(viewIntent, "Open EPUB with E-Reader").apply {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(chooser)
                call.resolve(
                    JSObject().apply {
                        put("success", true)
                        put("action", "open_with_ereader")
                        put("usedFallback", false)
                        put("targetApp", "Installed E-Reader Chooser")
                        put(
                            "message",
                            "Opened system reader chooser for \"$filename\" (${handlers.size} compatible EPUB reader app(s) detected)."
                        )
                    }
                )
            } else {
                launchSharesheet(uri, title)
                call.resolve(
                    JSObject().apply {
                        put("success", true)
                        put("action", "open_with_ereader")
                        put("usedFallback", true)
                        put("targetApp", "Android Sharesheet")
                        put(
                            "message",
                            "No dedicated ACTION_VIEW EPUB reader registered; opened Android Sharesheet so you can share or save \"$filename\"."
                        )
                    }
                )
            }
        } catch (e: Exception) {
            call.reject("Open with e-reader failed: ${e.message}")
        }
    }

    @PluginMethod
    fun shareEpub(call: PluginCall) {
        val binaryKey = call.getString("binaryStorageKey") ?: return call.reject("binaryStorageKey required")
        val filename = call.getString("filename") ?: "ebook.epub"
        val title = call.getString("title") ?: filename
        val epubBase64 = call.getString("epubBase64")

        try {
            val file = stageSharedEpubFile(binaryKey, filename, epubBase64)
            val uri = buildContentUri(file)
            launchSharesheet(uri, title)
            call.resolve(
                JSObject().apply {
                    put("success", true)
                    put("action", "share_epub")
                    put("targetApp", "Android Sharesheet")
                    put("message", "Opened Android Sharesheet for \"$filename\" (application/epub+zip).")
                }
            )
        } catch (e: Exception) {
            call.reject("Share EPUB failed: ${e.message}")
        }
    }

    @PluginMethod
    fun saveToDevice(call: PluginCall) {
        val binaryKey = call.getString("binaryStorageKey") ?: return call.reject("binaryStorageKey required")
        val filename = call.getString("filename") ?: "ebook.epub"
        val epubBase64 = call.getString("epubBase64")

        try {
            val file = stageSharedEpubFile(binaryKey, filename, epubBase64)
            pendingSaveFile = file

            val createIntent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = MIME_EPUB
                putExtra(Intent.EXTRA_TITLE, file.name)
            }
            startActivityForResult(call, createIntent, "handleSaveToDeviceResult")
        } catch (e: Exception) {
            call.reject("Save EPUB to device failed: ${e.message}")
        }
    }

    @ActivityCallback
    private fun handleSaveToDeviceResult(call: PluginCall?, result: ActivityResult) {
        val file = pendingSaveFile
        pendingSaveFile = null
        if (call == null) return

        if (result.resultCode != Activity.RESULT_OK || result.data?.data == null || file == null) {
            call.resolve(
                JSObject().apply {
                    put("success", false)
                    put("action", "save_to_device")
                    put("message", "Save to device was cancelled.")
                }
            )
            return
        }

        val destUri = result.data!!.data!!
        try {
            context.contentResolver.openOutputStream(destUri)?.use { out ->
                file.inputStream().use { input -> input.copyTo(out) }
            } ?: throw IllegalStateException("Could not open destination URI for writing.")

            call.resolve(
                JSObject().apply {
                    put("success", true)
                    put("action", "save_to_device")
                    put("targetApp", "Device Storage")
                    put("message", "Saved \"${file.name}\" to your selected folder.")
                }
            )
        } catch (e: Exception) {
            call.reject("Failed writing EPUB to selected folder: ${e.message}")
        }
    }

    private fun launchSharesheet(uri: Uri, title: String) {
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = MIME_EPUB
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_TITLE, title)
            clipData = ClipData.newRawUri(title, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        grantUriPermissionToTargets(sendIntent, uri)
        val chooser = Intent.createChooser(sendIntent, "Share EPUB Ebook").apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(chooser)
    }
}
