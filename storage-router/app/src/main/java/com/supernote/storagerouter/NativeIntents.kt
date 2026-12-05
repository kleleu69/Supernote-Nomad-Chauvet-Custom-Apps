package com.supernote.storagerouter

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import java.io.File
import java.io.IOException

object NativeIntents {
    private val note = ComponentName("com.ratta.supernote.note", "com.ratta.supernote.note.view.NoteInsidePagesActivity")
    private val pdf = ComponentName("com.supernote.document", "com.supernote.document.MainActivity")

    fun create(directory: File, name: String): Intent {
        if (!directory.isDirectory) throw IOException("Creation needs an existing destination DIRECTORY.")
        return noteIntent(directory.path).putExtra("note_name", name)
    }

    fun existing(file: File): Intent {
        if (!file.isFile || !file.canRead()) throw IOException("File is missing or unreadable: ${file.path}")
        return when (file.extension.lowercase()) {
            "note" -> noteIntent(file.path)
            "pdf" -> Intent(Intent.ACTION_VIEW).setComponent(pdf)
                .putExtra("file_path", file.path).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            else -> throw IOException("Only existing .note and .pdf files can be opened.")
        }
    }

    private fun noteIntent(path: String) = Intent(Intent.ACTION_VIEW).setComponent(note)
        .putExtra("file_path", path)
        .putExtra("note_mode", 0)
        .putExtra("note_direction", false)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun checkAvailable(context: Context, intent: Intent) {
        val component = intent.component ?: throw IOException("No native component selected.")
        val info = try {
            @Suppress("DEPRECATION")
            context.packageManager.getActivityInfo(component, 0)
        } catch (_: PackageManager.NameNotFoundException) {
            throw IOException("Required native app/activity is unavailable: ${component.flattenToShortString()}. Check this firmware's installed apps.")
        }
        if (!info.exported || !info.enabled || !info.applicationInfo.enabled) {
            throw IOException("Native activity is disabled or not exported: ${component.flattenToShortString()}. This firmware cannot open it from Storage Router.")
        }
    }

    fun checkNoteAvailable(context: Context) = checkAvailable(context, noteIntent(""))
}
