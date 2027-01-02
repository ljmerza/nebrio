package nebrio.testing

import java.io.File
import java.io.UncheckedIOException
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path

/**
 * Every file under [dirs] with what is in it. The app goes on writing meanwhile, each file written beside and moved over the old
 * one: when one goes away under the reading, all is read again. Looked at three times, since a folder read just as a file in it is
 * replaced may not list it.
 */
fun filesIn(vararg dirs: File): Map<File, String> {
    repeat(200) {
        try {
            val names = (1..3).flatMap { dirs.filter { it.exists() }.flatMap { d -> Files.walk(d.toPath()).use { w -> w.filter { Files.isRegularFile(it) }.toList() } } }.toSet<Path>()
            return names.associate { it.toFile() to String(Files.readAllBytes(it), Charsets.ISO_8859_1) }
        } catch (_: NoSuchFileException) { } catch (e: UncheckedIOException) { if (e.cause !is NoSuchFileException) throw e }
        Thread.sleep(5)
    }
    throw AssertionError("${dirs.toList()} never held still")
}
