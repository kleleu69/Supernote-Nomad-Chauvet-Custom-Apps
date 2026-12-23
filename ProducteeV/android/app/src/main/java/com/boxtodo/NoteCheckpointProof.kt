package com.boxtodo

import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest

internal object NoteCheckpointProof {
    private const val SIGNATURE = "noteSN_FILE_VER_20260016"
    private const val MAX_BLOCK = 4_000_000L
    private val pageKey = Regex("PAGE([1-9][0-9]*)")
    private val titleKey = Regex("TITLE_([0-9]{4})[0-9]{8,}")
    private val outgoingLinkKey = Regex("LINKO_([0-9]{4})[0-9]{16}")
    private val digestPattern = Regex("[0-9a-f]{64}")
    private const val FILE_FEATURE = "FILE_FEATURE"
    private val viewState = Regex("<FINALOPERATION_(?:PAGE|LAYER):[^>]*>")

    data class Anchor(val length: Long, val digest: String)
    data class Comparison(val reusablePages: Int, val pageCount: Int, val reason: String)

    private class UnsupportedFormat : Exception()

    fun capture(file: File): Anchor? = stableRead(file) { input, length ->
        try {
            footer(input, length)
            Anchor(length, digest(input, length))
        } catch (_: UnsupportedFormat) {
            null
        }
    }

    fun compare(file: File, anchor: Anchor): Comparison = stableRead(file) { input, length ->
        require(validAnchor(anchor)) { "Invalid note checkpoint anchor" }
        try {
            val current = footer(input, length)
            if (anchor.length > length || digest(input, anchor.length) != anchor.digest) {
                Comparison(0, current.pageCount, "existing note bytes changed")
            } else {
                val unchanged = unchangedPages(input, footer(input, anchor.length), current)
                Comparison(unchanged.indices.firstOrNull { unchanged[it] != it } ?: unchanged.size,
                    current.pageCount, "verified append-only note prefix")
            }
        } catch (_: UnsupportedFormat) {
            Comparison(0, 0, "unsupported note format")
        }
    }

    /**
     * Compares several earlier anchors against one stable snapshot of the note and also anchors
     * that same snapshot, so reuse decisions and the next baseline describe identical bytes.
     */
    data class PageProof(val unchangedPages: List<Int>, val reason: String)
    data class SnapshotProof(val anchor: Anchor?, val pageCount: Int, val results: List<PageProof>)

    fun compareAll(file: File, anchors: List<Anchor>): SnapshotProof = stableRead(file) { input, length ->
        anchors.forEach { require(validAnchor(it)) { "Invalid note checkpoint anchor" } }
        val current = try {
            footer(input, length)
        } catch (_: UnsupportedFormat) {
            return@stableRead SnapshotProof(null, 0, anchors.map { PageProof(emptyList(), "unsupported note format") })
        }
        val usable = anchors.filter { it.length <= length }.map { it.length }
        val digests = digests(input, usable + length)
        val results = anchors.map { anchor ->
            when {
                anchor.length > length -> PageProof(emptyList(), "note is shorter than its checkpoint")
                digests[anchor.length] != anchor.digest -> PageProof(emptyList(), "existing note bytes changed")
                else -> try {
                    PageProof(unchangedPages(input, footer(input, anchor.length), current), "verified append-only note prefix")
                } catch (_: UnsupportedFormat) {
                    PageProof(emptyList(), "unsupported note format")
                }
            }
        }
        SnapshotProof(Anchor(length, digests.getValue(length)), current.pageCount, results)
    }

    private fun validAnchor(anchor: Anchor) =
        anchor.length >= SIGNATURE.length + 8 && digestPattern.matches(anchor.digest)

    /** Zero-based pages whose own metadata is identical; any unattributable change invalidates every page. */
    private fun unchangedPages(input: RandomAccessFile, previous: Footer, current: Footer): List<Int> {
        val limit = maxOf(previous.pageCount, current.pageCount)
        val changed = mutableSetOf<Int>()
        for (key in previous.tags.keys + current.tags.keys) {
            if (previous.tags[key] == current.tags[key]) continue
            if (key == FILE_FEATURE && sameFileSettings(input, previous.tags[key], current.tags[key])) continue
            val page = changedPage(key)
            if (page == null || page > limit) return emptyList()
            changed.add(page)
        }
        return (1..minOf(previous.pageCount, current.pageCount)).filter { it !in changed }.map { it - 1 }
    }

    /**
     * The shared file block also records which page was last viewed, which changes when the user merely
     * navigates. Every other shared setting (such as the recognition language) still invalidates all pages.
     */
    private fun sameFileSettings(input: RandomAccessFile, previous: String?, current: String?): Boolean {
        val before = fileSettings(input, previous) ?: return false
        return before == fileSettings(input, current)
    }

