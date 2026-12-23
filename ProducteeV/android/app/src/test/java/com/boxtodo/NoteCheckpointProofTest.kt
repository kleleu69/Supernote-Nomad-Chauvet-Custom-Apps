package com.boxtodo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.io.RandomAccessFile

class NoteCheckpointProofTest {
    private fun fixture(action: (File, RandomAccessFile, MutableMap<String, String>, NoteCheckpointProof.Anchor) -> Unit) {
        val path = File.createTempFile("producteev-checkpoint-proof-", ".note")
        try {
            RandomAccessFile(path, "rw").use { file ->
                file.write("noteSN_FILE_VER_20260016".toByteArray(Charsets.US_ASCII))
                val tags = linkedMapOf(
                    "FILE_FEATURE" to block(file, "<FILE_TYPE:NOTE><FINALOPERATION_PAGE:1><FINALOPERATION_LAYER:1><FILE_RECOGN_LANGUAGE:en>").toString(),
                    "PAGE1" to block(file, "<PAGEID:first>").toString(),
                    "PAGE2" to block(file, "<PAGEID:second>").toString(),
                    "PAGE3" to block(file, "<PAGEID:third>").toString(),
                    "TITLE_000200010002" to block(file, "<TITLESTYLE:1>").toString(),
                    "LINKO_00030001000200030004" to block(file, "<LINKTYPE:0>").toString(),
                )
                footer(file, tags)
                val anchor = requireNotNull(NoteCheckpointProof.capture(path))
                action(path, file, tags, anchor)
            }
        } finally {
            check(path.delete())
        }
    }

    private fun block(file: RandomAccessFile, text: String): Long {
        val address = file.filePointer
        val bytes = text.toByteArray(Charsets.ISO_8859_1)
        file.writeInt(Integer.reverseBytes(bytes.size))
        file.write(bytes)
        return address
    }

    private fun footer(file: RandomAccessFile, tags: Map<String, String>) {
        file.seek(file.length())
        val address = block(file, tags.entries.joinToString("") { "<${it.key}:${it.value}>" })
        file.write("tail".toByteArray(Charsets.US_ASCII))
        file.writeInt(Integer.reverseBytes(address.toInt()))
        file.fd.sync()
    }

    @Test fun editedOrErasedPageRetainsOnlyEarlierPages() = fixture { path, file, tags, anchor ->
        file.seek(file.length())
        tags["PAGE2"] = block(file, "<PAGEID:second><TOTALPATH:0>").toString()
        footer(file, tags)
        assertEquals(NoteCheckpointProof.Comparison(1, 3, "verified append-only note prefix"),
            NoteCheckpointProof.compare(path, anchor))
    }

    @Test fun movedPagesInvalidateFromTheFirstChangedPosition() = fixture { path, file, tags, anchor ->
        val second = tags.getValue("PAGE2")
        tags["PAGE2"] = tags.getValue("PAGE3")
        tags["PAGE3"] = second
        footer(file, tags)
        assertEquals(1, NoteCheckpointProof.compare(path, anchor).reusablePages)
    }

    @Test fun addedAndDeletedPagesPreserveOnlyTheUnchangedPrefix() = fixture { path, file, tags, anchor ->
        file.seek(file.length())
        tags["PAGE4"] = block(file, "<PAGEID:fourth>").toString()
        footer(file, tags)
        assertEquals(NoteCheckpointProof.Comparison(3, 4, "verified append-only note prefix"),
            NoteCheckpointProof.compare(path, anchor))
        val newerAnchor = requireNotNull(NoteCheckpointProof.capture(path))
        tags.remove("PAGE4")
        tags.remove("PAGE3")
        footer(file, tags)
        assertEquals(NoteCheckpointProof.Comparison(2, 2, "verified append-only note prefix"),
            NoteCheckpointProof.compare(path, newerAnchor))
    }

    @Test fun changedTitleOrOutgoingLinkInvalidatesItsPageAndLaterPages() = fixture { path, file, tags, anchor ->
        tags["TITLE_000200010002"] = "999"
        tags["LINKO_00030001000200030004"] = "1000"
        footer(file, tags)
        assertEquals(1, NoteCheckpointProof.compare(path, anchor).reusablePages)
    }

