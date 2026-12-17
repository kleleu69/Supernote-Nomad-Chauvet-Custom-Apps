package com.boxtodo

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Binder
import android.os.Build
import android.os.Handler
import android.os.IInterface
import android.os.Looper
import android.os.Parcel
import android.os.PowerManager
import java.lang.reflect.Proxy

internal class NoteForegroundMonitor(
    private val context: Context,
    private val changed: (Boolean, Long) -> Unit,
    private val failed: (Exception) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private var service: Any? = null
    private var listener: Any? = null
    private var listenerType: Class<*>? = null
    private var receiverRegistered = false
    private var failure: Exception? = null
    private var initialized = false
    var active = false
        private set
    var revision = 0L
        private set

    private val update = Runnable {
        try {
            refresh()
        } catch (error: Exception) {
            failure = error
            publish(false)
            failed(error)
        }
    }

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_SCREEN_OFF) publish(false)
            else main.post(update)
        }
    }

    // This privileged API is provided by the system-UID Nomad host on Android 11.
    // Unsupported hosts fail closed rather than displaying an unscoped overlay.
    @SuppressLint("BlockedPrivateApi", "PrivateApi")
    fun start() {
        try {
            // PluginHost has MANAGE_ACTIVITY_STACKS on the Nomad. Bind to the
            // platform's AIDL interface without shipping framework classes.
            val type = Class.forName("android.app.ITaskStackListener")
            val stub = Class.forName("android.app.ITaskStackListener\$Stub")
            val transaction = stub.getDeclaredField("TRANSACTION_onTaskStackChanged").apply {
                isAccessible = true
            }.getInt(null)
            val descriptor = "android.app.ITaskStackListener"
            val binder = object : Binder() {
                override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
                    if (code == transaction) {
                        data.enforceInterface(descriptor)
                        main.removeCallbacks(update)
                        main.post(update)
                        reply?.writeNoException()
                        return true
                    }
                    return super.onTransact(code, data, reply, flags)
                }
            }
            val callback = Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { proxy, method, args ->
                when (method.name) {
                    "asBinder" -> binder
                    "onTaskStackChanged" -> { main.post(update); null }
                    "hashCode" -> System.identityHashCode(proxy)
                    "equals" -> proxy === args?.firstOrNull()
                    "toString" -> "ProducteeVNoteForegroundListener"
                    else -> null
                }
            }
            check(callback is IInterface) { "Invalid task listener interface" }
            binder.attachInterface(callback, descriptor)
            val manager = Class.forName("android.app.ActivityTaskManager")
                .getDeclaredMethod("getService").invoke(null)
                ?: throw IllegalStateException("Activity task service is unavailable")
            val api = Class.forName("android.app.IActivityTaskManager")
            api.getMethod("registerTaskStackListener", type).invoke(manager, callback)
            service = manager
            listener = callback
            listenerType = type
            val filter = IntentFilter(Intent.ACTION_SCREEN_OFF).apply { addAction(Intent.ACTION_SCREEN_ON) }
            if (Build.VERSION.SDK_INT >= 33) {
                context.registerReceiver(screen, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                context.registerReceiver(screen, filter)
            }
            receiverRegistered = true
            refresh()
        } catch (error: Exception) {
            failure = error
            publish(false)
            failed(error)
        }
    }

    fun refresh(): Boolean {
        failure?.let { throw IllegalStateException("Cannot verify foreground Notes", it) }
        check(listener != null) { "Foreground Notes monitoring is unavailable" }
        val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        @Suppress("DEPRECATION")
        val top = manager.getRunningTasks(1).firstOrNull()?.topActivity
            ?: throw IllegalStateException("Cannot identify the foreground activity")
        publish(power.isInteractive &&
            top.packageName == "com.ratta.supernote.note" &&
            top.className == "com.ratta.supernote.note.view.NoteInsidePagesActivity")
        return active
    }

    private fun publish(next: Boolean) {
        if (!initialized || next != active) {
            initialized = true
            active = next
            revision++
            changed(active, revision)
        }
    }

    fun stop() {
        main.removeCallbacks(update)
        if (receiverRegistered) {
            context.unregisterReceiver(screen)
            receiverRegistered = false
        }
        val callback = listener
        val type = listenerType
        try {
            if (callback != null && type != null) {
                Class.forName("android.app.IActivityTaskManager")
                    .getMethod("unregisterTaskStackListener", type).invoke(service, callback)
            }
        } finally {
            listener = null
            service = null
            publish(false)
        }
    }
}
