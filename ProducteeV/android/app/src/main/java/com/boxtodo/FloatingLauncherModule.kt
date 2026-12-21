package com.boxtodo

import android.app.Activity
import android.app.Application
import android.content.ComponentCallbacks
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.lang.ref.WeakReference
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Uses a note-owned panel only for a verified in-process NoteInsidePagesActivity;
 * otherwise overlay permission belongs to the runtime host, not this APK.
 * Cross-process overlays are gated by foreground-task notifications.
 * suspend/resume preserve the user's enabled preference; hide/show change it.
 * Permission settings return immediately, so JS must recheck after returning.
 */
class FloatingLauncherModule(private val react: ReactApplicationContext) :
    ReactContextBaseJavaModule(react), Application.ActivityLifecycleCallbacks, ComponentCallbacks {

    private val main = Handler(Looper.getMainLooper())
    // Permission and settings must use the runtime host identity, not "com.boxtodo".
    private val host: Context = react.applicationContext
    private val application = host as? Application
    private val preferences by lazy { host.getSharedPreferences("producteev_floating_launcher", Context.MODE_PRIVATE) }
    @Volatile private var invalidated = false
    private var lifecycleRegistered = false
    private var watching = false
    private var resumedNote: WeakReference<Activity>? = null
    private var panelOwner: WeakReference<Activity>? = null
    private var manager: WindowManager? = null
    private var icon: LinearLayout? = null
    private var params: WindowManager.LayoutParams? = null
    private var bounds = LauncherBounds(0, 0, 1, 1)
    private var panelVisible = false

    private val noteScope = NoteForegroundMonitor(host, { active, revision ->
        if (!active) {
            panelVisible = false
            removeLauncher()
        } else restoreLauncher()
        if (react.hasActiveReactInstance()) {
            val event = Arguments.createMap().apply {
                putBoolean("active", active)
                putDouble("revision", revision.toDouble())
            }
            react.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("producteev_note_scope", event)
        }
        Log.i("ProducteeV", "Foreground note active=$active")
    }, { error -> reportError("Cannot monitor foreground Notes", error) })

    override fun getName() = "FloatingLauncher"

    override fun initialize() {
        super.initialize()
        main.post {
            if (!invalidated && !lifecycleRegistered) {
                application?.registerActivityLifecycleCallbacks(this)
                lifecycleRegistered = application != null
                noteScope.start()
            }
        }
    }

    private fun run(promise: Promise, action: () -> Unit) {
        main.post {
            if (invalidated) {
                promise.reject("E_FLOATING_INVALIDATED", "FloatingLauncher has been disposed")
            } else {
                try {
                    action()
                } catch (e: Exception) {
                    promise.reject("E_FLOATING_LAUNCHER", e.message, e)
                }
            }
        }
    }

    private fun overlayAllowed() = Settings.canDrawOverlays(host)

    private fun isNote(activity: Activity) =
        activity.javaClass.name == "com.ratta.supernote.note.view.NoteInsidePagesActivity"

    private fun noteActivity(): Activity? {
        val activity = resumedNote?.get()
            // hasWindowFocus prevents treating a paused currentActivity as a note.
            ?: currentActivity?.takeIf { isNote(it) && it.hasWindowFocus() }
        return activity?.takeIf {
            !it.isFinishing && !it.isDestroyed && it.window.decorView.isAttachedToWindow
        }
    }

    @ReactMethod
    fun canShow(promise: Promise) = run(promise) {
        noteScope.refresh()
        promise.resolve(noteActivity() != null || overlayAllowed())
    }

    @ReactMethod
    fun getNoteContext(promise: Promise) = run(promise) {
        val active = noteScope.refresh()
        promise.resolve(Arguments.createMap().apply {
            putBoolean("active", active)
            putDouble("revision", noteScope.revision.toDouble())
        })
    }

    @ReactMethod
    fun isEnabled(promise: Promise) = run(promise) {
        promise.resolve(preferences.getBoolean("enabled", true))
    }

    @ReactMethod
    fun requestPermission(promise: Promise) = run(promise) {
        removeLauncher()
        if (overlayAllowed()) {
            promise.resolve(true)
        } else {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.fromParts("package", host.packageName, null)
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            host.startActivity(intent)
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun show(promise: Promise) = run(promise) {
        preferences.edit().putBoolean("enabled", true).apply()
        promise.resolve(showLauncher())
    }

    private fun showLauncher(): Boolean {
        if (!noteScope.refresh()) {
            removeLauncher()
            return false
        }
        val note = noteActivity()
        if (note == null && !overlayAllowed()) {
            removeLauncher()
            throw SecurityException("Display-over-other-apps permission is missing for runtime host ${host.packageName}")
        }
        val power = host.getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!power.isInteractive) {
            removeLauncher()
            preferences.edit().putBoolean("enabled", true).apply()
            return false
        }
        // Recreate if the caller changed scope; otherwise repeated show is idempotent.
        if (icon != null && panelOwner?.get() === note) {
            refreshBounds()
            if (icon != null) preferences.edit().putBoolean("enabled", true).apply()
            return icon != null
        }
        removeLauncher()
        val wm = (note ?: host).getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val lp = WindowManager.LayoutParams(
            1, 1,
            if (note != null) WindowManager.LayoutParams.TYPE_APPLICATION_PANEL
            else WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.OPAQUE
        ).apply {
            gravity = Gravity.TOP or Gravity.LEFT
            windowAnimations = 0
            title = "ProducteeV launcher"
            if (note != null) token = note.window.decorView.windowToken
            if (Build.VERSION.SDK_INT >= 30) setFitInsetsTypes(0)
        }
        manager = wm
        params = lp
        panelOwner = note?.let { WeakReference(it) }
        try {
            updateGeometry()
            val view = LinearLayout(note ?: host).apply {
                orientation = LinearLayout.HORIZONTAL
                setBackgroundColor(Color.WHITE)
                addView(LauncherView(context, true).apply {
                    visibility = if (panelVisible) View.VISIBLE else View.GONE
                }, LinearLayout.LayoutParams(lp.height, lp.height))
                addView(LauncherView(context, false), LinearLayout.LayoutParams(lp.height, lp.height))
            }
            icon = view
            wm.addView(view, lp)
            // Event-driven bounds updates, no timer or display polling.
            host.registerComponentCallbacks(this)
            watching = true
            view.setOnApplyWindowInsetsListener { _, insets ->
                refreshBounds()
                insets
            }
            preferences.edit().putBoolean("enabled", true).apply()
            return true
        } catch (e: Exception) {
            removeLauncher()
            throw e
        }
    }

    private fun restoreLauncher() {
        if (invalidated || !preferences.getBoolean("enabled", true) ||
            (noteActivity() == null && !overlayAllowed())) return
        try {
            showLauncher()
        } catch (error: Exception) {
            reportError("Cannot restore Notes launcher", error)
        }
    }

    private fun reportError(message: String, error: Exception) {
        removeLauncher()
        Log.e("ProducteeV", message, error)
        if (react.hasActiveReactInstance()) {
            react.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("producteev_floating_error", "$message: ${error.cause?.message ?: error.message}")
        }
    }

    @ReactMethod
    fun hide(promise: Promise) = run(promise) {
        preferences.edit().putBoolean("enabled", false).apply()
        removeLauncher()
        promise.resolve(null)
    }

    @ReactMethod
    fun `suspend`(promise: Promise) = run(promise) {
        removeLauncher()
        promise.resolve(null)
    }

    @ReactMethod
    fun resume(promise: Promise) = run(promise) {
        if (preferences.getBoolean("enabled", true)) promise.resolve(showLauncher())
        else promise.resolve(false)
    }

    @ReactMethod
    fun setPanelVisible(visible: Boolean, promise: Promise) = run(promise) {
        panelVisible = visible && noteScope.refresh()
        icon?.getChildAt(0)?.visibility = if (panelVisible) View.VISIBLE else View.GONE
        refreshBounds()
        promise.resolve(null)
    }

    // NativeEventEmitter compatibility; DeviceEventEmitter also works.
    @ReactMethod fun addListener(eventName: String) = Unit
    @ReactMethod fun removeListeners(count: Double) = Unit

    private fun updateGeometry() {
        val wm = manager ?: return
        bounds = if (Build.VERSION.SDK_INT >= 30) {
            val metrics = wm.currentWindowMetrics
            val insets = metrics.windowInsets.getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
            )
            LauncherBounds(
                insets.left, insets.top,
                metrics.bounds.width() - insets.right, metrics.bounds.height() - insets.bottom
            )
        } else {
            // API 27-29: visible frame excludes bars/IME and is available for panels.
            val frame = Rect()
            val owner = panelOwner?.get()
            if (owner != null) {
                owner.window.decorView.getWindowVisibleDisplayFrame(frame)
            } else {
                @Suppress("DEPRECATION")
                wm.defaultDisplay.getRectSize(frame)
                val resources = host.resources
                val status = resources.getIdentifier("status_bar_height", "dimen", "android")
                if (status != 0) frame.top += resources.getDimensionPixelSize(status)
            }
            LauncherBounds(frame.left, frame.top, frame.right, frame.bottom)
        }
        val buttons = if (panelVisible) 2 else 1
        val size = min(
            (44 * host.resources.displayMetrics.density).roundToInt(),
            min((bounds.right - bounds.left) / buttons, bounds.bottom - bounds.top).coerceAtLeast(1)
        ).coerceAtLeast(1)
        params?.apply {
            width = size * buttons
            height = size
            val anchor = bounds.bottomRight(size)
            x = anchor.first - size * (buttons - 1)
            y = anchor.second
        }
    }

    private fun refreshBounds() {
        val lp = params ?: return
        val old = listOf(lp.x, lp.y, lp.width, lp.height)
        updateGeometry()
        icon?.let { bar ->
            for (i in 0 until bar.childCount) {
                bar.getChildAt(i).layoutParams = LinearLayout.LayoutParams(lp.height, lp.height)
            }
        }
        if (old != listOf(lp.x, lp.y, lp.width, lp.height)) updateWindow()
    }

    private fun updateWindow() {
        val view = icon ?: return
        try {
            manager?.updateViewLayout(view, params)
        } catch (error: RuntimeException) {
            Log.e("ProducteeV", "Could not move floating launcher", error)
            if (react.hasActiveReactInstance()) {
                react.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("producteev_floating_error", error.message ?: "Could not move floating launcher")
            }
            removeLauncher()
        }
    }

    private fun removeLauncher() {
        icon?.let {
            it.setOnApplyWindowInsetsListener(null)
            try {
                manager?.removeViewImmediate(it)
            } catch (error: IllegalArgumentException) {
                Log.w("ProducteeV", "Floating launcher was already detached", error)
            }
        }
        icon = null
        params = null
        manager = null
        panelOwner = null
        if (watching) {
            host.unregisterComponentCallbacks(this)
            watching = false
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        main.post { if (!invalidated) refreshBounds() }
    }
    @Suppress("OVERRIDE_DEPRECATION")
    override fun onLowMemory() = Unit

    override fun onActivityResumed(activity: Activity) {
        if (isNote(activity)) resumedNote = WeakReference(activity)
        restoreLauncher()
    }
    override fun onActivityPaused(activity: Activity) {
        if (isNote(activity)) panelVisible = false
        if (resumedNote?.get() === activity) resumedNote = null
        if (panelOwner?.get() === activity) removeLauncher()
    }
    override fun onActivityDestroyed(activity: Activity) = onActivityPaused(activity)
    override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityStopped(activity: Activity) = onActivityPaused(activity)
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit

    override fun invalidate() {
        invalidated = true
        main.post {
            removeLauncher()
            try {
                noteScope.stop()
            } catch (error: Exception) {
                Log.e("ProducteeV", "Could not unregister foreground Notes monitor", error)
            }
            resumedNote = null
            if (lifecycleRegistered) application?.unregisterActivityLifecycleCallbacks(this)
            lifecycleRegistered = false
        }
        super.invalidate()
    }

    private inner class LauncherView(context: Context, private val menu: Boolean) : View(context) {
        private val paint = Paint().apply { color = Color.BLACK; strokeWidth = 2f }
        private val check = Path()
        private val gesture = LauncherGesture(ViewConfiguration.get(context).scaledTouchSlop)
        private var pointer = -1

        init {
            contentDescription = if (menu) "Main menu" else "Open ProducteeV"
            isClickable = true
            isFocusable = true
            setBackgroundColor(Color.WHITE)
            setLayerType(LAYER_TYPE_SOFTWARE, null)
        }

        override fun getAccessibilityClassName(): CharSequence = Button::class.java.name

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 1f
            canvas.drawRect(.5f, .5f, width - .5f, height - .5f, paint)
            val saved = canvas.save()
            canvas.scale(width / 256f, height / 256f)
            if (menu) {
                paint.strokeWidth = 9f
                check.reset()
                for (i in 0 until 32) {
                    val angle = i * Math.PI / 16
                    val radius = if (i % 4 == 0 || i % 4 == 3) 98.0 else 77.0
                    val x = (128 + radius * kotlin.math.cos(angle)).toFloat()
                    val y = (128 + radius * kotlin.math.sin(angle)).toFloat()
                    if (i == 0) check.moveTo(x, y) else check.lineTo(x, y)
                }
                check.close()
                canvas.drawPath(check, paint)
                canvas.drawCircle(128f, 128f, 33f, paint)
                canvas.restoreToCount(saved)
                return
            }
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 10f
            check.reset()
            check.moveTo(56f, 24f)
            check.lineTo(164f, 24f)
            check.lineTo(200f, 60f)
            check.lineTo(200f, 220f)
            check.quadTo(200f, 232f, 188f, 232f)
            check.lineTo(56f, 232f)
            check.quadTo(44f, 232f, 44f, 220f)
            check.lineTo(44f, 36f)
            check.quadTo(44f, 24f, 56f, 24f)
            check.close()
            canvas.drawPath(check, paint)
            check.reset()
            check.moveTo(164f, 24f)
            check.lineTo(164f, 60f)
            check.lineTo(200f, 60f)
            canvas.drawPath(check, paint)
            paint.strokeWidth = 7f
            for (top in listOf(83f, 131f, 179f)) {
                canvas.drawRect(68f, top, 95f, top + 27f, paint)
            }
            paint.strokeWidth = 8f
            canvas.drawLine(113f, 97f, 170f, 97f, paint)
            canvas.drawLine(113f, 145f, 170f, 145f, paint)
            canvas.drawLine(113f, 193f, 157f, 193f, paint)
            check.reset()
            check.moveTo(73f, 95f)
            check.lineTo(81f, 103f)
            check.lineTo(99f, 82f)
            canvas.drawPath(check, paint)
            canvas.restoreToCount(saved)
        }

        override fun performClick(): Boolean {
            super.performClick()
            if (!invalidated && parent === icon && react.hasActiveReactInstance()) {
                react.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit(if (menu) "producteev_floating_menu" else "producteev_floating_open", null)
            }
            return true
        }

        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (params == null) return false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    pointer = event.getPointerId(0)
                    gesture.start(event.rawX, event.rawY)
                    return true
                }
                MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL -> {
                    pointer = -1
                }
                MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP -> {
                    if (pointer == -1 || event.getPointerId(0) != pointer) return true
                    gesture.move(event.rawX, event.rawY)
                    if (event.actionMasked == MotionEvent.ACTION_UP) {
                        pointer = -1
                        if (!gesture.dragging) performClick()
                    }
                }
                MotionEvent.ACTION_POINTER_UP -> pointer = -1
            }
            return true
        }
    }
}
