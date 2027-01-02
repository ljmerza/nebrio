package nebrio.demo

import jdk.jfr.Recording
import jdk.jfr.consumer.RecordingFile
import java.io.File
import java.net.InetAddress

/** Watches, from inside Java itself, with whom this program talks. */
object OnlyHere {
    /** Runs [what] and gives back each address that was read from or written to meanwhile. */
    fun <T> watch(what: () -> T): Pair<T, Set<String>> = Recording().use { r ->
        listOf("jdk.SocketRead", "jdk.SocketWrite").forEach { r.enable(it).withoutThreshold().withoutStackTrace() }
        r.start()
        val made = what()
        r.stop()
        val file = File.createTempFile("talk", ".jfr")
        try { r.dump(file.toPath()); made to RecordingFile.readAllEvents(file.toPath()).mapNotNull { it.getString("address")?.takeIf(String::isNotBlank) }.toSet() } finally { file.delete() }
    }

    /** Those of [addresses] that aren't this computer's own loopback. */
    fun elsewhere(addresses: Set<String>): List<String> = addresses.filterNot { it.any { c -> c == ':' || c == '.' } && it.all { c -> c in "0123456789abcdefABCDEF:.%" } && InetAddress.getByName(it).isLoopbackAddress }

    /** Names beside this computer's `localhost` that can be looked up; `only-this-computer.hosts` leaves none, not even its own name in the network. */
    fun namesKnown(): List<String> = listOf(File("/proc/sys/kernel/hostname").let { if (it.isFile) it.readText().trim() else "example.com" }, "example.org")
        .filter { it != "localhost" && runCatching { InetAddress.getByName(it) }.isSuccess }
}
