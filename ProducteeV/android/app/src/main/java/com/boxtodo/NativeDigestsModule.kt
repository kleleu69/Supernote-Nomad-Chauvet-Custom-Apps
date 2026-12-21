package com.boxtodo

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.DatabaseUtils
import android.net.Uri
import android.os.Environment
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.UUID

/**
 * One auto-managed native overview per FILE_ID. No delete API or index dependency.
 * The body and managed source metadata of OUR entry are replaced on refresh.
 * Manual entries are never adopted based on title, path, content, or numeric ID.
 *
 * Installed-binary contract evidence, Nomad Chauvet.E103.2612031001.2605_release:
 * Knowledge 1.00.154 / 100154; APK SHA256
 * 8a62cb30147a314e15d742abc135e1e8796f711dd5bfd8645429859cde6b0955.
 * KnowledgeContentProvider: insert /knowledge/insert; update /knowledge/update/by_id
 * with ContentValues.id (NOT a URI suffix). Update ignores selection guards.
 * /knowledge accepts a SQL selection but does NOT bind selectionArgs; literals
 * below are escaped. Collection queries return raw rows/relative source paths;
 * ID queries reorganize the cursor, expanding paths and omitting sync fields.
 * Normalize source paths at the row boundary, before ownership/fingerprinting.
 * Audit intentionally retains the raw collection cursor for preservation proof.
 * KnowledgeDao_Impl: active queries exclude state=1; unique lookup is LIMIT 1.
 * We enumerate candidates instead; duplicates are errors, never auto-deleted.
 * KnowledgeFieldNameConstants: note source_type=2, content max=15000 UTF-16 units.
 * Provider performs path normalization, MD5/state changes and auto-sync scheduling.
 *
 * IMPORTANT SOURCE-LINK CONTRACT:
 * KnowledgeDetailFragment.setSourceInfo reads note_fileId, note_pageId, note_page.
 * LinkJumpView.getLinkClick additionally verifies an embedded note Digest anchor
 * when unique_identifier is nonempty. The regular insert route generates one
 * even if omitted; update/by_id restores the old ID when new metadata omits or
 * empties it (generates one if both are empty). An empty ID would be converted
 * to null by showJumpLinkPopWindow, allowing the no-anchor getLinkClick branch,
 * but normal provider CRUD does not let us retain that state for this row.
 * KnowledgeDetailFragment$14.isFilePageDigestExists scans native
 * text_type=4 boxes and compares text_digest_data's digest_id to unique_identifier.
 * SUPPORTED DISABLED SOURCE: setSourceInfo offsets 0x30c..0x320 require BOTH
 * note_pageId and note_fileId to attach the note source click listener. An absent
 * note_pageId takes 0x382: setOnClickListener(null), canNotDraw(true). Note name
 * and page attribution are set earlier from source_path and note_page.
 * We omit ONLY note_pageId, keeping source_type=2, source_path, source_page,
 * note_fileId, note_page, unique_identifier and all plugin ownership fields.
 * update/by_id accepts the supplied metadata (0xb44); it only enforces the
 * unique_identifier, not note_pageId. No note edits, fake source type, or anchor.
 * Old owned entries remain discoverable and are updated by the same numeric ID.
 * Inspection reports their actual old clickable state until synchronization.
 * Digest contents remain readable; source-page navigation stays in ProducteeV.
 *
 * Serialization is process-wide for plugin instances in the host, not a
 * transaction with other Android processes. Re-read identity before updates,
 * verify readback afterwards, and surface conflicts. Concurrent edits to OUR
 * auto-managed body need not survive refresh. No private vendor DB writes.
 */
class NativeDigestsModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
    override fun getName() = "NativeDigests"

    companion object {
        private val WRITER = Any()
        private const val PACKAGE = "com.ratta.supernote.knowledge"
        private const val OWNER = "com.boxtodo.nativeDigests.v1"
        private const val COMMENT = "ProducteeV auto-managed overview - replaced on refresh."
        private val KNOWLEDGE = Uri.parse("content://$PACKAGE.provider/knowledge")
        private val INSERT = Uri.parse("$KNOWLEDGE/insert")
        private val UPDATE = Uri.parse("$KNOWLEDGE/update/by_id")
        private val REQUIRED_COLUMNS = listOf(
            "id", "content", "source_type", "source_path", "source_page", "metadata",
            "comment_str", "last_modified_time"
        )
    }

    private class Failure(val code: String, message: String) : Exception(message)
    private fun fail(code: String, message: String): Nothing =
        throw Failure("E_NATIVE_DIGEST_$code", message)

    private data class Note(
        val path: String, val fileId: String, val pageId: String,
        val size: Long, val modified: Long
    )
    private data class Row(
        val id: Long, val content: String, val sourceType: Int, val path: String,
        val page: String, val metadata: JSONObject, val comment: String, val modified: Long
    )
    private data class Saved(val token: String, val id: Long, val fingerprint: String)

    private val preferences by lazy {
        // Host-private, deliberately NOT producteev-digests.json or JS index state.
        context.getSharedPreferences("producteev_native_digests_v1", Context.MODE_PRIVATE)
    }

    private fun hash(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it.toInt() and 255) }

    private fun identity(note: Note) = "producteev.overview.v1." + hash(note.fileId)

    private fun readU32(file: RandomAccessFile): Long =
        (file.readUnsignedByte().toLong() or
            (file.readUnsignedByte().toLong() shl 8) or
            (file.readUnsignedByte().toLong() shl 16) or
            (file.readUnsignedByte().toLong() shl 24))

    private fun block(file: RandomAccessFile, address: Long, size: Long): String {
        if (address <= 0 || address > size - 4) fail("NOTE", "Invalid note metadata address")
        file.seek(address)
        val length = readU32(file)
        if (length !in 1..4_000_000L || length > size - address - 4) {
            fail("NOTE", "Invalid note metadata block")
        }
        val bytes = ByteArray(length.toInt())
        file.readFully(bytes)
        return String(bytes, Charsets.ISO_8859_1)
    }

    private fun note(path: String): Note {
        if (!path.startsWith("/") || path.contains('\u0000')) fail("NOTE", "Expected an absolute .note path")
        val file = File(path).canonicalFile
        if (!file.extension.equals("note", true) || !file.isFile || !file.canRead()) {
            fail("NOTE", "Expected a readable .note file")
        }
        val size = file.length()
        val modified = file.lastModified()
        if (size < 8) fail("NOTE", "Truncated note metadata")
        return RandomAccessFile(file, "r").use { input ->
            val head = ByteArray(minOf(size, 4096L).toInt())
            input.readFully(head)
            val fileId = Regex("<FILE_ID:([^>]+)>").find(String(head, Charsets.ISO_8859_1))
                ?.groupValues?.get(1) ?: fail("NOTE", "Note FILE_ID is unavailable")
            input.seek(size - 4)
            val footer = block(input, readU32(input), size)
            val pageAddress = Regex("<PAGE1:(\\d+)>").find(footer)?.groupValues?.get(1)?.toLongOrNull()
                ?: fail("NOTE", "First note page is unavailable")
            val pageId = Regex("<PAGEID:([^>]+)>").find(block(input, pageAddress, size))
                ?.groupValues?.get(1) ?: fail("NOTE", "First note PAGEID is unavailable")
            if (size != file.length() || modified != file.lastModified()) {
                fail("NOTE_CHANGED", "Note changed while reading source identifiers; refresh again")
            }
            Note(file.path, fileId, pageId, size, modified)
        }
    }

    private fun stable(note: Note) {
        if (this.note(note.path) != note) fail("NOTE_CHANGED", "Note changed during synchronization; refresh again")
    }

    private fun capabilities(): WritableMap {
        val info = context.packageManager.getPackageInfo(PACKAGE, 0)
        val provider = context.packageManager.resolveContentProvider("$PACKAGE.provider", 0)
            ?: fail("PROVIDER", "Native Digest provider is unavailable")
        if (provider.packageName != PACKAGE) fail("SCHEMA", "Unexpected native Digest provider package")
        val columns = context.contentResolver.query(KNOWLEDGE, null, "0", null, null)?.use {
            it.columnNames.toList()
        } ?: fail("PROVIDER", "Native Digest provider returned a null cursor")
        if (!columns.containsAll(REQUIRED_COLUMNS)) fail("SCHEMA", "Unrecognized native Digest cursor schema")
        return Arguments.createMap().apply {
            putBoolean("crudImplemented", true)
            putBoolean("writePermissionVerified", false) // Only a real write can establish this.
            putBoolean("openabilityVerified", false) // Parent's native UI check, never inferred from CRUD.
            putBoolean("crossProcessAtomic", false)
            putString("sourceLinkPolicy", "disabled-no-embedded-anchor")
            putString("providerUri", KNOWLEDGE.toString())
            putString("insertUri", INSERT.toString())
            putString("updateUri", UPDATE.toString())
            putString("packageName", PACKAGE)
            putString("versionName", info.versionName)
            @Suppress("DEPRECATION")
            putInt("versionCode", info.versionCode)
            @Suppress("DEPRECATION")
            putBoolean("matchesInspectedVersion", info.versionCode == 100154 && info.versionName == "1.00.154")
            putArray("columns", Arguments.fromList(columns))
            putString("ownershipStorage", "host SharedPreferences: producteev_native_digests_v1")
        }
    }

    private fun rows(uri: Uri = KNOWLEDGE, selection: String? = null): List<Row> {
        return context.contentResolver.query(uri, null, selection, null, null)?.use { cursor ->
            val columns = REQUIRED_COLUMNS.associateWith { cursor.getColumnIndexOrThrow(it) }
            val result = mutableListOf<Row>()
            fun text(name: String) = cursor.getString(columns.getValue(name)) ?: ""
            while (cursor.moveToNext()) {
                val metadata = try {
                    JSONObject(text("metadata").ifBlank { "{}" })
                } catch (_: Exception) {
                    fail("CONFLICT", "A queried Digest row has malformed metadata; nothing was adopted")
                }
                result.add(Row(
                    cursor.getLong(columns.getValue("id")), text("content"),
                    cursor.getInt(columns.getValue("source_type")), sourcePath(text("source_path")),
                    text("source_page"), metadata, text("comment_str"),
                    cursor.getLong(columns.getValue("last_modified_time"))
                ))
            }
            result
        } ?: fail("PROVIDER", "Native Digest query returned a null cursor")
    }

    private fun sourcePath(path: String): String = try {
        NativeDigestSourcePaths.resolve(path, Environment.getExternalStorageDirectory())
    } catch (_: IllegalArgumentException) {
        fail("SCHEMA", "Unrecognized relative native Digest source path; nothing was adopted")
    }

    private fun byId(id: Long): Row? {
        val found = rows(ContentUris.withAppendedId(KNOWLEDGE, id))
        if (found.size > 1 || found.any { it.id != id }) fail("SCHEMA", "Unexpected Digest ID lookup result")
        return found.singleOrNull()
    }

    /**
     * Preservation evidence: hash ALL provider-visible fields, not just content.
     * Manual text/metadata/paths are never returned or logged. Hidden native
     * state, tags and handwriting-file bytes are outside this provider snapshot.
     * This is a read-only point-in-time audit, not a lock on the native app.
     */
    private fun audit(): WritableMap {
        val entries = Arguments.createArray()
        val columns = context.contentResolver.query(KNOWLEDGE, null, null, null, null)?.use { cursor ->
            val idColumn = cursor.getColumnIndexOrThrow("id")
            val contentColumn = cursor.getColumnIndexOrThrow("content")
            val orderedColumns = cursor.columnNames.sorted()
            val indices = orderedColumns.map { cursor.getColumnIndexOrThrow(it) }
            while (cursor.moveToNext()) {
                val encoded = StringBuilder()
                for ((offset, name) in orderedColumns.withIndex()) {
                    encoded.append(name.length).append(':').append(name)
                    val column = indices[offset]
                    encoded.append(':').append(cursor.getType(column)).append(':')
                    val value = if (cursor.isNull(column)) "" else cursor.getString(column)
                    encoded.append(value.length).append(':').append(value)
                }
                entries.pushMap(Arguments.createMap().apply {
                    putString("id", cursor.getLong(idColumn).toString())
                    putString("contentFingerprint", hash(cursor.getString(contentColumn) ?: ""))
                    putString("rowFingerprint", hash(encoded.toString()))
                })
            }
            orderedColumns
        } ?: fail("PROVIDER", "Native Digest audit returned a null cursor")
        return Arguments.createMap().apply {
            putString("algorithm", "SHA-256")
            putString("scope", "active provider-visible rows and fields; excludes deleted rows, tags and handwriting-file bytes")
            putDouble("capturedAt", System.currentTimeMillis().toDouble())
            putArray("columns", Arguments.fromList(columns))
            putArray("rows", entries)
        }
    }

    private fun candidates(note: Note): List<Row> {
        val key = DatabaseUtils.sqlEscapeString(identity(note))
        val owner = DatabaseUtils.sqlEscapeString(OWNER)
        val fileId = DatabaseUtils.sqlEscapeString(note.fileId)
        // Do NOT use by_unique_identifier: that route hides duplicates with LIMIT 1.
        return rows(selection = "(instr(metadata, $key) > 0 OR " +
            "(instr(metadata, $owner) > 0 AND instr(metadata, $fileId) > 0))")
            .filter {
                it.metadata.optString("unique_identifier") == identity(note) ||
                    (it.metadata.optString("producteev_owner") == OWNER &&
                        it.metadata.optString("producteev_note_file_id") == note.fileId)
            }
    }

    private fun requireOwned(row: Row, note: Note, token: String? = null) {
        val m = row.metadata
        val rowToken = m.optString("producteev_token")
        val validToken = try { UUID.fromString(rowToken).toString() == rowToken } catch (_: Exception) { false }
        if (row.id <= 0 || row.sourceType != 2 || !validToken ||
            m.optString("unique_identifier") != identity(note) ||
            m.optString("producteev_owner") != OWNER ||
            m.optInt("producteev_schema") != 1 || !m.optBoolean("producteev_auto_managed") ||
            m.optString("producteev_note_file_id") != note.fileId ||
            m.optString("note_fileId") != note.fileId ||
            (token != null && token != rowToken)) {
            fail("OWNERSHIP_CONFLICT", "Digest row ${row.id} does not match this plugin's note ownership; not modified")
        }
        // Renames are supported, but two extant copies with the same FILE_ID
        // must not silently fight over the same generated overview.
        if (row.path.isNotBlank()) {
            val old = File(row.path).canonicalFile
            if (old.path != note.path && old.isFile) {
                fail("NOTE_ID_COLLISION", "The owned Digest still points to another existing note path")
            }
        }
    }

    private fun load(key: String): Saved? {
        val text = preferences.getString(key, null) ?: return null
        try {
            val saved = JSONObject(text)
            val token = saved.getString("token")
            if (UUID.fromString(token).toString() != token) error("Invalid ownership token")
            val id = saved.getLong("id")
            val fingerprint = saved.getString("fingerprint")
            if (id < 0 || (fingerprint.isNotEmpty() && !Regex("[0-9a-f]{64}").matches(fingerprint))) {
                error("Invalid ownership record")
            }
            return Saved(token, id, fingerprint)
        } catch (_: Exception) {
            fail("PERSISTENCE", "Native Digest ownership record is corrupt; refusing to replace it")
        }
    }

    private fun save(key: String, saved: Saved) {
        val value = JSONObject().put("token", saved.token).put("id", saved.id)
            .put("fingerprint", saved.fingerprint).toString()
        if (!preferences.edit().putString(key, value).commit()) {
            fail("PERSISTENCE", "Could not durably save native Digest ownership; retry will re-query before writing")
        }
    }

    private fun existing(note: Note, saved: Saved?): Row? {
        val found = candidates(note)
        if (found.size > 1) {
            fail("DUPLICATES", "Multiple native overviews for this note: ${found.joinToString { it.id.toString() }}; none modified")
        }
        // A saved numeric ID is never authority to overwrite a row.
        val tracked = saved?.id?.takeIf { it > 0 }?.let { byId(it) }
        if (tracked != null) requireOwned(tracked, note, saved?.token)
        val row = found.singleOrNull()
        if (row != null) requireOwned(row, note, saved?.token)
        if (tracked != null && row?.id != tracked.id) {
            fail("CONFLICT", "Digest ownership lookup and persisted ID disagree; none modified")
        }
        return row
    }

    private fun fingerprint(row: Row): String {
        val m = row.metadata
        val fields = listOf(
            row.content, row.sourceType.toString(), File(row.path).canonicalPath, row.page,
            row.comment, m.optString("unique_identifier"), m.optString("producteev_owner"),
            m.optString("producteev_token"), m.optString("producteev_note_file_id"),
            m.optString("note_fileId"), m.optString("note_pageId"), m.optString("note_page")
        )
        // Length prefixes avoid ambiguous concatenation of arbitrary summary text.
        return hash(fields.joinToString("") { "${it.length}:$it" })
    }

    private fun desired(note: Note, token: String, text: String, old: Row?): Row {
        val metadata = JSONObject(old?.metadata?.toString() ?: "{}")
            .put("unique_identifier", identity(note))
            .put("producteev_owner", OWNER).put("producteev_schema", 1)
            .put("producteev_auto_managed", true).put("producteev_token", token)
            .put("producteev_note_file_id", note.fileId)
            .put("note_fileId", note.fileId).put("note_page", "1")
        // Native consumer intentionally displays attribution without a source
        // click when note_pageId is absent. Never add a visible note textbox.
        metadata.remove("note_pageId")
        return Row(old?.id ?: 0, text, 2, note.path, "1", metadata, COMMENT, old?.modified ?: 0)
    }

    private fun values(row: Row) = ContentValues().apply {
        put("content", row.content)
        put("source_type", row.sourceType)
        put("source_path", row.path) // Provider stores relative paths; only ID queries expand them.
        put("source_page", row.page)
        put("metadata", row.metadata.toString())
        put("comment_str", row.comment)
        // Leave categories, handwriting, creation time and sync bookkeeping alone.
    }

    /**
     * Same source namespace on both provider routes, never relative to the host CWD.
     * KnowledgeFieldNameConstants.getInnerAbsolutePath expands these exact roots.
     * Unknown relative paths are a schema error, not permission to guess a source.
     */
    internal object NativeDigestSourcePaths {
        private val roots = listOf(
            "Document", "EXPORT", "MyStyle", "Note", "SCREENSHOT", "INBOX",
            "Android/data/com.ratta.supernote.serverlink/files/sync"
        )

        fun resolve(path: String, externalRoot: File): String {
            if (path.isEmpty()) return path
            val source = File(path)
            if (source.isAbsolute) return source.canonicalPath
            require(roots.any { path.startsWith("$it/") }) { "Unrecognized relative Digest source path" }
            return File(externalRoot, path).canonicalPath
        }
    }

    private fun nativeSourceClickable(row: Row): Boolean =
        row.metadata.optString("note_fileId").isNotEmpty() &&
            row.metadata.optString("note_pageId").isNotEmpty()

    private fun rowReport(row: Row): WritableMap = Arguments.createMap().apply {
        putString("id", row.id.toString()) // No JS loss of precision for SQLite IDs.
        putString("rowUri", ContentUris.withAppendedId(KNOWLEDGE, row.id).toString())
        putString("content", row.content) // Only called for verified owned rows.
        putString("fingerprint", fingerprint(row))
        putString("sourcePath", row.path)
        putInt("sourceType", row.sourceType)
        putString("sourcePage", row.page)
        putString("fileId", row.metadata.optString("note_fileId"))
        putString("pageId", row.metadata.optString("note_pageId").takeIf { it.isNotEmpty() })
        putBoolean("nativeSourceClickable", nativeSourceClickable(row))
        putString("nativeDigestIdentifier", row.metadata.optString("unique_identifier"))
        putString("owner", row.metadata.optString("producteev_owner"))
        putDouble("lastModifiedTime", row.modified.toDouble())
    }

    private fun sourceReport(note: Note, row: Row?): WritableMap = Arguments.createMap().apply {
        putString("identity", identity(note))
        putString("sourcePath", note.path)
        putInt("sourceType", 2)
        putString("sourcePage", "1")
        putString("fileId", note.fileId)
        putString("pageId", note.pageId) // Note evidence, NOT a native Digest page association.
        putBoolean("openabilityVerified", false)
        if (row == null) {
            putString("sourceLinkStatus", "not-synced")
            putNull("nativeSourceClickable")
        } else {
            val clickable = nativeSourceClickable(row)
            putString("sourceLinkStatus",
                if (clickable) "requires-embedded-digest-anchor" else "disabled-no-embedded-anchor")
            putBoolean("nativeSourceClickable", clickable)
        }
    }

    private fun reject(promise: Promise, error: Exception, stage: String, mayHaveWritten: Boolean) {
        val code = when (error) {
            is Failure -> error.code
            is SecurityException -> "E_NATIVE_DIGEST_PERMISSION"
            else -> "E_NATIVE_DIGEST_PROVIDER"
        }
        promise.reject(code, "${error.javaClass.simpleName}: ${error.message}", error,
            Arguments.createMap().apply {
                putString("stage", stage)
                putBoolean("mayHaveWritten", mayHaveWritten)
                putString("recovery", "Re-query with inspectNativeDigest; do not delete rows or clear ownership to retry.")
            })
    }

    @ReactMethod
    fun getNativeDigestCapabilities(promise: Promise) {
        synchronized(WRITER) {
            try { promise.resolve(capabilities().apply { putMap("audit", audit()) }) }
            catch (error: Exception) { reject(promise, error, "capabilities", false) }
        }
    }

    /** Read-only; no preferences commits and no provider mutations. */
    @ReactMethod
    fun inspectNativeDigest(path: String, promise: Promise) {
        synchronized(WRITER) {
            try {
                val note = note(path)
                val info = capabilities()
                val preservation = audit()
                val saved = load(identity(note))
                val row = existing(note, saved)
                stable(note)
                val report = sourceReport(note, row)
                report.putMap("capabilities", info)
                report.putMap("audit", preservation)
                report.putBoolean("ownershipRecordPresent", saved != null)
                report.putString("persistedId", saved?.id?.takeIf { it > 0 }?.toString())
                report.putString("persistedFingerprint", saved?.fingerprint)
                report.putInt("ownedDigestCount", if (row == null) 0 else 1)
                if (row == null) report.putNull("row") else report.putMap("row", rowReport(row))
                promise.resolve(report)
            } catch (error: Exception) { reject(promise, error, "inspection", false) }
        }
    }

    @ReactMethod
    fun openDigestApp(promise: Promise) {
        try {
            val intent = context.packageManager.getLaunchIntentForPackage(PACKAGE)
                ?: fail("UNAVAILABLE", "The native Digest app is not available")
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            promise.resolve(true)
        } catch (error: Exception) { reject(promise, error, "open-native-app", false) }
    }

    @ReactMethod
    fun syncNativeDigest(path: String, text: String, promise: Promise) {
        synchronized(WRITER) {
            var stage = "preflight"
            var mayHaveWritten = false
            try {
                if (text.isBlank() || text.length > 15000) fail("INPUT", "Digest text must contain 1..15000 UTF-16 units")
                val note = note(path)
                capabilities()
                val key = identity(note)
                val saved = load(key)
                var row = existing(note, saved)
                val token = saved?.token ?: row?.metadata?.getString("producteev_token") ?: UUID.randomUUID().toString()
                val wanted = desired(note, token, text, row)
                val expected = fingerprint(wanted)
                // Commit intent BEFORE any insert. A crash/ambiguous provider
                // response is recovered via the same key+token, not a second row.
                stage = "ownership-journal"
                save(key, Saved(token, row?.id ?: 0, saved?.fingerprint ?: ""))
                stable(note)
                val status: String
                if (row == null) {
                    stage = "insert"
                    mayHaveWritten = true
                    val inserted = context.contentResolver.insert(INSERT, values(wanted))
                        ?: fail("WRITE", "Digest insert returned null; inspect before retrying")
                    val id = ContentUris.parseId(inserted)
                    if (id <= 0) fail("WRITE", "Digest insert returned an invalid ID; inspect before retrying")
                    row = byId(id) ?: fail("READBACK", "Inserted Digest row is not readable")
                    status = "created"
                } else {
                    stage = "identity-recheck"
                    val current = byId(row.id) ?: fail("CONFLICT", "Owned Digest disappeared before refresh")
                    requireOwned(current, note, token)
                    stable(note)
                    if (fingerprint(current) == expected) {
                        row = current
                        status = "unchanged"
                    } else {
                        stage = "update"
                        val update = values(wanted).apply { put("id", current.id) }
                        mayHaveWritten = true
                        val count = context.contentResolver.update(UPDATE, update, null, null)
                        if (count != 1) fail("WRITE", "Expected one updated Digest row; provider reported $count")
                        row = byId(current.id) ?: fail("READBACK", "Updated Digest row is not readable")
                        status = "updated"
                    }
                }
                stage = "readback"
                val verified = row ?: fail("READBACK", "No native Digest readback")
                requireOwned(verified, note, token)
                if (nativeSourceClickable(verified)) {
                    fail("READBACK", "Native provider retained a clickable source association; inspect before retrying")
                }
                if (fingerprint(verified) != expected) fail("READBACK", "Native Digest readback differs from requested overview")
                val matches = candidates(note)
                if (matches.size != 1 || matches.single().id != verified.id) {
                    fail("DUPLICATES", "Native Digest ownership is not unique after $status; no rows were deleted")
                }
                requireOwned(matches.single(), note, token)
                if (fingerprint(matches.single()) != expected) fail("READBACK", "Native Digest changed during verification")
                stable(note)
                stage = "ownership-confirmation"
                save(key, Saved(token, verified.id, expected))
                promise.resolve(sourceReport(note, matches.single()).apply {
                    putString("status", status)
                    putBoolean("readbackVerified", true)
                    putBoolean("sourceAssociationVerified", false) // Native page association intentionally omitted.
                    putBoolean("sourceAttributionVerified", true)
                    putBoolean("recoveredOwnership", verified.id != saved?.id && status != "created")
                    putMap("row", rowReport(matches.single()))
                })
            } catch (error: Exception) { reject(promise, error, stage, mayHaveWritten) }
        }
    }
}