    private fun fileSettings(input: RandomAccessFile, address: String?): String? {
        val location = address?.toLongOrNull() ?: return null
        if (location < SIGNATURE.length || location > input.length() - 12) return null
        input.seek(location)
        val size = readU32(input)
        if (size > MAX_BLOCK || location + 4 + size > input.length()) return null
        val bytes = ByteArray(size.toInt())
        input.readFully(bytes)
        return String(bytes, Charsets.ISO_8859_1).replace(viewState, "")
    }

    private data class Footer(val tags: Map<String, String>, val pageCount: Int)

    private fun changedPage(key: String): Int? {
        val match = pageKey.matchEntire(key) ?: titleKey.matchEntire(key) ?: outgoingLinkKey.matchEntire(key)
        val page = match?.groupValues?.get(1)?.toIntOrNull() ?: return null
        return page.takeIf { it > 0 }
    }

    private fun footer(input: RandomAccessFile, length: Long): Footer {
        if (length < SIGNATURE.length + 8 || length > input.length()) throw UnsupportedFormat()
        input.seek(0)
        val signature = ByteArray(SIGNATURE.length)
        input.readFully(signature)
        if (String(signature, Charsets.US_ASCII) != SIGNATURE) throw UnsupportedFormat()
        input.seek(length - 8)
        val tail = ByteArray(4)
        input.readFully(tail)
        if (String(tail, Charsets.US_ASCII) != "tail") throw UnsupportedFormat()
        val address = readU32(input)
        if (address < SIGNATURE.length || address > length - 12) throw UnsupportedFormat()
        input.seek(address)
        val size = readU32(input)
        if (size > MAX_BLOCK || address + 4 + size != length - 8) throw UnsupportedFormat()
        val bytes = ByteArray(size.toInt())
        input.readFully(bytes)
        val text = String(bytes, Charsets.ISO_8859_1)
        val tags = linkedMapOf<String, String>()
        var index = 0
        while (index < text.length) {
            if (text[index] != '<') throw UnsupportedFormat()
            val colon = text.indexOf(':', index + 1)
            val end = text.indexOf('>', index + 1)
            if (colon <= index + 1 || end <= colon || text.indexOf('<', index + 1).let { it in 0 until end }) {
                throw UnsupportedFormat()
            }
            val key = text.substring(index + 1, colon)
            if (tags.put(key, text.substring(colon + 1, end)) != null) throw UnsupportedFormat()
            index = end + 1
        }
        if (tags.keys.any { it.startsWith("PAGE") && !pageKey.matches(it) }) throw UnsupportedFormat()
        val pages = tags.keys.mapNotNull { pageKey.matchEntire(it)?.groupValues?.get(1)?.toIntOrNull() }.sorted()
        if (pages.isEmpty() || pages.size > 9999 || pages != (1..pages.size).toList()) throw UnsupportedFormat()
        val addresses = pages.map { page ->
            val pageAddress = tags["PAGE$page"]?.toLongOrNull() ?: throw UnsupportedFormat()
            if (pageAddress < SIGNATURE.length || pageAddress > address - 4) throw UnsupportedFormat()
            input.seek(pageAddress)
            val pageSize = readU32(input)
            if (pageSize > MAX_BLOCK || pageAddress + 4 + pageSize > address) throw UnsupportedFormat()
            pageAddress
        }
        if (addresses.toSet().size != addresses.size) throw UnsupportedFormat()
        return Footer(tags, pages.size)
    }

    private fun readU32(input: RandomAccessFile): Long =
        Integer.toUnsignedLong(Integer.reverseBytes(input.readInt()))

    private fun digest(input: RandomAccessFile, length: Long): String = digests(input, listOf(length)).getValue(length)

    /** SHA-256 of each requested prefix length, computed in one pass over the note. */
    private fun digests(input: RandomAccessFile, lengths: List<Long>): Map<Long, String> {
        input.seek(0)
        val hash = MessageDigest.getInstance("SHA-256")
        val bytes = ByteArray(64 * 1024)
        val results = HashMap<Long, String>()
        var position = 0L
        for (target in lengths.distinct().sorted()) {
            while (position < target) {
                val read = input.read(bytes, 0, minOf(bytes.size.toLong(), target - position).toInt())
                if (read < 0) throw IllegalStateException("Note changed while reading checkpoint proof")
                hash.update(bytes, 0, read)
                position += read
            }
            results[target] = (hash.clone() as MessageDigest).digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
        }
        return results
    }

    private inline fun <T> stableRead(file: File, read: (RandomAccessFile, Long) -> T): T {
        require(file.isFile && file.canRead()) { "Cannot read note metadata" }
        val modified = file.lastModified()
        return RandomAccessFile(file, "r").use { input ->
            val length = input.length()
            val result = read(input, length)
            check(file.length() == length && file.lastModified() == modified) {
                "Note changed while reading checkpoint proof"
            }
            result
        }
    }
}
