package com.boxtodo

import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject

class SavedOcrModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "SavedOcr"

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
}
