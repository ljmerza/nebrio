plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.kmp) apply false
    alias(libs.plugins.kmp) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.compose.compiler) apply false
    alias(libs.plugins.compose) apply false
}

/** The one number of a release (DESIGN.md §11.2): `version.json` at the top of the tree, `version` and nothing else. Both apps take it from here. */
extra["release"] = rootDir.parentFile.resolve("version.json").let { f ->
    Regex("\"version\"\\s*:\\s*\"(\\d+\\.\\d+\\.\\d+)\"").find(f.readText())?.groupValues?.get(1) ?: error("$f names no version like 1.0.0")
}
val release: String by extra
subprojects {
    tasks.withType<Test>().configureEach { systemProperty("nebrio.version", release); inputs.property("everySize", System.getenv("NEBRIO_EVERY_SIZE").orEmpty()) }
    tasks.withType<JavaExec>().configureEach { systemProperty("nebrio.version", release) }
}

/**
 * What every test on the bed with the real server is given (`together/`: its own tests, and one each of the desktop's window and the phone's service):
 * Node itself by its whole path (a test's own PATH leads nowhere), and where what passed on the wire is written down for the count.
 */
extra["bed"] = { t: Test ->
    val node = System.getenv("PATH").orEmpty().split(File.pathSeparator).filter { "claude" !in it }.map { File(it, "node") }.firstOrNull { it.canExecute() }?.path.orEmpty()
    t.systemProperty("nebrio.wire", rootDir.resolve("together/build/wire").absolutePath)
    t.systemProperty("nebrio.node", node)
    t.systemProperty("nebrio.together", rootDir.resolve("together").absolutePath)
    t.environment("PATH", "/nonexistent-nebrio-test-path")
    // The server is no part of what Gradle knows: every run is a real one.
    t.outputs.upToDateWhen { false }
    t.testLogging { events("failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
