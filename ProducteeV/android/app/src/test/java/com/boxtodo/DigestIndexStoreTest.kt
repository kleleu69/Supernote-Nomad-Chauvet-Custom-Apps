package com.boxtodo

import java.io.File
import java.io.IOException
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DigestIndexStoreTest {
    @get:Rule val temporary = TemporaryFolder()

    @Test fun migratesLegacyExactlyWithoutChangingTheSyncedFile() {
        val files = temporary.newFolder("host")
        val legacy = temporary.newFile("legacy.json")
        val original = """{"résumé":"Énergie","reference":"007","__scanCheckpoints":{"note":{"pages":[0]}}}"""
        legacy.writeText(original)
        val store = DigestIndexStore(files, legacy)
        assertEquals(original, store.read())
        store.write(original, """{"updated":true}""")
        assertEquals(original, legacy.readText())
        assertEquals("""{"updated":true}""", store.read())
        assertEquals(listOf("producteev-digests.json"), store.directory().list()!!.toList())
    }

    @Test fun restartNeverAdoptsALaterCloudCopyOverThePrivateIndex() {
        val files = temporary.newFolder("host")
        val legacy = temporary.newFile("legacy.json")
        legacy.writeText("{}")
        DigestIndexStore(files, legacy).apply {
            assertEquals("{}", read())
            write("{}", """{"completed":5}""")
        }
        legacy.writeText("""{"completed":0}""")
        assertEquals("""{"completed":5}""", DigestIndexStore(files, legacy).read())
    }

    @Test fun staleWriterCannotOverwriteANewerCheckpoint() {
        val files = temporary.newFolder("host")
        val store = DigestIndexStore(files, File(files, "absent-legacy.json"))
        assertNull(store.read())
        store.write(null, "{}")
        store.write("{}", """{"completed":1}""")
        try {
            store.write("{}", """{"completed":2}""")
            fail("Stale writer should fail")
        } catch (expected: IllegalStateException) {
            assertTrue(expected.message!!.contains("index changed"))
        }
        assertEquals("""{"completed":1}""", store.read())
    }

    @Test fun identicalSnapshotsDoNotRewriteThePrivateFile() {
        val files = temporary.newFolder("host")
        val store = DigestIndexStore(files, File(files, "absent-legacy.json"))
        store.write(null, "{}")
        val target = File(store.directory(), "producteev-digests.json")
        assertTrue(target.setLastModified(1000))
        store.write("{}", "{}")
        assertEquals(1000, target.lastModified())
    }

    @Test(expected = IOException::class) fun unavailablePrivateStorageFailsInsteadOfUsingTheSyncedFolder() {
        val files = temporary.newFolder("host")
        File(files, "producteev").writeText("not a directory")
        DigestIndexStore(files, temporary.newFile("legacy.json")).read()
    }
}
