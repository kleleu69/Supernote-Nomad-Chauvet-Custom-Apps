package com.supernote.storagerouter

import android.content.Context
import android.os.Environment
import android.os.StatFs
import android.os.storage.StorageManager
import com.supernote.storagerouter.routing.Volume
import com.supernote.storagerouter.routing.hasCollision
import java.io.File
import java.io.IOException

data class Card(val root: File, val readWrite: Boolean)
data class Snapshot(val internal: Volume, val cards: List<Card>, val removable: List<Volume>)

/** No UUID constants or /mnt aliases. Android 11's StorageVolume supplies the live root. */
class StorageAccess(private val context: Context) {
    val internalNote = File("/storage/emulated/0/Note")

    fun cards(): List<Card> =
        context.getSystemService(StorageManager::class.java).storageVolumes
            .filter { !it.isPrimary && it.isRemovable &&
                it.state in listOf(Environment.MEDIA_MOUNTED, Environment.MEDIA_MOUNTED_READ_ONLY) }
            .map { volume ->
                val root = volume.directory ?: throw IOException("Mounted SD has no accessible directory. Remount it and refresh.")
                val canonical = root.canonicalFile
                if (canonical.parent != "/storage" || canonical.name in listOf("emulated", "self")) {
                    throw IOException("Unexpected removable storage path. Cannot safely select an SD destination.")
                }
                Card(canonical, volume.state == Environment.MEDIA_MOUNTED)
            }.distinctBy { it.root.path }

    fun snapshot(name: String): Snapshot {
        checkPermission()
        val cards = cards()
        return Snapshot(
            inspect(internalNote, File("/storage/emulated/0"), name, true),
            cards,
            cards.map { inspect(File(it.root, "Note"), it.root, name, it.readWrite) }
        )
    }

    fun checkPermission() {
        if (!Environment.isExternalStorageManager()) {
            throw IOException("All files access is not granted. Tap Grant storage access, enable it for Storage Router, then return and refresh.")
        }
    }

    private fun inspect(directory: File, root: File, name: String, mountedWritable: Boolean): Volume {
        return try {
            if (!root.isDirectory || !root.canRead()) throw IOException("Cannot read ${root.path}. Check storage access and the card mount.")
            // For a missing Note folder only inspect the root. Never mkdir during preview.
            if (directory.canonicalFile != File(root.canonicalFile, directory.name)) {
                throw IOException("${directory.path} is an aliased folder. Use a regular Note folder directly on its storage root.")
            }
            val exists = directory.exists()
            if (exists && (!directory.isDirectory || !directory.canRead())) {
                throw IOException("${directory.path} is not a readable directory. Fix the folder and refresh.")
            }
            val entries = if (exists) directory.list()
                ?: throw IOException("Cannot list ${directory.path}; collision checking is unavailable.") else emptyArray()
            val collision = hasCollision(name, entries.asIterable())
            val target = if (exists) directory else root
            Volume(directory.path, StatFs(root.path).availableBytes,
                mountedWritable && target.canWrite(), collision)
        } catch (e: Exception) {
            Volume(directory.path, null, false, inspectionError =
                "Cannot inspect ${directory.path}: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    /** A unique temporary write verifies effective access, and is immediately removed. */
    fun prepare(directory: File) {
        checkPermission()
        if (!directory.exists() && !directory.mkdir()) {
            throw IOException("Cannot create ${directory.path}. Check write access and free space.")
        }
        if (!directory.isDirectory) throw IOException("Destination is not a directory: ${directory.path}")
        val probe = File.createTempFile(".storage-router-", ".tmp", directory)
        try {
            probe.outputStream().use { it.write(0); it.flush() }
        } finally {
            if (!probe.delete()) throw IOException("Write-check cleanup failed: ${probe.path}. Remove that temporary file before retrying.")
        }
    }

    fun list(directory: File, root: File): List<File> {
        checkPermission()
        val canonical = directory.canonicalFile
        val base = root.canonicalFile
        if (canonical != base && !canonical.path.startsWith(base.path + "/")) {
            throw IOException("Folder points outside the selected SD tree.")
        }
        if (!directory.isDirectory) throw IOException("Folder is missing: ${directory.path}. It has not been created.")
        return directory.listFiles()?.filter {
            val path = it.canonicalPath
            path.startsWith(base.path + "/")
        }?.sortedWith(compareBy<File> { !it.isDirectory }.thenBy { it.name.lowercase() })
            ?: throw IOException("Cannot read ${directory.path}. Check storage access.")
    }
}
