package nebrio.desktop

import nebrio.platform.FileStore
import nebrio.screens.apps.Kept
import nebrio.window.WindowMind

/** A rectangle on the desktop, in the window system's units (what Compose calls dp on a window). */
data class Rect(val x: Int, val y: Int, val w: Int, val h: Int) {
    fun intersect(o: Rect): Rect? {
        val l = maxOf(x, o.x); val t = maxOf(y, o.y); val r = minOf(x + w, o.x + o.w); val b = minOf(y + h, o.y + o.h)
        return if (r > l && b > t) Rect(l, t, r - l, b - t) else null
    }
    val area: Long get() = w.toLong() * h
}

/** Where the window was: its place and size, maximised or not. */
data class Place(val x: Int, val y: Int, val w: Int, val h: Int, val maximized: Boolean = false) {
    val rect get() = Rect(x, y, w, h)
}

/**
 * The window's place, kept and given back. Given back on a screen there is now: a window whose title bar
 * would be on a screen that has gone (a display unplugged, another arrangement) comes back on the main screen, as large
 * as it was where that fits. Never smaller than [LeastW] by [LeastH].
 */
object WindowPlace {
    /** The least size: a phone's width (the screens' narrowest) and room for a list and the box. */
    const val LeastW = 360
    const val LeastH = 480
    /** The first start: as the core lays its three parts out (a smaller screen makes it smaller). */
    val FirstW = WindowMind.First.width
    val FirstH = WindowMind.First.height
    private const val File = "window.json"

    fun restore(saved: Place?, screens: List<Rect>, first: Rect? = screens.firstOrNull()): Place {
        val main = first ?: Rect(0, 0, FirstW, FirstH)
        if (saved == null) return centred(FirstW, FirstH, main)
        // The title bar (its top 40 units, less the ends) has to be on a screen for the window to be found and moved.
        val bar = Rect(saved.x + 40, saved.y, maxOf(1, saved.w - 80), 40)
        val home = screens.maxByOrNull { s -> bar.intersect(s)?.area ?: 0L }?.takeIf { s -> (bar.intersect(s)?.let { it.w >= 60 && it.h >= 20 }) == true }
        val on = home ?: main
        val w = saved.w.coerceIn(LeastW, maxOf(LeastW, on.w)); val h = saved.h.coerceIn(LeastH, maxOf(LeastH, on.h))
        if (home == null) return centred(w, h, main).copy(maximized = saved.maximized)
        // On its screen: kept, but pulled in so it doesn't hang off the edge after a screen grew smaller.
        val x = saved.x.coerceIn(on.x, maxOf(on.x, on.x + on.w - w)); val y = saved.y.coerceIn(on.y, maxOf(on.y, on.y + on.h - h))
        return Place(x, y, w, h, saved.maximized)
    }

    private fun centred(w: Int, h: Int, s: Rect): Place {
        val cw = minOf(w, s.w).coerceAtLeast(LeastW); val ch = minOf(h, s.h).coerceAtLeast(LeastH)
        return Place(s.x + (s.w - cw) / 2, s.y + (s.h - ch) / 2, cw, ch)
    }

    fun load(store: FileStore): Place? {
        val o = Kept.read(store, File) ?: return null
        val n = { k: String -> Kept.long(o, k)?.takeIf { it in -100_000..100_000 }?.toInt() }
        return Place(n("x") ?: return null, n("y") ?: return null, n("w") ?: return null, n("h") ?: return null, Kept.bool(o, "maximized") ?: false)
            .takeIf { it.w >= 100 && it.h >= 100 }
    }

    fun save(store: FileStore, p: Place) = Kept.write(store, File, mapOf("x" to p.x, "y" to p.y, "w" to p.w, "h" to p.h, "maximized" to p.maximized))

    /** The screens as AWT knows them now (empty without a display). */
    fun screens(): List<Rect> = try {
        val ge = java.awt.GraphicsEnvironment.getLocalGraphicsEnvironment()
        if (java.awt.GraphicsEnvironment.isHeadless()) emptyList()
        else {
            val main = ge.defaultScreenDevice
            (listOf(main) + ge.screenDevices.filter { it != main }).map { d ->
                val b = d.defaultConfiguration.bounds
                val ins = java.awt.Toolkit.getDefaultToolkit().getScreenInsets(d.defaultConfiguration)
                Rect(b.x + ins.left, b.y + ins.top, b.width - ins.left - ins.right, b.height - ins.top - ins.bottom)
            }
        }
    } catch (_: Exception) { emptyList() }
}
