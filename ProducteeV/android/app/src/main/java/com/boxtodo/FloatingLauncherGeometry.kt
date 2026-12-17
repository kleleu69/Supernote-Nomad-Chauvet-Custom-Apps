package com.boxtodo

import kotlin.math.max

/** Screen-local pixel coordinates; also handles a screen smaller than the launcher. */
internal data class LauncherBounds(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    fun clampX(x: Int, size: Int) = x.coerceIn(left, max(left, right - size))
    fun clampY(y: Int, size: Int) = y.coerceIn(top, max(top, bottom - size))
    fun bottomRight(size: Int) = Pair(clampX(right, size), clampY(bottom, size))
}

/** Once a gesture crosses touch slop it must never become a click again. */
internal class LauncherGesture(private val slop: Int) {
    private var startX = 0f
    private var startY = 0f
    var dragging = false
        private set

    fun start(x: Float, y: Float) {
        startX = x
        startY = y
        dragging = false
    }

    fun move(x: Float, y: Float): Pair<Int, Int> {
        val dx = x - startX
        val dy = y - startY
        if (dx * dx + dy * dy > slop.toFloat() * slop) dragging = true
        return Pair(dx.toInt(), dy.toInt())
    }
}
