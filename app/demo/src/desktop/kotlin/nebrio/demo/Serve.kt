package nebrio.demo

/** Serves both made-up computers until it is stopped, and says how an app is paired with them. */
fun main() {
    val servers = DemoServer.both(System::currentTimeMillis)
    println("Two made-up computers are being served, to this computer only. Paste each link into the app where it asks for one; a link works once.\n")
    servers.forEach { s ->
        val port = s.fake.reportedAddresses.single().port
        println("${s.computer.name}\n  ${s.link}\n  for a phone on a cable, first: adb reverse tcp:$port tcp:$port\n")
    }
    println("Times are told from this moment on: start it anew when they have grown old. Ctrl+C ends it.")
    Thread.currentThread().join()
}
