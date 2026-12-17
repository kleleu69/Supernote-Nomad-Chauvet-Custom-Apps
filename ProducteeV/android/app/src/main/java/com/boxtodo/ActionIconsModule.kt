package com.boxtodo

import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

class ActionIconsModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "ActionIcons"

    @ReactMethod
    fun getIcons(promise: Promise) {
        try {
            val packages = context.packageManager
            val noteResources = packages.getResourcesForApplication("com.ratta.supernote.note")
            val pageId = noteResources.getIdentifier("ic_pages_svg", "drawable", "com.ratta.supernote.note")
            if (pageId == 0) throw Resources.NotFoundException("Supernote's page icon is unavailable on this OS version")
            val icons = Arguments.createMap().apply {
                putString("todo", imageUri(packages.getApplicationIcon("com.ratta.supernote.task")))
                putString("page", imageUri(noteResources.getDrawable(pageId, null)))
            }
            promise.resolve(icons)
        } catch (error: Exception) {
            promise.reject("E_ACTION_ICONS", "Could not load Supernote action icons: ${error.message}", error)
        }
    }

    private fun imageUri(drawable: Drawable): String {
        val size = (24 * context.resources.displayMetrics.density).roundToInt().coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        try {
            val canvas = Canvas(bitmap)
            canvas.drawColor(Color.WHITE)
            drawable.setBounds(0, 0, size, size)
            drawable.draw(canvas)
            return ByteArrayOutputStream().use { output ->
                check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) { "Could not encode action icon" }
                "data:image/png;base64," + Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
            }
        } finally {
            bitmap.recycle()
        }
    }
}
