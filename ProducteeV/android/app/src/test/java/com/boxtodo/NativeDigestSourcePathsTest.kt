package com.boxtodo

import com.boxtodo.NativeDigestsModule.NativeDigestSourcePaths
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class NativeDigestSourcePathsTest {
    private val externalRoot =
        File(System.getProperty("java.io.tmpdir"), "producteev-digest-external").canonicalFile

    @Test
    fun collectionAndIdQueryPathsResolveIdentically() {
        // The real failure: collection returns Note/..., ID lookup expands it.
        val relative = "Note/synthetic overview é.note"
        val absolute = File(externalRoot, relative).canonicalPath
        assertEquals(absolute, NativeDigestSourcePaths.resolve(relative, externalRoot))
        assertEquals(absolute, NativeDigestSourcePaths.resolve(absolute, externalRoot))
        assertNotEquals(File(relative).canonicalPath,
            NativeDigestSourcePaths.resolve(relative, externalRoot))
    }

    @Test
    fun allInspectedProviderRootsAreExpanded() {
        for (root in listOf(
            "Document", "EXPORT", "MyStyle", "Note", "SCREENSHOT", "INBOX",
            "Android/data/com.ratta.supernote.serverlink/files/sync"
        )) {
            val relative = "$root/folder/synthetic.note"
            assertEquals(File(externalRoot, relative).canonicalPath,
                NativeDigestSourcePaths.resolve(relative, externalRoot))
        }
    }

    @Test
    fun differentSourcesAreNotCollapsedToOnePath() {
        assertNotEquals(
            NativeDigestSourcePaths.resolve("Note/first.note", externalRoot),
            NativeDigestSourcePaths.resolve("Note/second.note", externalRoot)
        )
    }

    @Test
    fun absolutePathsAreNotRebased() {
        val absolute = File(externalRoot.parentFile, "other/synthetic.note").canonicalPath
        assertEquals(absolute, NativeDigestSourcePaths.resolve(absolute, externalRoot))
        assertEquals("", NativeDigestSourcePaths.resolve("", externalRoot))
    }

    @Test
    fun unknownRelativePathsAreRejectedInsteadOfResolvedAgainstWorkingDirectory() {
        for (relative in listOf(
            "synthetic.note", "NoteBackup/synthetic.note", "Other/Note/synthetic.note",
            "../Note/synthetic.note", "note/synthetic.note",
            "Android/data/com.ratta.supernote.serverlink/files/sync-other/synthetic.note"
        )) {
            try {
                NativeDigestSourcePaths.resolve(relative, externalRoot)
                throw AssertionError("Accepted unknown relative source: $relative")
            } catch (_: IllegalArgumentException) {
                // Expected. A similar-looking prefix is not a native root.
            }
        }
    }
}
