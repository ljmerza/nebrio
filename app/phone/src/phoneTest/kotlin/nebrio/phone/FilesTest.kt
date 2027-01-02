package nebrio.phone

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.ExifInterface
import android.net.Uri
import kotlinx.coroutines.runBlocking
import nebrio.platform.FullTellingFileStore
import nebrio.platform.KeptOutOfBackups
import nebrio.talk.LocalFileRef
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException

/** Where files are kept, written whole, the disk full, and attachments copied in and made ready. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FilesTest {
    private val context get() = Kit.context
    @After fun end() = Kit.end()

    @Test fun `CS-36 everything the core keeps is under noBackupFilesDir, in the folders named for it`() {
        val parts = Kit.parts()
        val root = context.noBackupFilesDir.canonicalFile
        for (f in listOf(parts.folders.files, parts.folders.blobs, parts.folders.local, parts.folders.own)) {
            assertTrue("$f under no-backup", f.canonicalPath.startsWith(root.path + "/"))
            assertTrue(f.isDirectory)
        }
        parts.platform.files.write("home.json", "{}".toByteArray())
        assertTrue(File(parts.folders.files, "home.json").isFile)
        assertTrue(KeptOutOfBackups.file("home.json"))
        parts.platform.blobs.write("debug-log.txt", "x".toByteArray())
        assertTrue(File(parts.folders.blobs, "debug-log.txt").isFile)
        // The passing ones are in the cache, which no backup takes either.
        assertTrue(parts.folders.handed.canonicalPath.startsWith(context.cacheDir.canonicalPath))
    }

    @Test fun `a file is replaced whole, never half`() {
        var stopAt: String? = null
        val store = FullTellingFileStore(File(context.noBackupFilesDir, "t").toPath(), { Long.MAX_VALUE }, {}) { step -> if (step == stopAt) throw IOException("stopped at $step") }
        store.write("servers.json", "old".toByteArray())
        stopAt = "rename"
        try { store.write("servers.json", "new and longer".toByteArray()); fail() } catch (_: IOException) { }
        assertArrayEquals("old".toByteArray(), store.read("servers.json"))
        assertEquals(listOf("servers.json"), store.list())
    }

    @Test fun `a full disk is said, the old file kept, and the core told it failed`() {
        var full = 0
        var free = 1_000L
        val store = FullTellingFileStore(File(context.noBackupFilesDir, "t2").toPath(), { free }, { full++ }) { step -> if (step == "fsync") throw IOException("write failed: ENOSPC (No space left on device)") }
        try { store.write("home.json", "x".toByteArray()); fail() } catch (_: IOException) { }
        assertEquals(1, full)
        assertNull(store.read("home.json"))
        free = Long.MAX_VALUE
        assertTrue(FullTellingFileStore.isFull(IOException("ENOSPC"), free))
        assertFalse(FullTellingFileStore.isFull(IOException("permission denied"), free))
    }

    @Test fun `the host says the disk is full once a minute at most, and records no crash for it`() {
        val phone = Kit.phone().start()
        phone.failed(IOException("No space left on device"))
        phone.failed(IOException("No space left on device"))
        assertEquals(nebrio.home.WordsHome.diskFull(desktop = false), phone.app.home.notes.now.value?.words)
    }

    @Test fun `a shared file is copied in at once and read by offset under its own address`() {
        val parts = Kit.parts()
        val uri = Uri.parse("content://com.other.app.files/doc/42")
        val bytes = ByteArray(10_000) { (it % 251).toByte() }
        shadowOf(context.contentResolver).registerInputStream(uri, ByteArrayInputStream(bytes))
        assertTrue(parts.copies.keepShared(uri))
        assertEquals(10_000L, parts.copies.length(uri.toString()))
        assertArrayEquals(bytes.copyOfRange(4_000, 4_100), parts.copies.read(uri.toString(), 4_000, 100))
        assertEquals(0, parts.copies.read(uri.toString(), 20_000, 10).size)
        // Never a path or a file: address from a stranger.
        assertFalse(parts.copies.keepShared(Uri.parse("file:///data/data/${context.packageName}/no_backup/files/servers.json")))
        assertNull(parts.copies.length("/data/data/${context.packageName}/no_backup/files/servers.json"))
    }

    @Test fun `a file is made ready as a private copy, so the original may change`() = runBlocking {
        val parts = Kit.parts()
        val uri = Uri.parse("content://com.other.app.files/doc/7")
        shadowOf(context.contentResolver).registerInputStream(uri, ByteArrayInputStream("hello".toByteArray()))
        parts.copies.keepShared(uri)
        val ready = parts.copies.prepare(LocalFileRef(uri.toString(), "notes.txt", "text/plain", LocalFileRef.Kind.File))!!
        assertTrue(ready.ref.startsWith(LocalCopies.Copy))
        assertEquals("notes.txt", ready.name)
        assertArrayEquals("hello".toByteArray(), parts.copies.read(ready.ref, 0, 100))
        // Ready once is ready.
        assertEquals(ready, parts.copies.prepare(ready))
        // Something unreadable is null.
        assertNull(parts.copies.prepare(LocalFileRef("content://gone/x", "x", "text/plain", LocalFileRef.Kind.File)))
        assertNull(parts.copies.prepare(LocalFileRef("file:///etc/hosts", "hosts", "text/plain", LocalFileRef.Kind.File)))
    }

    @Test fun `a photo is reduced, turned upright and carries no location`() = runBlocking {
        val parts = Kit.parts()
        // A 3000×1000 photo the camera kept on its side, with a place it was taken.
        val src = File(context.cacheDir, "camera.jpg")
        val bmp = Bitmap.createBitmap(3000, 1000, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED); setPixel(0, 0, Color.BLUE) }
        src.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 100, it) }
        ExifInterface(src.path).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
            setAttribute(ExifInterface.TAG_GPS_LATITUDE, "51/1,30/1,0/1"); setAttribute(ExifInterface.TAG_GPS_LATITUDE_REF, "N")
            setAttribute(ExifInterface.TAG_GPS_LONGITUDE, "0/1,7/1,0/1"); setAttribute(ExifInterface.TAG_GPS_LONGITUDE_REF, "W")
            saveAttributes()
        }
        val before = ExifInterface(src.path)
        assertEquals("the original has a place", "51/1,30/1,0/1", before.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
        assertEquals(ExifInterface.ORIENTATION_ROTATE_90, before.getAttributeInt(ExifInterface.TAG_ORIENTATION, 0))
        val uri = Uri.parse("content://com.other.app.files/photo/1")
        shadowOf(context.contentResolver).registerInputStream(uri, src.inputStream())
        val picked = parts.copies.keepPicked(uri, picture = true)!!
        assertEquals(LocalFileRef.Kind.Photo, picked.kind)
        val ready = parts.copies.prepare(picked)!!
        assertEquals("image/jpeg", ready.contentType)
        val out = parts.copies.read(ready.ref, 0, 50_000_000)
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(out, 0, out.size, o)
        assertTrue("upright: taller than wide (${o.outWidth}×${o.outHeight})", o.outHeight > o.outWidth)
        assertTrue("at most 2,576 on its long side", maxOf(o.outWidth, o.outHeight) <= LocalCopies.Longest)
        val exif = ExifInterface(ByteArrayInputStream(out))
        assertFalse("no location", exif.getLatLong(FloatArray(2)))
        assertNull(exif.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
        val rotation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED)
        assertTrue(rotation == ExifInterface.ORIENTATION_UNDEFINED || rotation == ExifInterface.ORIENTATION_NORMAL)
    }

    @Test fun `a picture that isn't one is unreadable`() {
        assertNull(Pictures.toSend("not a picture".toByteArray(), LocalCopies.Longest))
        val small = ByteArrayOutputStream().also { Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        val out = Pictures.toSend(small, LocalCopies.Longest)!!
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(out, 0, out.size, o)
        assertEquals(40, o.outWidth)
    }

    @Test fun `names from outside are made safe`() {
        // Another app names what it hands over: whatever stands before the last separator of either kind is a way to somewhere else, …
        assertEquals("servers.json", LocalCopies.cleanName("/data/user/0/io.github.ljmerza.nebrio/no_backup/servers.json"))
        assertEquals("alto.pdf", LocalCopies.cleanName("scores\\..\\../spring\\alto.pdf"))
        // … a letter nobody sees would show another name than the file has, …
        assertEquals("tidefdp.exe", LocalCopies.cleanName("tide\u0007fdp.exe\u0000"))
        // … and with nothing left of it, it still needs one.
        for (nothing in listOf("", "..", "harvest/", ". .")) assertTrue(nothing, LocalCopies.cleanName(nothing).let { it.isNotBlank() && it.trim('.', ' ').isNotEmpty() && '/' !in it })
        assertTrue(LocalCopies.validName("0a1b"))
        assertFalse(LocalCopies.validName("../x"))
    }

    @Test fun `old copies are tidied away`() {
        val parts = Kit.parts()
        val old = File(parts.folders.local, "copy-aa").apply { writeText("x"); setLastModified(System.currentTimeMillis() - 40L * 86_400_000) }
        val fresh = File(parts.folders.local, "copy-bb").apply { writeText("y") }
        parts.copies.tidy()
        assertFalse(old.exists()); assertTrue(fresh.exists())
    }

    /** How finely a JPEG was pressed: its own tables, which stand in the file. */
    private fun tables(jpeg: ByteArray): String {
        var at = 2; val out = StringBuilder()
        while (at + 4 < jpeg.size && (jpeg[at].toInt() and 0xff) == 0xff) {
            val kind = jpeg[at + 1].toInt() and 0xff; val long = ((jpeg[at + 2].toInt() and 0xff) shl 8) or (jpeg[at + 3].toInt() and 0xff)
            if (kind == 0xda) break
            if (kind == 0xdb) out.append(jpeg.copyOfRange(at + 4, at + 2 + long).joinToString(","))
            at += 2 + long
        }
        return out.toString()
    }

    @Test fun `a photo is 2,576 pixels on its long side, pressed at 90 of 100`() {
        fun jpeg(b: Bitmap, quality: Int) = ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
        val big = Bitmap.createBitmap(3000, 1500, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.GRAY) }
        val out = Pictures.toSend(jpeg(big, 100), LocalCopies.Longest)!!
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }; BitmapFactory.decodeByteArray(out, 0, out.size, o)
        assertEquals(2576 to 1288, o.outWidth to o.outHeight)
        val small = Bitmap.createScaledBitmap(big, 200, 100, true)
        assertTrue(tables(out).isNotEmpty())
        assertEquals(tables(jpeg(small, 90)), tables(out)); assertFalse(tables(jpeg(small, 85)) == tables(out))
    }
}
