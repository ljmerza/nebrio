package nebrio.demo

import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.util.zip.CRC32
import java.util.zip.Deflater
import java.util.zip.Inflater

/**
 * A picture's file with the picture and nothing beside it: its size, its points, its end. No time, no program's name, no colour profile, no words.
 * Written here and not by the system's own writer, because each of those adds something of its own.
 */
object Png {
    private val Mark = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

    fun write(to: File, width: Int, height: Int, argb: IntArray) {
        require(argb.size == width * height)
        val row = width * 3
        val raw = ByteArray((row + 1) * height)
        val before = ByteArray(row); val now = ByteArray(row)
        val tries = Array(5) { ByteArray(row) }
        var at = 0
        for (y in 0 until height) {
            for (x in 0 until width) {
                val p = argb[y * width + x]
                require(p ushr 24 == 0xFF) { "a point one can see through at $x, $y" }
                now[x * 3] = (p shr 16).toByte(); now[x * 3 + 1] = (p shr 8).toByte(); now[x * 3 + 2] = p.toByte()
            }
            for (i in 0 until row) {
                val v = now[i].toInt() and 255
                val a = if (i >= 3) now[i - 3].toInt() and 255 else 0
                val b = before[i].toInt() and 255
                val c = if (i >= 3) before[i - 3].toInt() and 255 else 0
                tries[0][i] = v.toByte(); tries[1][i] = (v - a).toByte(); tries[2][i] = (v - b).toByte(); tries[3][i] = (v - (a + b) / 2).toByte(); tries[4][i] = (v - near(a, b, c)).toByte()
            }
            val best = tries.indices.minBy { f -> tries[f].sumOf { kotlin.math.abs(it.toInt()) } }
            raw[at++] = best.toByte()
            tries[best].copyInto(raw, at); at += row
            now.copyInto(before)
        }
        val out = ByteArrayOutputStream()
        out.write(Mark)
        out.chunk("IHDR", ByteArrayOutputStream().also { DataOutputStream(it).run { writeInt(width); writeInt(height); write(byteArrayOf(8, 2, 0, 0, 0)) } }.toByteArray())
        out.chunk("IDAT", Deflater(9).run { setInput(raw); finish(); val o = ByteArrayOutputStream(); val b = ByteArray(65_536); while (!finished()) o.write(b, 0, deflate(b)); end(); o.toByteArray() })
        out.chunk("IEND", ByteArray(0))
        to.parentFile.mkdirs()
        to.writeBytes(out.toByteArray())
    }

    private fun near(a: Int, b: Int, c: Int): Int {
        val p = a + b - c
        val pa = kotlin.math.abs(p - a); val pb = kotlin.math.abs(p - b); val pc = kotlin.math.abs(p - c)
        return if (pa <= pb && pa <= pc) a else if (pb <= pc) b else c
    }

    private fun ByteArrayOutputStream.chunk(name: String, data: ByteArray) {
        val body = name.toByteArray() + data
        DataOutputStream(this).run { writeInt(data.size); write(body); writeInt(CRC32().also { it.update(body) }.value.toInt()) }
    }

    class Found(val width: Int, val height: Int, val argb: IntArray)

    /** Reads a file [write] wrote, and fails for anything in it that isn't the picture: another part, bytes after the end or behind the points. */
    fun readNothingElse(bytes: ByteArray): Found {
        require(bytes.size > 8 && bytes.copyOf(8).contentEquals(Mark)) { "not a PNG" }
        val b = java.nio.ByteBuffer.wrap(bytes, 8, bytes.size - 8)
        fun part(name: String): ByteArray {
            val size = b.int
            require(size in 0..b.remaining()) { "a part of a wrong length" }
            val head = ByteArray(4).also { b.get(it) }
            require(String(head, Charsets.ISO_8859_1) == name) { "a part ${String(head, Charsets.ISO_8859_1)} where only $name belongs" }
            val data = ByteArray(size).also { b.get(it) }
            require(b.int == CRC32().also { it.update(head); it.update(data) }.value.toInt()) { "$name is damaged" }
            return data
        }
        val head = java.nio.ByteBuffer.wrap(part("IHDR"))
        val width = head.int; val height = head.int
        require(head.remaining() == 5 && head.get().toInt() == 8 && head.get().toInt() == 2) { "not plain colours" }
        val packed = part("IDAT")
        part("IEND")
        require(b.remaining() == 0) { "${b.remaining()} bytes after the picture's end" }
        val row = width * 3
        val raw = ByteArray((row + 1) * height)
        val i = Inflater().apply { setInput(packed) }
        var got = 0
        while (got < raw.size && !i.finished()) { val n = i.inflate(raw, got, raw.size - got); require(n > 0 || i.finished()) { "the points are cut short" }; got += n }
        require(got == raw.size) { "the points are cut short" }
        require(i.inflate(ByteArray(1)) == 0 && i.finished() && i.remaining == 0) { "more than the points lies behind them" }
        i.end()
        val argb = IntArray(width * height)
        val before = IntArray(row); val now = IntArray(row)
        var at = 0
        for (y in 0 until height) {
            val f = raw[at++].toInt()
            for (x in 0 until row) {
                val a = if (x >= 3) now[x - 3] else 0; val u = before[x]; val c = if (x >= 3) before[x - 3] else 0
                now[x] = ((raw[at++].toInt() and 255) + when (f) { 0 -> 0; 1 -> a; 2 -> u; 3 -> (a + u) / 2; 4 -> near(a, u, c); else -> error("a row of no known kind") }) and 255
            }
            for (x in 0 until width) argb[y * width + x] = (0xFF shl 24) or (now[x * 3] shl 16) or (now[x * 3 + 1] shl 8) or now[x * 3 + 2]
            now.copyInto(before)
        }
        return Found(width, height, argb)
    }
}
