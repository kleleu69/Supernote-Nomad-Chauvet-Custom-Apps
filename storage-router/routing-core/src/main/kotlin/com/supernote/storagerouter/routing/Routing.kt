package com.supernote.storagerouter.routing

const val INTERNAL_RESERVE_BYTES = 2L * 1024 * 1024 * 1024
const val INITIAL_NOTE_BYTES = 1024L * 1024
const val TEST_RESERVE_EXTRA = "test_reserve_bytes"
const val MAX_TEST_RESERVE_BYTES = 1024L * 1024 * 1024 * 1024 // 1 TiB, no disk filling

data class Volume(
    val noteDirectory: String,
    val freeBytes: Long?,
    val writable: Boolean,
    val collision: Boolean = false,
    val inspectionError: String? = null
)

sealed class Route {
    data class Destination(val path: String, val removable: Boolean) : Route()
    data class Blocked(val message: String) : Route()
}

fun invalidName(name: String): String? = when {
    name.isBlank() -> "Enter a note name."
    name != name.trim() -> "Remove leading or trailing spaces from the name."
    name == "." || name == ".." || name.endsWith(".") -> "The name cannot be a dot path or end with a dot."
    name.any { it.isISOControl() || it in "/\\:*?\"<>|" } -> "Remove control characters and / \\ : * ? \" < > | from the name."
    name.endsWith(".note", ignoreCase = true) -> "Enter the name without the .note extension."
    name.toByteArray(Charsets.UTF_8).size > 200 -> "Use a shorter name (maximum 200 UTF-8 bytes)."
    else -> null
}

fun hasCollision(name: String, entries: Iterable<String>): Boolean =
    entries.any { it.equals("$name.note", ignoreCase = true) || it.equals(name, ignoreCase = true) }

/** Name must be validated before passing it to filesystem inspection. */
fun route(
    name: String,
    internal: Volume,
    removable: List<Volume>,
    reserveBytes: Long = INTERNAL_RESERVE_BYTES
): Route {
    invalidName(name)?.let { return Route.Blocked(it) }
    if (reserveBytes !in 0..MAX_TEST_RESERVE_BYTES) return Route.Blocked("Invalid reserve.")
    if (removable.size > 1) {
        return Route.Blocked("Multiple mounted removable volumes found. Leave only the intended SD card mounted, then refresh.")
    }
    val sd = removable.singleOrNull()
    for (volume in listOfNotNull(internal, sd)) {
        volume.inspectionError?.let { return Route.Blocked(it) }
        if (volume.collision) return Route.Blocked("Name already exists in ${volume.noteDirectory}. Choose a different name; nothing will be overwritten.")
    }
    val free = internal.freeBytes
        ?: return Route.Blocked("Cannot read internal free space. Grant storage access and refresh.")
    if (free >= reserveBytes + INITIAL_NOTE_BYTES) {
        if (!internal.writable) return Route.Blocked("Internal Note folder is not writable. Grant storage access or fix the folder, then refresh.")
        return Route.Destination(internal.noteDirectory, false)
    }
    if (sd == null) return Route.Blocked("Internal space is below reserve + 1 MiB. Insert/mount a writable SD card, grant storage access, then refresh. No fallback.")
    if (!sd.writable) return Route.Blocked("SD Note folder is not writable. Unlock/remount the card read-write and grant storage access, then refresh.")
    val sdFree = sd.freeBytes ?: return Route.Blocked("Cannot read SD free space. Remount the card and refresh.")
    if (sdFree < INITIAL_NOTE_BYTES) return Route.Blocked("SD has less than the 1 MiB initial estimate free. Free SD space or replace the card. No fallback.")
    return Route.Destination(sd.noteDirectory, true)
}

/** Null means production default; malformed debug extras are rejected, never silently accepted. */
fun reserveOverride(debug: Boolean, supplied: Boolean, value: Long?): Long {
    if (!debug || !supplied) return INTERNAL_RESERVE_BYTES
    require(value != null && value in 0..MAX_TEST_RESERVE_BYTES) {
        "TEST reserve must be a Long from 0 through $MAX_TEST_RESERVE_BYTES bytes. Relaunch without the extra."
    }
    return value
}
