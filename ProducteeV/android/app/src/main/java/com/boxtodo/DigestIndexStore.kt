package com.boxtodo

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

class DigestIndexStore(private val files: File, private val legacy: File) {
    companion object {
        private val lock = Any()
    }

    fun directory(): File {
        val directory = File(files, "producteev")
        if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) {
            throw IOException("Private ProducteeV storage is unavailable")
        }
        return directory
    }

    private fun target() = File(directory(), "producteev-digests.json")

    fun read(): String? = synchronized(lock) {
        val target = target()
        if (!target.exists() && legacy.exists()) {
            replace(target, legacy.readBytes())
        }
        if (target.exists()) target.readText(Charsets.UTF_8) else null
    }

    fun write(expected: String?, text: String) = synchronized(lock) {
        val target = target()
        val current = if (target.exists()) target.readBytes() else null
        val original = expected?.toByteArray(Charsets.UTF_8)
        if (current == null && original != null ||
            current != null && (original == null || !current.contentEquals(original))) {
            throw IllegalStateException("The index changed; refresh and try again")
        }
        val replacement = text.toByteArray(Charsets.UTF_8)
        if (current == null || !current.contentEquals(replacement)) replace(target, replacement)
    }

    private fun replace(target: File, bytes: ByteArray) {
        val temporary = File.createTempFile("producteev-digests-", ".tmp", target.parentFile)
        var failure: Exception? = null
        try {
            FileOutputStream(temporary).use { output ->
                output.write(bytes)
                output.fd.sync()
            }
            Files.move(temporary.toPath(), target.toPath(),
                StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } catch (error: Exception) {
            failure = error
            throw error
        } finally {
            if (temporary.exists() && !temporary.delete()) {
                val error = IOException("Could not remove temporary ProducteeV index")
                if (failure != null) failure.addSuppressed(error) else throw error
            }
        }
    }
}
