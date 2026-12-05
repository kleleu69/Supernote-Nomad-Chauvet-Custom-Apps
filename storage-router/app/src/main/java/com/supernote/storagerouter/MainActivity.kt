package com.supernote.storagerouter

import android.app.Activity
import android.app.AlertDialog
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.supernote.storagerouter.routing.*
import java.io.File
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// This deliberately small, English-only sideload tool has no localization layer.
@SuppressLint("SetTextI18n")
class MainActivity : Activity() {
    private lateinit var storage: StorageAccess
    private lateinit var page: LinearLayout
    private lateinit var nameInput: EditText
    private lateinit var status: TextView
    private var reserve = INTERNAL_RESERVE_BYTES
    private var testMode = false
    private var overrideError: String? = null
    private var lastName = ""
    private var browserRoot: File? = null
    private var browserDirectory: File? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        storage = StorageAccess(this)
        readOverride()
        lastName = savedInstanceState?.getString("name")
            ?: SimpleDateFormat("'Note-'yyyyMMdd-HHmmss", Locale.US).format(Date())
        home()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        rememberName()
        readOverride()
        home()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        rememberName()
        outState.putString("name", lastName)
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        if (::status.isInitialized && browserRoot == null) refresh()
        else if (browserRoot != null) showBrowser(browserRoot!!, browserDirectory)
    }

    private fun readOverride() {
        testMode = BuildConfig.DEBUG && intent.hasExtra(TEST_RESERVE_EXTRA)
        overrideError = null
        try {
            @Suppress("DEPRECATION")
            val value = if (testMode) intent.extras?.get(TEST_RESERVE_EXTRA) as? Long else null
            reserve = reserveOverride(BuildConfig.DEBUG, testMode, value)
        } catch (e: Exception) {
            reserve = INTERNAL_RESERVE_BYTES
            overrideError = e.message ?: "Invalid TEST reserve. Relaunch without the extra."
        }
    }

    private fun newPage(title: String) {
        val scroll = ScrollView(this)
        scroll.setBackgroundColor(Color.WHITE)
        page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 16, 24, 24)
        }
        scroll.addView(page)
        setContentView(scroll)
        text(title, 28f)
        if (testMode) text("TEST ONLY — reserve override: ${bytes(reserve)} (${reserve} bytes). Not saved. Production default: 2 GiB.")
        overrideError?.let { text("TEST ERROR — $it") }
    }

    private fun text(value: String, size: Float = 20f): TextView =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(Color.BLACK)
            setPadding(0, 10, 0, 10)
            setTextIsSelectable(true)
            page.addView(this)
        }

    private fun button(label: String, action: () -> Unit): Button =
        Button(this).apply {
            text = label
            textSize = 20f
            isAllCaps = false
            minimumHeight = 64
            setTextColor(Color.BLACK)
            page.addView(this, LinearLayout.LayoutParams(-1, -2))
            setOnClickListener { guard(action) }
        }

    private fun rememberName() {
        if (::nameInput.isInitialized && browserRoot == null) lastName = nameInput.text.toString()
    }

    private fun home() {
        browserRoot = null
        browserDirectory = null
        newPage("Storage Router")
        text("New Note (Auto)\nInternal first; SD only below the reserve + initial estimate.")
        text("Note name (without .note)")
        nameInput = EditText(this).apply {
            setSingleLine(true)
            textSize = 22f
            setTextColor(Color.BLACK)
            setText(lastName)
            contentDescription = "Note name without extension"
            page.addView(this)
        }
        status = text("")
        button("New Note (Auto)") { previewCreation() }
        button("Refresh destination / space") { refresh() }
        button("SD folders (read-only browser)") { openSd() }
        button("Grant storage access") { grantAccess() }
        text("Reserve: ${bytes(reserve)}. Initial note estimate: 1 MiB.\nThis is a launch-time check only. Later note growth, concurrent writes and native save behavior are not reserved or guaranteed.", 18f)
        nameInput.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) { refresh() }
            override fun afterTextChanged(s: Editable?) {}
        })
        refresh()
    }

    private fun selection(): Pair<Snapshot, Route> {
        overrideError?.let { throw IOException(it) }
        val name = nameInput.text.toString()
        invalidName(name)?.let { throw IOException(it) }
        val snapshot = storage.snapshot(name)
        return snapshot to route(name, snapshot.internal, snapshot.removable, reserve)
    }

    private fun describe(snapshot: Snapshot, route: Route): String {
        val volumes = listOf(snapshot.internal) + snapshot.removable
        val space = volumes.joinToString("\n") {
            "${it.noteDirectory}\nFree: ${it.freeBytes?.let(::bytes) ?: "unknown"}; writable: ${if (it.writable) "yes" else "no"}"
        }
        val destination = when (route) {
            is Route.Destination -> "Selected destination: ${if (route.removable) "SD" else "internal"}\n${route.path}"
            is Route.Blocked -> "BLOCKED: ${route.message}"
        }
        return "$destination\n\n$space" + if (snapshot.cards.isEmpty()) "\nSD: not mounted." else ""
    }

    private fun refresh() {
        try {
            val (snapshot, route) = selection()
            status.text = describe(snapshot, route)
        } catch (e: Exception) {
            status.text = "BLOCKED: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    private fun previewCreation() {
        val (snapshot, route) = selection()
        status.text = describe(snapshot, route)
        if (route is Route.Blocked) throw IOException(route.message)
        val selected = route as Route.Destination
        NativeIntents.checkNoteAvailable(this)
        val name = nameInput.text.toString()
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(nameInput.windowToken, 0)
        AlertDialog.Builder(this)
            .setTitle(if (testMode) "TEST — Create native note?" else "Create native note?")
            .setMessage("Name: $name\nDestination: ${selected.path}\n\nReserve: ${bytes(reserve)}; initial estimate: 1 MiB. Later growth is not guaranteed.\n\nThe native editor will create/save the note. No existing files will be moved.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Create") { _, _ -> guard { create(name, selected) } }
            .show()
    }

    private fun create(name: String, selected: Route.Destination) {
        if (name != nameInput.text.toString()) throw IOException("Name changed. Refresh and confirm again.")
        NativeIntents.checkNoteAvailable(this)
        val (_, current) = selection()
        if (current is Route.Blocked) throw IOException(current.message)
        if (current != selected) throw IOException("Destination changed. Refresh and confirm the new destination; nothing was launched.")
        val directory = File(selected.path)
        // The only persistent filesystem change we make is the chosen Note directory, if missing.
        storage.prepare(directory)
        val (_, rechecked) = selection()
        if (rechecked is Route.Blocked) throw IOException(rechecked.message)
        if (rechecked != selected) throw IOException("Storage changed during the write check. Refresh and confirm again.")
        val native = NativeIntents.create(directory, name)
        NativeIntents.checkAvailable(this, native)
        startActivity(native)
        status.text = "Requested native creation in ${selected.path}.\nSaving and final file creation are handled by the native editor; not yet verified."
    }

    private fun grantAccess() {
        val appSettings = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
            Uri.parse("package:$packageName"))
        try {
            startActivity(appSettings)
        } catch (_: android.content.ActivityNotFoundException) {
            try {
                startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
            } catch (_: android.content.ActivityNotFoundException) {
                throw IOException("This firmware has no All files access settings screen. Ask the device administrator to grant MANAGE_EXTERNAL_STORAGE; access remains blocked until Android confirms it.")
            }
        }
    }

    private fun openSd() {
        rememberName()
        storage.checkPermission()
        val cards = storage.cards()
        if (cards.isEmpty()) throw IOException("No mounted removable SD card. Insert/mount it, then refresh.")
        if (cards.size != 1) throw IOException("Multiple mounted removable volumes. Leave only the intended SD card mounted.")
        showBrowser(cards.single().root, null)
    }

    private fun showBrowser(root: File, directory: File?) {
        browserRoot = root
        browserDirectory = directory
        newPage("SD folders — read-only")
        status = text(directory?.path ?: root.path)
        button("Back to New Note") { home() }
        button("Refresh SD folders") { showBrowser(root, directory) }
        guard {
            storage.checkPermission()
            val cards = storage.cards()
            if (cards.size != 1 || cards.single().root != root) {
                throw IOException("SD mount changed or is ambiguous. Return to New Note and reopen SD folders.")
            }
            if (directory == null) {
                for (folder in listOf("Note", "Document")) {
                    val child = File(root, folder)
                    if (!child.exists()) {
                        text("$folder — missing (not created). " +
                            if (folder == "Note") "Created only when SD note creation is chosen." else "Add documents outside this read-only browser.")
                    } else if (!child.isDirectory) {
                        text("$folder — exists but is not a folder.")
                    } else {
                        button("Browse $folder") { showBrowser(root, child) }
                    }
                }
            } else {
                button("SD Note / Document") { showBrowser(root, null) }
                if (directory.parentFile != root) {
                    button("Up one folder") { showBrowser(root, directory.parentFile) }
                }
                val files = storage.list(directory, root)
                if (files.isEmpty()) text("This folder is empty. No files have been created or moved.")
                val displayed = files.take(200)
                for (file in displayed) {
                    if (file.isDirectory) button("Folder: ${file.name}") { showBrowser(root, file) }
                    else if (file.extension.lowercase() in listOf("note", "pdf")) {
                        button("Open ${file.name}") {
                            // Revalidate the mount and path on every open; never follow an escaped symlink.
                            val mounted = storage.cards()
                            if (mounted.size != 1 || mounted.single().root != root) {
                                throw IOException("SD mount changed. Reopen the SD browser.")
                            }
                            if (file.canonicalPath.startsWith(root.path + "/").not()) {
                                throw IOException("File points outside the SD tree.")
                            }
                            storage.checkPermission()
                            val native = NativeIntents.existing(file)
                            NativeIntents.checkAvailable(this, native)
                            startActivity(native)
                        }
                    } else text("${file.name} — unsupported file type", 18f)
                }
                if (files.size > displayed.size) text("Showing first 200 of ${files.size} entries. Use subfolders to browse more.")
            }
        }
        text("No delete, rename, move or folder creation here. Opening a file hands it to the native app, which may allow edits. This does not redirect the native menu.", 18f)
    }

    @Deprecated("Android 11 back navigation")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (browserRoot != null) home() else super.onBackPressed()
    }

    private fun guard(action: () -> Unit) {
        try {
            action()
        } catch (e: Exception) {
            val message = e.message ?: e.javaClass.simpleName
            if (::status.isInitialized) status.text = "ERROR: $message"
            AlertDialog.Builder(this).setTitle("Storage Router — blocked")
                .setMessage(message).setPositiveButton("OK", null).show()
        }
    }

    private fun bytes(value: Long): String =
        String.format(Locale.US, "%.2f GiB", value.toDouble() / (1024 * 1024 * 1024))
}
