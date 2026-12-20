package com.ddastoor.ai2epub.plugins

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

private class Ai2EpubSqliteHelper(context: Context) :
    SQLiteOpenHelper(context, "ai2epub_native.db", null, 1) {

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                folder_tag TEXT,
                updated_at TEXT NOT NULL,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_conv_updated ON conversations(updated_at DESC)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL,
                sequence_index INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                raw_markdown TEXT NOT NULL,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_msg_conv_seq ON messages(conversation_id, sequence_index)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                provider_id TEXT NOT NULL,
                label TEXT NOT NULL,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS models (
                composite_id TEXT PRIMARY KEY,
                provider_id TEXT NOT NULL,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS editions (
                id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL,
                binary_storage_key TEXT NOT NULL,
                created_at TEXT NOT NULL,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_ed_conv ON editions(conversation_id)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_ed_created ON editions(created_at DESC)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS preferences (
                key TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Non-destructive additive migrations only — never drop user conversation history or EPUB editions
    }
}

@CapacitorPlugin(name = "NativeDatabase")
class NativeDatabasePlugin : Plugin() {

    private val dbHelper: Ai2EpubSqliteHelper by lazy { Ai2EpubSqliteHelper(context) }

    private fun epubStorageDir(): File {
        val dir = File(context.filesDir, "epubs")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun epubFileForKey(binaryStorageKey: String): File {
        val safeKey = binaryStorageKey.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        return File(epubStorageDir(), "$safeKey.epub")
    }

    @PluginMethod
    fun init(call: PluginCall) {
        dbHelper.writableDatabase
        epubStorageDir()
        call.resolve()
    }

    @PluginMethod
    fun listConversations(call: PluginCall) {
        try {
            val search = call.getString("search")?.trim()?.lowercase().orEmpty()
            val folderTag = call.getString("folderTag")?.trim().orEmpty()
            val offset = call.getInt("offset", 0) ?: 0
            val limit = call.getInt("limit", 500) ?: 500

            val db = dbHelper.readableDatabase
            val whereParts = mutableListOf<String>()
            val args = mutableListOf<String>()

            if (folderTag.isNotEmpty()) {
                whereParts.add("c.folder_tag = ?")
                args.add(folderTag)
            }
            if (search.isNotEmpty()) {
                val pattern = "%$search%"
                whereParts.add(
                    "(LOWER(c.title) LIKE ? OR LOWER(COALESCE(c.folder_tag, '')) LIKE ? OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND LOWER(m.raw_markdown) LIKE ?))"
                )
                args.add(pattern)
                args.add(pattern)
                args.add(pattern)
            }

            val whereSql = if (whereParts.isEmpty()) "" else "WHERE " + whereParts.joinToString(" AND ")

            val totalCursor = db.rawQuery("SELECT COUNT(*) FROM conversations c $whereSql", args.toTypedArray())
            val total = totalCursor.use { if (it.moveToFirst()) it.getInt(0) else 0 }

            val listArgs = args.toMutableList().apply {
                add(limit.toString())
                add(offset.toString())
            }
            val items = JSArray()
            db.rawQuery(
                "SELECT c.payload_json FROM conversations c $whereSql ORDER BY c.updated_at DESC LIMIT ? OFFSET ?",
                listArgs.toTypedArray()
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    items.put(JSObject(cursor.getString(0)))
                }
            }

            val res = JSObject()
            res.put("items", items)
            res.put("total", total)
            call.resolve(res)
        } catch (e: Exception) {
            call.reject("listConversations failed: ${e.message}")
        }
    }

    @PluginMethod
    fun getConversation(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("id is required")
        val db = dbHelper.readableDatabase
        val res = JSObject()
        db.rawQuery("SELECT payload_json FROM conversations WHERE id = ?", arrayOf(id)).use { cursor ->
            if (cursor.moveToFirst()) {
                res.put("item", JSObject(cursor.getString(0)))
            } else {
                res.put("item", JSObject.NULL)
            }
        }
        call.resolve(res)
    }

    @PluginMethod
    fun saveConversation(call: PluginCall) {
        val conv = call.getObject("conversation") ?: return call.reject("conversation is required")
        val id = conv.getString("id") ?: return call.reject("conversation.id is required")
        val values = ContentValues().apply {
            put("id", id)
            put("title", conv.getString("title") ?: "")
            put("folder_tag", conv.getString("folderTag"))
            put("updated_at", conv.getString("updatedAt") ?: "")
            put("payload_json", conv.toString())
        }
        dbHelper.writableDatabase.insertWithOnConflict("conversations", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        call.resolve()
    }

    @PluginMethod
    fun deleteConversation(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("id is required")
        val db = dbHelper.writableDatabase
        db.beginTransaction()
        try {
            db.delete("messages", "conversation_id = ?", arrayOf(id))
            db.delete("conversations", "id = ?", arrayOf(id))
            // Independent EPUB editions are preserved intentionally
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        call.resolve()
    }

    @PluginMethod
    fun getMessages(call: PluginCall) {
        val convId = call.getString("conversationId") ?: return call.reject("conversationId is required")
        val items = JSArray()
        dbHelper.readableDatabase.rawQuery(
            "SELECT payload_json FROM messages WHERE conversation_id = ? ORDER BY sequence_index ASC, created_at ASC",
            arrayOf(convId)
        ).use { cursor ->
            while (cursor.moveToNext()) {
                items.put(JSObject(cursor.getString(0)))
            }
        }
        val res = JSObject()
        res.put("items", items)
        call.resolve(res)
    }

    @PluginMethod
    fun saveMessage(call: PluginCall) {
        val msg = call.getObject("message") ?: return call.reject("message is required")
        val id = msg.getString("id") ?: return call.reject("message.id is required")
        val values = ContentValues().apply {
            put("id", id)
            put("conversation_id", msg.getString("conversationId") ?: "")
            put("sequence_index", msg.optInt("sequenceIndex", 0))
            put("created_at", msg.getString("createdAt") ?: "")
            put("raw_markdown", msg.getString("rawMarkdown") ?: "")
            put("payload_json", msg.toString())
        }
        dbHelper.writableDatabase.insertWithOnConflict("messages", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        call.resolve()
    }

    @PluginMethod
    fun deleteMessage(call: PluginCall) {
        val messageId = call.getString("messageId") ?: return call.reject("messageId is required")
        dbHelper.writableDatabase.delete("messages", "id = ?", arrayOf(messageId))
        call.resolve()
    }

    @PluginMethod
    fun deleteMessagesAfter(call: PluginCall) {
        val convId = call.getString("conversationId") ?: return call.reject("conversationId is required")
        val afterSeq = call.getInt("afterSequenceIndex") ?: return call.reject("afterSequenceIndex is required")
        dbHelper.writableDatabase.delete(
            "messages",
            "conversation_id = ? AND sequence_index > ?",
            arrayOf(convId, afterSeq.toString())
        )
        call.resolve()
    }

    @PluginMethod
    fun listAccounts(call: PluginCall) {
        val items = JSArray()
        dbHelper.readableDatabase.rawQuery(
            "SELECT payload_json FROM accounts ORDER BY provider_id ASC, label ASC",
            null
        ).use { cursor ->
            while (cursor.moveToNext()) {
                items.put(JSObject(cursor.getString(0)))
            }
        }
        call.resolve(JSObject().put("items", items))
    }

    @PluginMethod
    fun saveAccount(call: PluginCall) {
        val acc = call.getObject("account") ?: return call.reject("account is required")
        val values = ContentValues().apply {
            put("id", acc.getString("id") ?: "")
            put("provider_id", acc.getString("providerId") ?: "")
            put("label", acc.getString("label") ?: "")
            put("payload_json", acc.toString())
        }
        dbHelper.writableDatabase.insertWithOnConflict("accounts", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        call.resolve()
    }

    @PluginMethod
    fun deleteAccount(call: PluginCall) {
        val accountId = call.getString("accountId") ?: return call.reject("accountId is required")
        dbHelper.writableDatabase.delete("accounts", "id = ?", arrayOf(accountId))
        call.resolve()
    }

    @PluginMethod
    fun listModels(call: PluginCall) {
        val items = JSArray()
        dbHelper.readableDatabase.rawQuery("SELECT payload_json FROM models", null).use { cursor ->
            while (cursor.moveToNext()) {
                items.put(JSObject(cursor.getString(0)))
            }
        }
        call.resolve(JSObject().put("items", items))
    }

    @PluginMethod
    fun saveModels(call: PluginCall) {
        val list = call.getArray("models") ?: return call.resolve()
        val db = dbHelper.writableDatabase
        db.beginTransaction()
        try {
            for (i in 0 until list.length()) {
                val obj = list.getJSONObject(i)
                val values = ContentValues().apply {
                    put("composite_id", obj.getString("compositeId"))
                    put("provider_id", obj.getString("providerId"))
                    put("payload_json", obj.toString())
                }
                db.insertWithOnConflict("models", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        call.resolve()
    }

    @PluginMethod
    fun saveModel(call: PluginCall) {
        val model = call.getObject("model") ?: return call.reject("model is required")
        val values = ContentValues().apply {
            put("composite_id", model.getString("compositeId") ?: "")
            put("provider_id", model.getString("providerId") ?: "")
            put("payload_json", model.toString())
        }
        dbHelper.writableDatabase.insertWithOnConflict("models", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        call.resolve()
    }

    @PluginMethod
    fun deleteModel(call: PluginCall) {
        val compositeId = call.getString("compositeId") ?: return call.reject("compositeId is required")
        dbHelper.writableDatabase.delete("models", "composite_id = ?", arrayOf(compositeId))
        call.resolve()
    }

    @PluginMethod
    fun listEditions(call: PluginCall) {
        val convId = call.getString("conversationId")
        val items = JSArray()
        val cursor = if (!convId.isNullOrEmpty()) {
            dbHelper.readableDatabase.rawQuery(
                "SELECT payload_json FROM editions WHERE conversation_id = ? ORDER BY created_at DESC",
                arrayOf(convId)
            )
        } else {
            dbHelper.readableDatabase.rawQuery(
                "SELECT payload_json FROM editions ORDER BY created_at DESC",
                null
            )
        }
        cursor.use {
            while (it.moveToNext()) {
                items.put(JSObject(it.getString(0)))
            }
        }
        call.resolve(JSObject().put("items", items))
    }

    @PluginMethod
    fun getEdition(call: PluginCall) {
        val editionId = call.getString("editionId") ?: return call.reject("editionId is required")
        val res = JSObject()
        dbHelper.readableDatabase.rawQuery(
            "SELECT payload_json FROM editions WHERE id = ?",
            arrayOf(editionId)
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                res.put("item", JSObject(cursor.getString(0)))
            } else {
                res.put("item", JSObject.NULL)
            }
        }
        call.resolve(res)
    }

    @PluginMethod
    fun saveEdition(call: PluginCall) {
        val edition = call.getObject("edition") ?: return call.reject("edition is required")
        val epubBase64 = call.getString("epubBase64") ?: return call.reject("epubBase64 is required")
        val binaryKey = edition.getString("binaryStorageKey") ?: return call.reject("binaryStorageKey is required")
        try {
            val bytes = Base64.decode(epubBase64, Base64.DEFAULT)
            epubFileForKey(binaryKey).writeBytes(bytes)

            val values = ContentValues().apply {
                put("id", edition.getString("id") ?: "")
                put("conversation_id", edition.getString("conversationId") ?: "")
                put("binary_storage_key", binaryKey)
                put("created_at", edition.getString("createdAt") ?: "")
                put("payload_json", edition.toString())
            }
            dbHelper.writableDatabase.insertWithOnConflict("editions", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Failed to save EPUB edition: ${e.message}")
        }
    }

    @PluginMethod
    fun updateEditionMetadata(call: PluginCall) {
        val edition = call.getObject("edition") ?: return call.reject("edition is required")
        val values = ContentValues().apply {
            put("id", edition.getString("id") ?: "")
            put("conversation_id", edition.getString("conversationId") ?: "")
            put("binary_storage_key", edition.getString("binaryStorageKey") ?: "")
            put("created_at", edition.getString("createdAt") ?: "")
            put("payload_json", edition.toString())
        }
        dbHelper.writableDatabase.insertWithOnConflict("editions", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        call.resolve()
    }

    @PluginMethod
    fun getEditionBinary(call: PluginCall) {
        val binaryKey = call.getString("binaryStorageKey") ?: return call.reject("binaryStorageKey is required")
        val file = epubFileForKey(binaryKey)
        val res = JSObject()
        if (!file.exists()) {
            res.put("epubBase64", JSObject.NULL)
        } else {
            res.put("epubBase64", Base64.encodeToString(file.readBytes(), Base64.NO_WRAP))
        }
        call.resolve(res)
    }

    @PluginMethod
    fun deleteEdition(call: PluginCall) {
        val editionId = call.getString("editionId") ?: return call.reject("editionId is required")
        val db = dbHelper.writableDatabase
        var binaryKey: String? = null
        db.rawQuery("SELECT binary_storage_key FROM editions WHERE id = ?", arrayOf(editionId)).use {
            if (it.moveToFirst()) binaryKey = it.getString(0)
        }
        db.delete("editions", "id = ?", arrayOf(editionId))
        if (!binaryKey.isNullOrEmpty()) {
            epubFileForKey(binaryKey!!).delete()
        }
        call.resolve()
    }

    @PluginMethod
    fun getPreferences(call: PluginCall) {
        val res = JSObject()
        dbHelper.readableDatabase.rawQuery(
            "SELECT payload_json FROM preferences WHERE key = 'app_preferences'",
            null
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                res.put("value", JSObject(cursor.getString(0)))
            } else {
                res.put("value", JSObject.NULL)
            }
        }
        call.resolve(res)
    }

    @PluginMethod
    fun savePreferences(call: PluginCall) {
        val prefs = call.getObject("prefs") ?: return call.reject("prefs is required")
        val values = ContentValues().apply {
            put("key", "app_preferences")
            put("payload_json", prefs.toString())
        }
        dbHelper.writableDatabase.insertWithOnConflict("preferences", null, values, SQLiteDatabase.CONFLICT_REPLACE)
        call.resolve()
    }

    @PluginMethod
    fun getStorageStats(call: PluginCall) {
        val db = dbHelper.readableDatabase
        fun countOf(table: String): Int =
            db.rawQuery("SELECT COUNT(*) FROM $table", null).use { if (it.moveToFirst()) it.getInt(0) else 0 }

        val dbFileBytes = context.getDatabasePath("ai2epub_native.db").length()
        val epubBytes = epubStorageDir().listFiles()?.sumOf { it.length() } ?: 0L

        val res = JSObject()
        res.put("platform", "android")
        res.put("backendName", "Android Native SQLite (WAL) + App File Storage")
        res.put("conversationCount", countOf("conversations"))
        res.put("messageCount", countOf("messages"))
        res.put("editionCount", countOf("editions"))
        res.put("estimatedBytesUsed", dbFileBytes + epubBytes)
        call.resolve(res)
    }
}
