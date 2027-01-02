import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.tasks.KotlinCompile

// The demo (made-up computers) and every published picture. It draws the finished apps themselves: each of its two halves is compiled and run
// on the very classpath of that app's own tests, so it needs no list of libraries of its own and can't drift from theirs.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.compose.compiler)
}
evaluationDependsOn(":phone")
evaluationDependsOn(":desktop")

val theirs = mapOf(
    "phone" to Triple(project(":phone"), "compileDebugUnitTestKotlin", "testDebugUnitTest"),
    "desktop" to Triple(project(":desktop"), "compileTestKotlin", "test"),
)
kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }
java { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }

// The contract, beside the app. The samples in it are what the made-up server is built on.
val contract = rootDir.resolve("../contract")
val contractHere = tasks.register<Sync>("contractHere") {
    from(contract) { include("*.md", "ts/**", "kotlin/**", "fixtures/**", "check.ts", "check-kotlin.ts", "package.json") }
    into(layout.buildDirectory.dir("contract"))
}
// Robolectric finds the app's resources by paths from the app's own folder; the tests here stand elsewhere, so they are told in full.
val phonesResources = tasks.register("phonesResources") {
    val app = project(":phone")
    // What their tests stand on, never the tests themselves: those write pictures of their own into the app's gallery.
    dependsOn(app.tasks.named<Test>("testDebugUnitTest").get().classpath)
    val from = app.layout.buildDirectory.dir("intermediates/unit_test_config_directory")
    val to = layout.buildDirectory.dir("phones-resources")
    outputs.dir(to)
    outputs.upToDateWhen { false }
    val folder = app.projectDir
    doLast {
        val found = from.get().asFile.walk().first { it.name == "test_config.properties" && "ebugUnitTest" in it.path }
        to.get().file("com/android/tools/test_config.properties").asFile.apply { parentFile.mkdirs() }
            .writeText(found.readLines().joinToString("\n") { l -> val (k, v) = (l + "=").split("=", limit = 3); if (v.startsWith("build/")) "$k=${folder.resolve(v)}" else l })
    }
}

val taken = layout.buildDirectory.dir("taken")
/** What an earlier taking left goes first, so that no old picture passes for a new one. */
val fresh = tasks.register<Delete>("fresh") { delete(taken) }
val node = System.getenv("PATH").orEmpty().split(File.pathSeparator).map { File(it, "node") }.firstOrNull { it.canExecute() }

for ((half, app) in theirs) {
    val (project, compile, _) = app
    val compiled = project.tasks.named<KotlinCompile>(compile)
    sourceSets.create(half) {
        // Both halves have the same made-up computers.
        kotlin.srcDirs("src/made/kotlin", "src/$half/kotlin")
        compileClasspath = files(compiled.flatMap { it.destinationDirectory }, compiled.map { it.libraries })
    }
    tasks.named<KotlinCompile>("compile${half.replaceFirstChar(Char::uppercase)}Kotlin") { dependsOn(compiled) }
}
fun runs(half: String): FileCollection = theirs.getValue(half).let { (project, _, test) ->
    (if (half == "phone") files(layout.buildDirectory.dir("phones-resources")).builtBy(phonesResources) else files()) + sourceSets[half].output + project.tasks.named<Test>(test).get().classpath
}
/** As the app's own tests run: their settings, and no program of the system within reach; from a folder of the demo's, two below its `build`, since the tests' kit reads the samples at `../../contract/fixtures`. */
fun JavaForkOptions.asTheirs(half: String) {
    val own = theirs.getValue(half).let { (project, _, test) -> project.tasks.named<Test>(test).get() }
    workingDir = layout.buildDirectory.dir("at-work/here").get().asFile
    jvmArgs(own.jvmArgs.orEmpty())
    systemProperties(own.systemProperties)
    maxHeapSize = "3g"
    environment("PATH", "/nonexistent-nebrio-test-path")
    systemProperty("java.io.tmpdir", layout.buildDirectory.dir("test-tmp").get().asFile.absolutePath)
    // The same words and dates whoever runs it; and no name of the network is known but this computer's own.
    systemProperty("user.language", "en"); systemProperty("user.country", "US"); systemProperty("user.timezone", "UTC")
    systemProperty("java.awt.headless", "true")
    systemProperty("jdk.net.hosts.file", file("src/only-this-computer.hosts").absolutePath)
    systemProperty("nebrio.demo", projectDir.absolutePath)
    systemProperty("nebrio.demo.taken", taken.get().asFile.absolutePath)
    systemProperty("nebrio.node", node?.absolutePath ?: "node isn't on this computer's PATH")
}
fun Task.folders() = listOf("at-work/here", "test-tmp").map { layout.buildDirectory.dir(it).get().asFile }.let { l -> doFirst { l.forEach(File::mkdirs) } }

fun takes(name: String, half: String, what: Test.() -> Unit) = tasks.register<Test>(name) {
    group = "verification"
    testClassesDirs = sourceSets[half].output.classesDirs
    dependsOn(contractHere, fresh)
    classpath = runs(half)
    asTheirs(half)
    folders()
    maxParallelForks = 1
    // Pictures are taken each time they are asked for: what day it is belongs to what goes in.
    outputs.upToDateWhen { false }
    testLogging { events("failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
    what()
}
val phoneTest = takes("phoneTest", "phone") {
    exclude("**/EveryStateTest*")
    // Java's own watching of who is talked to ([OnlyHere]) is Java's, not Android's.
    systemProperty("org.robolectric.packagesToNotAcquire", "jdk.jfr.")
}
val desktopTest = takes("desktopTest", "desktop") { exclude("**/TakenFilesTest*", "**/EveryState*"); mustRunAfter(phoneTest) }
/** Looks over what both left. */
val filesTest = takes("filesTest", "desktop") { include("**/TakenFilesTest*"); dependsOn(phoneTest, desktopTest) }

/** The one command: every picture taken anew, all tests, and only then into `demo/pictures`. */
tasks.register<Sync>("pictures") {
    group = "publishing"
    dependsOn(filesTest)
    from(taken) { include("*.png") }
    into("pictures")
}

/** A picture of every state there is, into the gallery for somebody to look through, with a list of what each shows; not among the published ones. */
fun states(name: String, half: String) = tasks.register<Test>(name) {
    group = "publishing"
    testClassesDirs = sourceSets[half].output.classesDirs
    dependsOn(contractHere)
    classpath = runs(half)
    asTheirs(half)
    folders()
    maxParallelForks = 1
    outputs.upToDateWhen { false }
    include("**/EveryState*")
    systemProperty("nebrio.demo.states", rootDir.resolve("gallery/owner").absolutePath)
    testLogging { events("failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
val wideStates = states("wideStates", "desktop")
states("states", "phone").configure { mustRunAfter(wideStates) }

/** The made-up computers, for a real app to be paired with; until it is stopped. */
tasks.register<JavaExec>("serve") {
    group = "application"
    dependsOn(contractHere)
    classpath = runs("desktop")
    mainClass.set("nebrio.demo.ServeKt")
    asTheirs("desktop")
    folders()
}

gradle.taskGraph.whenReady {
    val mine = allTasks.any { it.path.startsWith(":demo:") }
    check(!mine || (!hasTask(":phone:testDebugUnitTest") && !hasTask(":desktop:test"))) { "the demo never runs the apps' own tests" }
}