    @Test fun changedSharedOrUnknownMetadataInvalidatesEveryPage() = fixture { path, file, tags, anchor ->
        tags["FILE_FEATURE"] = "999"
        footer(file, tags)
        assertEquals(0, NoteCheckpointProof.compare(path, anchor).reusablePages)
        tags["FILE_FEATURE"] = "24"
        tags["FUTURE_PAGE_METADATA"] = "1000"
        footer(file, tags)
        assertEquals(0, NoteCheckpointProof.compare(path, anchor).reusablePages)
    }

    @Test fun compareAllKeepsUnchangedPagesAfterAnEditAndAnchorsTheSameSnapshot() = fixture { path, file, tags, anchor ->
        file.seek(file.length())
        tags["PAGE2"] = block(file, "<PAGEID:second><TOTALPATH:0>").toString()
        footer(file, tags)
        val proof = NoteCheckpointProof.compareAll(path, listOf(anchor))
        assertEquals(listOf(0, 2), proof.results.single().unchangedPages)
        assertEquals(3, proof.pageCount)
        assertEquals(requireNotNull(NoteCheckpointProof.capture(path)), proof.anchor)
    }

    @Test fun compareAllHandlesEachAnchorIndependently() = fixture { path, file, tags, anchor ->
        file.seek(file.length())
        tags["PAGE1"] = block(file, "<PAGEID:first><TOTALPATH:0>").toString()
        footer(file, tags)
        val middle = requireNotNull(NoteCheckpointProof.capture(path))
        tags["PAGE3"] = block(file, "<PAGEID:third><TOTALPATH:0>").toString()
        footer(file, tags)
        val proof = NoteCheckpointProof.compareAll(path, listOf(anchor, middle, NoteCheckpointProof.Anchor(anchor.length, "0".repeat(64))))
        assertEquals(listOf(listOf(1), listOf(0, 1), emptyList<Int>()), proof.results.map { it.unchangedPages })
        assertEquals("existing note bytes changed", proof.results[2].reason)
    }

    @Test fun navigatingToAnotherPageDoesNotInvalidateAnyPage() = fixture { path, file, tags, anchor ->
        tags["FILE_FEATURE"] = block(file, "<FILE_TYPE:NOTE><FINALOPERATION_PAGE:3><FINALOPERATION_LAYER:2><FILE_RECOGN_LANGUAGE:en>").toString()
        footer(file, tags)
        assertEquals(listOf(0, 1, 2), NoteCheckpointProof.compareAll(path, listOf(anchor)).results.single().unchangedPages)
        assertEquals(3, NoteCheckpointProof.compare(path, anchor).reusablePages)
    }

    @Test fun changedRecognitionSettingsInvalidateEveryPage() = fixture { path, file, tags, anchor ->
        tags["FILE_FEATURE"] = block(file, "<FILE_TYPE:NOTE><FINALOPERATION_PAGE:1><FINALOPERATION_LAYER:1><FILE_RECOGN_LANGUAGE:fr>").toString()
        footer(file, tags)
        assertEquals(emptyList<Int>(), NoteCheckpointProof.compareAll(path, listOf(anchor)).results.single().unchangedPages)
    }

    @Test fun compareAllNeverReusesPagesWhenSharedMetadataChanged() = fixture { path, file, tags, anchor ->
        tags["FILE_FEATURE"] = "999"
        footer(file, tags)
        assertEquals(emptyList<Int>(), NoteCheckpointProof.compareAll(path, listOf(anchor)).results.single().unchangedPages)
    }

    @Test fun compareAllReportsMovedAndAddedPagesAsChanged() = fixture { path, file, tags, anchor ->
        val second = tags.getValue("PAGE2")
        tags["PAGE2"] = tags.getValue("PAGE3")
        tags["PAGE3"] = second
        tags["PAGE4"] = block(file, "<PAGEID:fourth>").toString()
        footer(file, tags)
        assertEquals(listOf(0), NoteCheckpointProof.compareAll(path, listOf(anchor)).results.single().unchangedPages)
    }

    @Test fun inPlaceChangesNeverReusePages() = fixture { path, file, _, anchor ->
        file.seek(30)
        file.writeByte(0)
        file.fd.sync()
        assertEquals(0, NoteCheckpointProof.compare(path, anchor).reusablePages)
    }

    @Test fun unknownFormatsAreNotTrusted() = fixture { path, file, _, _ ->
        file.seek(4)
        file.writeByte('X'.code)
        file.fd.sync()
        assertNull(NoteCheckpointProof.capture(path))
    }
}
