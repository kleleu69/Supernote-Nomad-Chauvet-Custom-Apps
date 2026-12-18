package com.boxtodo

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.io.RandomAccessFile
import java.util.Base64

class SavedOcrFileTest {
    private fun fixture(action: (RandomAccessFile, File) -> Unit) {
        val path = File.createTempFile("producteev-ocr-test-", ".note")
        try {
            RandomAccessFile(path, "rw").use { file ->
                file.write(ByteArray(24))
                action(file, path)
            }
        } finally {
            check(path.delete())
        }
    }

    private fun block(file: RandomAccessFile, text: String): Long {
        val address = file.filePointer
        val bytes = text.toByteArray(Charsets.UTF_8)
        file.writeInt(Integer.reverseBytes(bytes.size))
        file.write(bytes)
        return address
    }

    @Test fun readsOnlySavedOcrAndKeepsPagesWithoutRecognition() = fixture { file, path ->
        val json = """{"elements":[{"type":"Text","label":"Résumé du projet. English notes."}]}"""
        val encoded = Base64.getEncoder().encodeToString(json.toByteArray(Charsets.UTF_8))
        val text = block(file, encoded)
        val first = block(file, "<RECOGNTEXT:$text>")
        val second = block(file, "<RECOGNTEXT:0>")
        val footer = block(file, "<PAGE1:$first><PAGE2:$second>")
        file.writeInt(Integer.reverseBytes(footer.toInt()))
        val pages = SavedOcrFile.read(path.path)
        assertEquals(2, pages.size)
        assertArrayEquals(encoded.toByteArray(), pages[0])
        assertEquals(0, pages[1].size)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsOutOfBoundsOcrPointer() = fixture { file, path ->
        val first = block(file, "<RECOGNTEXT:4294967295>")
        val footer = block(file, "<PAGE1:$first>")
        file.writeInt(Integer.reverseBytes(footer.toInt()))
        SavedOcrFile.read(path.path)
        Unit
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsNoncontiguousPages() = fixture { file, path ->
        val first = block(file, "<RECOGNTEXT:0>")
        val footer = block(file, "<PAGE2:$first>")
        file.writeInt(Integer.reverseBytes(footer.toInt()))
        SavedOcrFile.read(path.path)
        Unit
    }
}
