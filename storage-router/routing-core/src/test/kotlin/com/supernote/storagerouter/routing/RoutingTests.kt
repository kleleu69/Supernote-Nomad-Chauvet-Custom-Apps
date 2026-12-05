package com.supernote.storagerouter.routing

/** Dependency-free JVM regression suite: any failed assertion fails the Gradle task. */
fun main() {
    var passed = 0
    val failures = mutableListOf<String>()
    fun test(name: String, body: () -> Unit) {
        try {
            body()
            passed++
            println("PASS: $name")
        } catch (error: Throwable) {
            failures += "$name: ${error.message}"
            println("FAIL: ${failures.last()}")
        }
    }
    val internal = Volume("/storage/emulated/0/Note", INTERNAL_RESERVE_BYTES + INITIAL_NOTE_BYTES, true)
    val sd = Volume("/storage/dynamic-card/Note", 10L * 1024 * 1024, true)
    fun blocked(result: Route, text: String) {
        check(result is Route.Blocked && result.message.contains(text)) { "Expected '$text', got $result" }
    }

    test("threshold equality selects internal") {
        check(route("New", internal, listOf(sd)) == Route.Destination(internal.noteDirectory, false))
    }
    test("one byte below threshold selects SD") {
        check(route("New", internal.copy(freeBytes = internal.freeBytes!! - 1), listOf(sd)) == Route.Destination(sd.noteDirectory, true))
    }
    test("reserve alone is not enough for initial estimate") {
        check(route("New", internal.copy(freeBytes = INTERNAL_RESERVE_BYTES), listOf(sd)) == Route.Destination(sd.noteDirectory, true))
    }
    test("low internal and SD estimate equality selects SD") {
        check(route("New", internal.copy(freeBytes = 0), listOf(sd.copy(freeBytes = INITIAL_NOTE_BYTES))) is Route.Destination)
    }
    test("low internal and low SD blocks") {
        blocked(route("New", internal.copy(freeBytes = 0), listOf(sd.copy(freeBytes = INITIAL_NOTE_BYTES - 1))), "less than")
    }
    test("low internal missing SD blocks with no fallback") {
        blocked(route("New", internal.copy(freeBytes = 0), emptyList()), "No fallback")
    }
    test("healthy internal missing SD works") {
        check(route("New", internal, emptyList()) is Route.Destination)
    }
    test("low internal nonwritable SD blocks") {
        blocked(route("New", internal.copy(freeBytes = 0), listOf(sd.copy(writable = false))), "not writable")
    }
    test("nonwritable internal never silently routes SD") {
        blocked(route("New", internal.copy(writable = false), listOf(sd)), "Internal Note")
    }
    test("healthy internal can use readable read-only SD collision check") {
        check(route("New", internal, listOf(sd.copy(writable = false))) == Route.Destination(internal.noteDirectory, false))
    }
    test("multiple SD volumes block even normal internal route") {
        blocked(route("New", internal, listOf(sd, sd.copy(noteDirectory = "/storage/other/Note"))), "Multiple")
    }
    test("internal collision blocks") {
        blocked(route("New", internal.copy(collision = true), listOf(sd)), "already exists")
    }
    test("filename collisions include case differences and bare-name folders") {
        check(hasCollision("Meeting", listOf("meeting.NOTE")))
        check(hasCollision("Meeting", listOf("MEETING")))
        check(!hasCollision("Meeting", listOf("Meeting 2.note", "Meeting.pdf")))
        check(!hasCollision("Meeting", emptyList()))
    }
    test("SD collision blocks normal internal route") {
        blocked(route("New", internal, listOf(sd.copy(collision = true))), "already exists")
    }
    test("internal collision blocks low-space SD route") {
        blocked(route("New", internal.copy(freeBytes = 0, collision = true), listOf(sd)), "already exists")
    }
    test("unreadable mounted SD blocks collision-check bypass") {
        blocked(route("New", internal, listOf(sd.copy(inspectionError = "SD unreadable"))), "SD unreadable")
    }
    test("unknown internal free space blocks") {
        blocked(route("New", internal.copy(freeBytes = null), listOf(sd)), "internal free")
    }
    test("unknown SD free space blocks when selected") {
        blocked(route("New", internal.copy(freeBytes = 0), listOf(sd.copy(freeBytes = null))), "SD free")
    }
    test("invalid names including traversal extension controls and UTF-8 length") {
        listOf("", " ", ".", "..", "../escape", "a/b", "a\\b", "a:b", "a*", "a?", "a\"", "a<", "a>", "a|",
            "a\u0000", "a\n", " name", "name ", "name.", "name.note", "name.NOTE", "é".repeat(101)).forEach {
            check(invalidName(it) != null) { "Accepted '$it'" }
            check(route(it, internal, listOf(sd)) is Route.Blocked)
        }
    }
    test("valid Unicode and 200-byte boundary") {
        check(invalidName("Meeting 2026-11-07") == null)
        check(invalidName("é".repeat(100)) == null)
    }
    test("debug override safely simulates low headroom") {
        val reserve = reserveOverride(true, true, 64L * 1024 * 1024 * 1024)
        check(route("New", internal, listOf(sd), reserve) == Route.Destination(sd.noteDirectory, true))
    }
    test("release ignores override including invalid extra") {
        check(reserveOverride(false, true, -1) == INTERNAL_RESERVE_BYTES)
        check(reserveOverride(false, true, null) == INTERNAL_RESERVE_BYTES)
    }
    test("debug no extra is production default") {
        check(reserveOverride(true, false, null) == INTERNAL_RESERVE_BYTES)
    }
    test("debug malformed or out-of-range override is rejected") {
        listOf(null, -1L, MAX_TEST_RESERVE_BYTES + 1).forEach {
            check(runCatching { reserveOverride(true, true, it) }.isFailure)
        }
    }
    test("debug validated range boundaries") {
        check(reserveOverride(true, true, 0) == 0L)
        check(reserveOverride(true, true, MAX_TEST_RESERVE_BYTES) == MAX_TEST_RESERVE_BYTES)
        blocked(route("New", internal, listOf(sd), -1), "Invalid reserve")
    }
    println("Routing tests: $passed passed, ${failures.size} failed.")
    check(failures.isEmpty()) { failures.joinToString("\n") }
}
