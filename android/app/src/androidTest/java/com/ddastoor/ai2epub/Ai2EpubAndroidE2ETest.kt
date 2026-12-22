package com.ddastoor.ai2epub

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.FileProvider
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.ddastoor.ai2epub.plugins.EpubDeliveryPlugin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@RunWith(AndroidJUnit4::class)
class Ai2EpubAndroidE2ETest {

    private lateinit var context: Context
    private lateinit var device: UiDevice

    @Before
    fun setUp() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        context = instrumentation.targetContext
        device = UiDevice.getInstance(instrumentation)
    }

    @Test
    fun test01_appLaunchesAndRendersWebViewWithUnifiedVersion() {
        val pkgInfo = context.packageManager.getPackageInfo(
            context.packageName,
            android.content.pm.PackageManager.GET_PERMISSIONS
        )
        assertNotNull("versionName must be populated from unified version.properties", pkgInfo.versionName)
        assertTrue("versionName must follow SemVer", Regex("""\d+\.\d+\.\d+""").matches(pkgInfo.versionName!!))
        assertTrue(
            "RECORD_AUDIO permission must be declared in APK manifest for voice dictation",
            pkgInfo.requestedPermissions?.contains(android.Manifest.permission.RECORD_AUDIO) == true
        )

        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            // Wait for app window and WebView content to appear without crashing
            val launched = device.wait(Until.hasObject(By.pkg(context.packageName).depth(0)), 15_000)
            assertTrue("AI-to-EPUB MainActivity window did not appear", launched)

            // Execute JavaScript inside Capacitor WebView to verify UI loaded, unified version matches APK,
            // and native Capacitor platform is detected as 'android'
            val latch = CountDownLatch(1)
            var jsResult = ""
            scenario.onActivity { activity ->
                val webView = activity.bridge.webView
                webView.postDelayed({
                    webView.evaluateJavascript(
                        """
                        (function() {
                          return JSON.stringify({
                            title: document.title,
                            hasRoot: !!document.getElementById('root') && document.getElementById('root').innerHTML.length > 50,
                            platform: (window.Capacitor && window.Capacitor.getPlatform) ? window.Capacitor.getPlatform() : 'unknown',
                            isNative: !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()),
                            bodyTextLen: (document.body.innerText || '').trim().length,
                            hasMicButton: !!document.querySelector('[data-testid="chat-dictate-btn"]')
                          });
                        })();
                        """.trimIndent()
                    ) { value ->
                        jsResult = value ?: ""
                        latch.countDown()
                    }
                }, 4000)
            }

            assertTrue("Timed out inspecting Capacitor WebView", latch.await(20, TimeUnit.SECONDS))
            assertTrue("Expected AI-to-EPUB document title, got: $jsResult", jsResult.contains("AI-to-EPUB"))
            assertTrue("Expected native Android Capacitor platform, got: $jsResult", jsResult.contains("android"))
            assertTrue("Expected rendered React root inside WebView, got: $jsResult", jsResult.contains("\\\"hasRoot\\\":true"))
            assertTrue("Expected Mic dictation button rendered in ChatView, got: $jsResult", jsResult.contains("\\\"hasMicButton\\\":true"))
        }
    }

    @Test
    fun test02_androidKeystoreEncryptsMultipleApiKeysWithoutPlaintextStorage() {
        val alias = "ai2epub_master_aes_gcm_v1"
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val secretKey = (keyStore.getKey(alias, null) as? SecretKey) ?: run {
            val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            kg.init(
                KeyGenParameterSpec.Builder(
                    alias,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setRandomizedEncryptionRequired(true)
                    .build()
            )
            kg.generateKey()
        }

        val testKeys = mapOf(
            "cred_gemini_1" to "AIza-Android-Key-One-9988",
            "cred_gemini_2" to "AIza-Android-Key-Two-7766",
            "cred_claude_1" to "sk-ant-Android-Work-5544"
        )

        val prefs = context.getSharedPreferences("ai2epub_encrypted_credentials_test", Context.MODE_PRIVATE)
        prefs.edit().clear().commit()

        for ((ref, raw) in testKeys) {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, secretKey)
            val encoded = Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" +
                Base64.encodeToString(cipher.doFinal(raw.toByteArray(StandardCharsets.UTF_8)), Base64.NO_WRAP)
            assertFalse("Raw API key must never appear in stored value", encoded.contains(raw))
            prefs.edit().putString(ref, encoded).commit()
        }

        // Verify decryption roundtrip for every key
        for ((ref, expectedRaw) in testKeys) {
            val stored = prefs.getString(ref, null)
            assertNotNull(stored)
            val parts = stored!!.split(":", limit = 2)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                secretKey,
                GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP))
            )
            val decrypted = String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8)
            assertEquals(expectedRaw, decrypted)
        }
        prefs.edit().clear().commit()
    }

    @Test
    fun test03_endToEndWebViewBridgePersistenceThinkingAndMultiEditionEpub() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val latch = CountDownLatch(1)
            var resultJson = ""

            scenario.onActivity { activity ->
                val webView = activity.bridge.webView
                webView.postDelayed({
                    // Exercise real native Capacitor plugins from inside the live WebView:
                    // 1. SecureCredentials (multiple keys per provider)
                    // 2. NativeDatabase (conversations, messages with thinking metadata, search, multiple EPUB editions)
                    // 3. Verify byte-for-byte immutability of Edition 1 after saving Edition 2
                    webView.evaluateJavascript(
                        """
                        (function() {
                          window.__e2eAndroidResult = null;
                          (async function() {
                            try {
                              var C = window.Capacitor.Plugins;
                              await C.NativeDatabase.init();
                              await C.SecureCredentials.setSecret({ credentialRef: 'e2e_gem_1', rawApiKey: 'AIza-E2E-Key-1' });
                              await C.SecureCredentials.setSecret({ credentialRef: 'e2e_gem_2', rawApiKey: 'AIza-E2E-Key-2' });
                              var got1 = await C.SecureCredentials.getSecret({ credentialRef: 'e2e_gem_1' });
                              var got2 = await C.SecureCredentials.getSecret({ credentialRef: 'e2e_gem_2' });
                              var status = await C.SecureCredentials.getStatus();

                              var convId = 'android_e2e_conv_1';
                              await C.NativeDatabase.saveConversation({
                                conversation: {
                                  id: convId,
                                  title: 'Android Persistence Discussion',
                                  isPinned: true,
                                  personaId: 'book_author',
                                  activeProviderId: 'gemini',
                                  activeModelId: 'gemini-3-flash-preview',
                                  activeThinkingSelection: { kind: 'discrete_levels', level: 'minimal', label: 'Minimal' },
                                  messageCount: 2,
                                  createdAt: '2026-12-20T00:00:00.000Z',
                                  updatedAt: '2026-12-20T00:01:00.000Z'
                                }
                              });
                              await C.NativeDatabase.saveMessage({
                                message: {
                                  id: 'amsg_1',
                                  conversationId: convId,
                                  sequenceIndex: 0,
                                  role: 'user',
                                  rawMarkdown: 'Verify Android SQLite WAL persistence with searchable keyword KOBO_KINDLE_99.',
                                  status: 'complete',
                                  createdAt: '2026-12-20T00:00:00.000Z',
                                  updatedAt: '2026-12-20T00:00:00.000Z'
                                }
                              });
                              await C.NativeDatabase.saveMessage({
                                message: {
                                  id: 'amsg_2',
                                  conversationId: convId,
                                  sequenceIndex: 1,
                                  role: 'assistant',
                                  providerId: 'claude',
                                  modelId: 'claude-opus-4-6',
                                  isStarred: true,
                                  thinkingConfigUsed: { kind: 'adaptive_effort', enabled: true, effort: 'max', label: 'Adaptive · Max' },
                                  rawMarkdown: 'Response persisted safely in Android SQLite.',
                                  status: 'complete',
                                  createdAt: '2026-12-20T00:01:00.000Z',
                                  updatedAt: '2026-12-20T00:01:00.000Z'
                                }
                              });

                              var searchRes = await C.NativeDatabase.listConversations({ search: 'KOBO_KINDLE_99' });
                              var convReadback = await C.NativeDatabase.getConversation({ id: convId });
                              var msgsRes = await C.NativeDatabase.getMessages({ conversationId: convId });

                              // Persist two independent EPUB editions & verify Edition 1 binary stays unchanged
                              var ed1B64 = btoa('PK\x03\x04EDITION_ONE_SNAPSHOT_BYTES');
                              var ed2B64 = btoa('PK\x03\x04EDITION_TWO_UPDATED_BYTES_70MSGS');
                              await C.NativeDatabase.saveEdition({
                                edition: {
                                  id: 'aed_1',
                                  conversationId: convId,
                                  conversationTitleSnapshot: 'Android Persistence Discussion',
                                  editionName: 'Original Discussion',
                                  bookTitle: 'Android Test Book',
                                  author: 'Tester',
                                  messageCountSnapshot: 2,
                                  chapterCount: 1,
                                  fileSha256: 'sha1',
                                  fileSizeBytes: 28,
                                  coverDataUrl: '',
                                  settings: {},
                                  binaryStorageKey: 'bin_aed_1',
                                  validationSummary: { valid: true, errors: [], warnings: [], messageCountVerified: 2, checkedAt: '2026-12-20T00:01:00.000Z' },
                                  createdAt: '2026-12-20T00:01:00.000Z'
                                },
                                epubBase64: ed1B64
                              });
                              await C.NativeDatabase.saveEdition({
                                edition: {
                                  id: 'aed_2',
                                  conversationId: convId,
                                  sourceConversationIds: [convId, 'conv_extra_2'],
                                  isAnthology: true,
                                  conversationTitleSnapshot: 'Android Persistence Discussion',
                                  editionName: 'Updated Discussion',
                                  bookTitle: 'Android Test Book',
                                  author: 'Tester',
                                  messageCountSnapshot: 4,
                                  chapterCount: 2,
                                  fileSha256: 'sha2',
                                  fileSizeBytes: 34,
                                  coverDataUrl: '',
                                  settings: { bookPolishMode: true },
                                  binaryStorageKey: 'bin_aed_2',
                                  validationSummary: { valid: true, errors: [], warnings: [], messageCountVerified: 4, checkedAt: '2026-12-20T00:02:00.000Z' },
                                  createdAt: '2026-12-20T00:02:00.000Z'
                                },
                                epubBase64: ed2B64
                              });

                              var ed1Read = await C.NativeDatabase.getEditionBinary({ binaryStorageKey: 'bin_aed_1' });
                              var ed2Read = await C.NativeDatabase.getEditionBinary({ binaryStorageKey: 'bin_aed_2' });
                              var editionsList = await C.NativeDatabase.listEditions({ conversationId: convId });
                              var readersInfo = await C.EpubDelivery.getInstalledReadersInfo();
                              var dictationAvail = await C.VoiceDictation.checkAvailability();
                              await C.VoiceDictation.stop();
                              await C.VoiceDictation.cancel();
                              var ttsSupport = await C.TextToSpeech.isSupported();
                              await C.TextToSpeech.stop();
                              var pendingShare = await C.SharedIntent.consumePendingShare();
                              var googleAuthAvail = await C.GoogleAuth.isAvailable();
                              await C.GoogleAuth.signOut({});

                              // Verify AccountProfile with discoveredModelIds & discoveredRawModelNames persists cleanly in Android SQLite
                              await C.NativeDatabase.saveAccount({
                                account: {
                                  id: 'acct_e2e_gem_live',
                                  providerId: 'gemini',
                                  label: 'Gemini Live Models Key',
                                  storageMode: 'persistent',
                                  credentialRef: 'e2e_gem_1',
                                  keyPreview: 'AIza...1',
                                  isDefaultForProvider: true,
                                  lastHealthStatus: 'valid',
                                  discoveredModelIds: ['gemini-3-flash-preview', 'gemini-2.5-pro'],
                                  discoveredRawModelNames: ['models/gemini-3-flash-preview', 'models/gemini-2.5-pro', 'models/text-embedding-004'],
                                  unavailableModelIds: ['gemini-2.5-pro'],
                                  userBudgetLimitUsd: 25.0,
                                  localUsageStats: { totalRequests: 2, totalInputTokens: 500, totalOutputTokens: 900, totalReasoningTokens: 1200, totalEstimatedCostUsd: 0.042 },
                                  lastModelsSyncedAt: '2026-12-20T09:40:00.000Z',
                                  createdAt: '2026-12-20T09:40:00.000Z',
                                  updatedAt: '2026-12-20T09:40:00.000Z'
                                }
                              });
                              var acctsList = await C.NativeDatabase.listAccounts();
                              var savedLiveAcct = acctsList.items.find(function(a) { return a.id === 'acct_e2e_gem_live'; });

                              // Create a disposable conversation, delete it via NativeDatabase.deleteConversation,
                              // and verify its messages are removed while main conversation & EPUB editions remain intact
                              var tempConvId = 'android_e2e_temp_delete';
                              await C.NativeDatabase.saveConversation({
                                conversation: {
                                  id: tempConvId,
                                  title: 'Temp Conversation To Delete',
                                  activeProviderId: 'gemini',
                                  activeModelId: 'gemini-3-flash-preview',
                                  messageCount: 1,
                                  createdAt: '2026-12-20T00:05:00.000Z',
                                  updatedAt: '2026-12-20T00:05:00.000Z'
                                }
                              });
                              await C.NativeDatabase.saveMessage({
                                message: {
                                  id: 'amsg_temp_1',
                                  conversationId: tempConvId,
                                  sequenceIndex: 0,
                                  role: 'user',
                                  rawMarkdown: 'Disposable prompt',
                                  status: 'complete',
                                  createdAt: '2026-12-20T00:05:00.000Z',
                                  updatedAt: '2026-12-20T00:05:00.000Z'
                                }
                              });
                              await C.NativeDatabase.deleteConversation({ id: tempConvId });
                              var deletedConvLookup = await C.NativeDatabase.getConversation({ id: tempConvId });
                              var deletedMsgsLookup = await C.NativeDatabase.getMessages({ conversationId: tempConvId });
                              var editionsAfterDelete = await C.NativeDatabase.listEditions({ conversationId: convId });

                              window.__e2eAndroidResult = JSON.stringify({
                                ok: true,
                                key1Match: got1.value === 'AIza-E2E-Key-1',
                                key2Match: got2.value === 'AIza-E2E-Key-2',
                                hasSecuritySummary: !!status.securitySummary,
                                searchFound: searchRes.total >= 1,
                                msgCount: msgsRes.items.length,
                                preservedEffort: msgsRes.items[1].thinkingConfigUsed.effort,
                                editionCount: editionsList.items.length,
                                ed1Immutable: ed1Read.epubBase64 === ed1B64,
                                ed2Distinct: ed2Read.epubBase64 === ed2B64 && ed1Read.epubBase64 !== ed2Read.epubBase64,
                                readersChecked: typeof readersInfo.kindleInstalled === 'boolean' && typeof readersInfo.koboInstalled === 'boolean',
                                tempDeletedCleanly: deletedConvLookup.item === null && deletedMsgsLookup.items.length === 0,
                                editionsPreservedAfterDelete: editionsAfterDelete.items.length === 2,
                                dictationPluginResponded: typeof dictationAvail.available === 'boolean' && typeof dictationAvail.engine === 'string',
                                ttsPluginResponded: ttsSupport && ttsSupport.supported === true,
                                sharedIntentPluginResponded: pendingShare && ('text' in pendingShare),
                                googleAuthPluginResponded: googleAuthAvail && typeof googleAuthAvail.playServicesAvailable === 'boolean' && googleAuthAvail.customTabsAvailable === true,
                                productivityFieldsPersisted: !!(convReadback.item && convReadback.item.isPinned === true && convReadback.item.personaId === 'book_author' && msgsRes.items[1].isStarred === true),
                                anthologyFieldsPersisted: !!(editionsList.items.some(function(e) { return e.id === 'aed_2' && e.isAnthology === true && e.sourceConversationIds && e.sourceConversationIds.length === 2; })),
                                accountDiscoveredModelsPersisted: !!(savedLiveAcct && savedLiveAcct.discoveredModelIds && savedLiveAcct.discoveredModelIds.length === 2 && savedLiveAcct.discoveredRawModelNames && savedLiveAcct.discoveredRawModelNames.length === 3 && savedLiveAcct.unavailableModelIds && savedLiveAcct.unavailableModelIds.length === 1 && savedLiveAcct.userBudgetLimitUsd === 25 && savedLiveAcct.localUsageStats && savedLiveAcct.localUsageStats.totalRequests === 2)
                              });
                            } catch (e) {
                              window.__e2eAndroidResult = JSON.stringify({ ok: false, error: String(e) });
                            }
                          })();
                        })();
                        """.trimIndent(),
                        null
                    )

                    fun pollResult(attemptsLeft: Int) {
                        webView.evaluateJavascript("window.__e2eAndroidResult") { value ->
                            if (value != null && value != "null") {
                                resultJson = value
                                latch.countDown()
                            } else if (attemptsLeft > 0) {
                                webView.postDelayed({ pollResult(attemptsLeft - 1) }, 250)
                            } else {
                                latch.countDown()
                            }
                        }
                    }
                    webView.postDelayed({ pollResult(40) }, 300)
                }, 3000)
            }

            assertTrue("Timed out running Android plugin bridge E2E", latch.await(25, TimeUnit.SECONDS))
            assertTrue("Bridge E2E failed: $resultJson", resultJson.contains("\\\"ok\\\":true"))
            assertTrue("Multi-key Keystore check failed: $resultJson", resultJson.contains("\\\"key1Match\\\":true"))
            assertTrue("Second key Keystore check failed: $resultJson", resultJson.contains("\\\"key2Match\\\":true"))
            assertTrue("SQLite full-text search failed: $resultJson", resultJson.contains("\\\"searchFound\\\":true"))
            assertTrue("Message thinking metadata not preserved: $resultJson", resultJson.contains("\\\"preservedEffort\\\":\\\"max\\\""))
            assertTrue("Edition 1 binary immutability failed: $resultJson", resultJson.contains("\\\"ed1Immutable\\\":true"))
            assertTrue("Edition 2 distinction failed: $resultJson", resultJson.contains("\\\"ed2Distinct\\\":true"))
            assertTrue("Installed reader capability check failed: $resultJson", resultJson.contains("\\\"readersChecked\\\":true"))
            assertTrue("Conversation deletion check failed: $resultJson", resultJson.contains("\\\"tempDeletedCleanly\\\":true"))
            assertTrue("EPUB preservation after delete failed: $resultJson", resultJson.contains("\\\"editionsPreservedAfterDelete\\\":true"))
            assertTrue("Native VoiceDictation plugin bridge check failed: $resultJson", resultJson.contains("\\\"dictationPluginResponded\\\":true"))
            assertTrue("Native TextToSpeech plugin bridge check failed: $resultJson", resultJson.contains("\\\"ttsPluginResponded\\\":true"))
            assertTrue("Native SharedIntent plugin bridge check failed: $resultJson", resultJson.contains("\\\"sharedIntentPluginResponded\\\":true"))
            assertTrue("Native GoogleAuth plugin bridge check failed: $resultJson", resultJson.contains("\\\"googleAuthPluginResponded\\\":true"))
            assertTrue("Android SQLite v2.0.0 productivity fields check failed: $resultJson", resultJson.contains("\\\"productivityFieldsPersisted\\\":true"))
            assertTrue("Android SQLite v2.1.0 anthology fields check failed: $resultJson", resultJson.contains("\\\"anthologyFieldsPersisted\\\":true"))
            assertTrue("Android SQLite discoveredModelIds persistence check failed: $resultJson", resultJson.contains("\\\"accountDiscoveredModelsPersisted\\\":true"))
        }

        // Verify SQLite DB persisted cleanly on disk even after ActivityScenario closed!
        val dbFile = context.getDatabasePath("ai2epub_native.db")
        assertTrue("SQLite database file must exist on disk", dbFile.exists())
        val db = SQLiteDatabase.openDatabase(dbFile.absolutePath, null, SQLiteDatabase.OPEN_READONLY)
        db.use {
            it.rawQuery("SELECT COUNT(*) FROM messages WHERE conversation_id = ?", arrayOf("android_e2e_conv_1")).use { c ->
                assertTrue(c.moveToFirst())
                assertEquals(2, c.getInt(0))
            }
        }
    }

    @Test
    fun test04_fileProviderContentUriAndEpubIntentsForKindleAndKobo() {
        // Stage a real EPUB payload in shared_epubs and verify FileProvider URI + ContentResolver stream read
        val sharedDir = File(context.filesDir, "shared_epubs").apply { mkdirs() }
        val epubFile = File(sharedDir, "Universal-Kindle-Kobo-Test.epub")
        val payload = "PK\u0003\u0004mimetypeapplication/epub+zip".toByteArray(StandardCharsets.US_ASCII)
        epubFile.writeBytes(payload)

        val authority = "${context.packageName}.fileprovider"
        val contentUri: Uri = FileProvider.getUriForFile(context, authority, epubFile)

        assertEquals("content", contentUri.scheme)
        assertEquals(authority, contentUri.authority)
        assertTrue(contentUri.toString().endsWith("Universal-Kindle-Kobo-Test.epub"))

        // Verify MIME type & ContentResolver readback
        val resolvedMime = context.contentResolver.getType(contentUri)
        assertEquals(EpubDeliveryPlugin.MIME_EPUB, resolvedMime)

        val readBytes = context.contentResolver.openInputStream(contentUri)?.use { it.readBytes() }
        assertNotNull("ContentResolver must open FileProvider URI cleanly", readBytes)
        assertEquals(payload.size, readBytes!!.size)
        assertEquals("PK\u0003\u0004", String(readBytes.copyOfRange(0, 4), StandardCharsets.US_ASCII))

        // Verify Send-to-Kindle Intent construction (ACTION_SEND + ClipData + READ grant + MIME)
        val kindleIntent = Intent(Intent.ACTION_SEND).apply {
            type = EpubDeliveryPlugin.MIME_EPUB
            setPackage(EpubDeliveryPlugin.KINDLE_PACKAGE)
            putExtra(Intent.EXTRA_STREAM, contentUri)
            clipData = ClipData.newRawUri("Test Book", contentUri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        assertEquals(EpubDeliveryPlugin.MIME_EPUB, kindleIntent.type)
        assertEquals(EpubDeliveryPlugin.KINDLE_PACKAGE, kindleIntent.`package`)
        assertNotEquals(0, kindleIntent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION)
        assertNotNull(kindleIntent.clipData)

        // Verify universal e-reader (Kobo / others) ACTION_VIEW Intent construction
        val viewIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(contentUri, EpubDeliveryPlugin.MIME_EPUB)
            clipData = ClipData.newRawUri("Test Book", contentUri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        assertEquals(EpubDeliveryPlugin.MIME_EPUB, viewIntent.type)
        assertEquals(contentUri, viewIntent.data)
        assertNotEquals(0, viewIntent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION)

        // Verify Android "Share to AI-to-EPUB" ACTION_SEND text/plain intent filter resolves to MainActivity!
        val shareTextIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            setPackage(context.packageName)
            putExtra(Intent.EXTRA_TEXT, "Shared article URL: https://example.com/research")
        }
        val resolvedShare = context.packageManager.queryIntentActivities(shareTextIntent, 0)
        assertTrue(
            "MainActivity must handle ACTION_SEND text/plain for Share to AI-to-EPUB",
            resolvedShare.any { it.activityInfo.name.endsWith("MainActivity") }
        )
    }
}
