package com.supernote.github

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.AtomicFile
import android.util.Log
import android.widget.EditText
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import java.io.File
import java.io.IOException

class FeedbackActivity : AppCompatActivity() {
    private lateinit var editor: EditText
    private lateinit var feedbackFile: AtomicFile
    private var savedText = ""
    private var canSave = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_feedback)
        editor = findViewById(R.id.feedbackText)
        val file = File(noBackupFilesDir, "feedback.txt")
        feedbackFile = AtomicFile(file)

        try {
            if (file.exists() || File(file.path + ".bak").exists()) {
                savedText = feedbackFile.openRead().bufferedReader(Charsets.UTF_8).use { it.readText() }
            }
            editor.setText(savedText)
        } catch (e: IOException) {
            Log.e(TAG, "Could not read feedback", e)
            canSave = false
            notifyUser(R.string.feedback_read_error)
        }

        findViewById<android.view.View>(R.id.saveButton).setOnClickListener {
            if (saveFeedback()) notifyUser(R.string.feedback_saved)
        }
        findViewById<android.view.View>(R.id.feedbackBackButton).setOnClickListener {
            onBackPressed()
        }
        findViewById<android.view.View>(R.id.copyButton).setOnClickListener {
            if (hasText() && saveFeedback()) {
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText(getString(R.string.feedback), savedText))
                notifyUser(R.string.feedback_copied)
            }
        }
        findViewById<android.view.View>(R.id.shareButton).setOnClickListener {
            if (hasText() && saveFeedback()) {
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, savedText)
                }
                try {
                    startActivity(Intent.createChooser(intent, getString(R.string.feedback_share_title)))
                } catch (e: ActivityNotFoundException) {
                    notifyUser(R.string.share_unavailable)
                }
            }
        }
    }

    private fun hasText(): Boolean {
        if (editor.text.isNotBlank()) return true
        notifyUser(R.string.feedback_empty)
        return false
    }

    private fun saveFeedback(): Boolean {
        if (!canSave) {
            notifyUser(R.string.feedback_read_error)
            return false
        }
        val text = editor.text.toString()
        var stream: java.io.FileOutputStream? = null
        try {
            stream = feedbackFile.startWrite()
            stream.write(text.toByteArray(Charsets.UTF_8))
            feedbackFile.finishWrite(stream)
            savedText = text
            return true
        } catch (e: IOException) {
            if (stream != null) feedbackFile.failWrite(stream)
            Log.e(TAG, "Could not save feedback", e)
            notifyUser(R.string.feedback_write_error)
            return false
        }
    }

    @Deprecated("Deprecated in Android")
    override fun onBackPressed() {
        if (editor.text.toString() == savedText) {
            super.onBackPressed()
            return
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.feedback_unsaved_title)
            .setMessage(R.string.feedback_unsaved_message)
            .setPositiveButton(R.string.save) { _, _ -> if (saveFeedback()) finish() }
            .setNegativeButton(R.string.discard) { _, _ -> finish() }
            .setNeutralButton(R.string.cancel, null)
            .show()
    }

    private fun notifyUser(message: Int) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    }

    companion object {
        private const val TAG = "FeedbackActivity"
    }
}
