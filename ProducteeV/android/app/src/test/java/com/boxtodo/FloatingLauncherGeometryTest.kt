package com.boxtodo

/**
 * Dependency-free native checks. Run main with the Kotlin compiler/runtime; no
 * Android device, JS runtime, JUnit dependency or app build changes required.
 */
object FloatingLauncherGeometryTest {
    @JvmStatic
    fun main(args: Array<String>) {
        val portrait = LauncherBounds(0, 24, 1080, 1840)
        check(portrait.clampX(-100, 48) == 0)
        check(portrait.clampX(2000, 48) == 1032)
        check(portrait.clampY(-100, 48) == 24)
        check(portrait.clampY(2000, 48) == 1792)
        check(portrait.clampX(350, 48) == 350)
        check(portrait.bottomRight(103) == Pair(977, 1737))
        check(LauncherBounds(0, 0, 1404, 1872).bottomRight(103) == Pair(1301, 1769))

        val landscape = LauncherBounds(30, 0, 1800, 1000)
        check(landscape.clampY(1792, 48) == 952) // Saved portrait position.
        check(landscape.clampX(0, 48) == 30) // Side cutout.
        check(landscape.bottomRight(103) == Pair(1697, 897))
        val tiny = LauncherBounds(10, 20, 25, 30)
        check(tiny.clampX(99, 48) == 10)
        check(tiny.clampY(-99, 48) == 20)
        check(tiny.bottomRight(48) == Pair(10, 20))

        val gesture = LauncherGesture(8)
        gesture.start(100f, 100f)
        gesture.move(105f, 105f)
        check(!gesture.dragging) // Diagonal jitter stays below radial slop.
        gesture.move(108f, 100f)
        check(!gesture.dragging)
        check(gesture.move(109f, 100f) == Pair(9, 0))
        check(gesture.dragging)
        gesture.move(100f, 100f)
        check(gesture.dragging) // Returning to origin must not emit a click.
        gesture.start(50f, 50f)
        check(!gesture.dragging)
        check(gesture.move(30f, 20f) == Pair(-20, -30))
        check(gesture.dragging)
        println("FloatingLauncher geometry and gesture checks passed")
    }
}
