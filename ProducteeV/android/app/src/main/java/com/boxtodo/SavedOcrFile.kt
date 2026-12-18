package com.boxtodo

import java.io.RandomAccessFile

internal object SavedOcrFile {
    fun read(path: String): List<ByteArray> = RandomAccessFile(path, "r").use { file ->
        require(file.length() >= 4) { "Truncated note" }
        file.seek(file.length() - 4)
        val footer = String(block(file, u32(file)), Charsets.ISO_8859_1)
        val entries = Regex("<PAGE(\\d+):(\\d+)>").findAll(footer).toList()
        require(entries.isNotEmpty()) { "No note pages in footer" }
        entries.mapIndexed { index, entry ->
            require(entry.groupValues[1].toInt() == index + 1) { "Noncontiguous note pages" }
            val metadata = String(block(file, entry.groupValues[2].toLong()), Charsets.ISO_8859_1)
            val address = Regex("<RECOGNTEXT:(\\d+)>").find(metadata)?.groupValues?.get(1)?.toLong()
            if (address == null || address == 0L) byteArrayOf() else block(file, address)
        }
    }

    private fun u32(file: RandomAccessFile): Long =
        Integer.toUnsignedLong(Integer.reverseBytes(file.readInt()))

    private fun block(file: RandomAccessFile, address: Long): ByteArray {
        require(address > 0 && address <= file.length() - 4) { "Invalid note block address" }
        file.seek(address)
        val length = u32(file)
        require(length <= 4_000_000 && length <= file.length() - address - 4) { "Invalid note block length" }
        return ByteArray(length.toInt()).also { file.readFully(it) }
    }
}
