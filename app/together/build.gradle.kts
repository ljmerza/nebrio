import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.compose)
}
kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
    // `src/bed` is the bed itself: the phone's test (`:phone`, TogetherTest) has it among its sources too.
    sourceSets.getByName("test").kotlin.setSrcDirs(listOf("src/bed/kotlin", "src/test/kotlin"))
}
java { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
dependencies {
    testImplementation(project(":core"))
    testImplementation(libs.junit)
}

@Suppress("UNCHECKED_CAST") val bed = rootProject.extra["bed"] as (Test) -> Unit
tasks.test {
    bed(this)
    maxParallelForks = 1
    maxHeapSize = "2g"
    systemProperty("java.awt.headless", "true")
    val testTmp = layout.buildDirectory.dir("test-tmp").get().asFile
    doFirst { testTmp.mkdirs() }
    systemProperty("java.io.tmpdir", testTmp.absolutePath)
}

/**
 * A whole run is more than this module's tests: what earlier runs wrote down of the wire is cleared first, then come this module's tests, the desktop's window and the
 * phone's service on the same bed, one after the other, and last the count of what passed against the contract. `check` has it too. (These follow from one another as
 * plain dependencies: hung on `test` as its finalizers, Gradle 9 came to a standstill when `:desktop:test` ran in the same call.)
 */
val clear = tasks.register<Delete>("clearWire") { delete(layout.buildDirectory.dir("wire")) }
tasks.test { mustRunAfter(clear) }
val count = tasks.register<Exec>("count") {
    dependsOn(clear, tasks.test, ":desktop:togetherTest", ":phone:togetherTest")
    val node = System.getenv("PATH").orEmpty().split(File.pathSeparator).filter { "claude" !in it }.map { File(it, "node") }.firstOrNull { it.canExecute() }?.path ?: "node"
    commandLine(node, file("server/count.ts").path, layout.buildDirectory.dir("wire").get().asFile.path)
}
val whole = tasks.register("whole") {
    group = "verification"
    description = "Every test on the real server, and the count of what went over the wire."
    dependsOn(count)
}
tasks.check { dependsOn(whole) }
