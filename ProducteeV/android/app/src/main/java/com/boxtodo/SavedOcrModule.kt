package com.boxtodo

import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

class SavedOcrModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val checkpointExecutor = Executors.newSingleThreadExecutor()

    override fun getName() = "SavedOcr"

    @ReactMethod
    fun captureCheckpointAnchor(path: String, promise: Promise) {
        checkpointExecutor.execute {
            try {
                require(path.endsWith(".note", ignoreCase = true)) { "Expected a Supernote note" }
                val anchor = NoteCheckpointProof.capture(File(path))
                promise.resolve(anchor?.let {
                    Arguments.createMap().apply {
                        putString("length", it.length.toString())
                        putString("digest", it.digest)
                    }
                })
            } catch (error: Exception) {
                promise.reject("CHECKPOINT_PROOF_FAILED", "Could not capture note checkpoint proof: ${error.message}", error)
            }
        }
    }

    @ReactMethod
    fun compareCheckpointAnchor(path: String, length: String, digest: String, promise: Promise) {
        checkpointExecutor.execute {
            try {
                require(path.endsWith(".note", ignoreCase = true)) { "Expected a Supernote note" }
                val proof = NoteCheckpointProof.compare(File(path), NoteCheckpointProof.Anchor(length.toLong(), digest))
                promise.resolve(Arguments.createMap().apply {
                    putInt("reusablePages", proof.reusablePages)
                    putInt("pageCount", proof.pageCount)
                    putString("reason", proof.reason)
                })
            } catch (error: Exception) {
                promise.reject("CHECKPOINT_PROOF_FAILED", "Could not compare note checkpoint proof: ${error.message}", error)
            }
        }
    }

    @ReactMethod
    fun readPages(path: String, promise: Promise) {
        try {
            require(path.endsWith(".note", ignoreCase = true)) { "Expected a Supernote note" }
            val pages = Arguments.createArray()
            for ((index, encoded) in SavedOcrFile.read(path).withIndex()) {
                var text = ""
                if (encoded.isNotEmpty()) {
                    val json = JSONObject(String(Base64.decode(encoded, Base64.DEFAULT), Charsets.UTF_8))
                    val elements = json.getJSONArray("elements")
                    val labels = mutableListOf<String>()
                    for (i in 0 until elements.length()) {
                        val element = elements.getJSONObject(i)
                        if (element.getString("type") == "Text") labels.add(element.getString("label"))
                    }
                    text = labels.joinToString("\n")
                }
                pages.pushMap(Arguments.createMap().apply {
                    putInt("page", index)
                    putString("text", text)
                })
            }
            promise.resolve(pages)
        } catch (error: Exception) {
            promise.reject("SAVED_OCR_READ_FAILED", "Could not read saved Supernote OCR: ${error.message}", error)
        }
    }

    override fun invalidate() {
        checkpointExecutor.shutdown()
        super.invalidate()
    }
}
