import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
}

// The release's key is only ever handed in from outside: none lives here and none is asked for. Given all four (as Gradle
// properties, or as NEBRIO_SIGNING_… in the environment) the release is signed with them; otherwise it is built unsigned.
fun outside(name: String): String? = (findProperty(name) as String?) ?: System.getenv(name.replace(Regex("([a-z])([A-Z])"), "$1_$2").uppercase().replace('.', '_'))
val signingGiven = listOf("nebrio.signing.storeFile", "nebrio.signing.storePassword", "nebrio.signing.keyAlias", "nebrio.signing.keyPassword").all { outside(it) != null }

val release: String by rootProject.extra
// Android takes a file over the installed one only if this number is higher: 1.0.0 is 1000000, with room for 999 of each below.
val releaseCode: Int = release.split('.').map(String::toInt).let { (major, minor, patch) ->
    require(minor < 1_000 && patch < 1_000) { "$release doesn't fit Android's version code" }
    major * 1_000_000 + minor * 1_000 + patch
}

android {
    namespace = "nebrio.phone"
    // The newest there is (Android 17), so that lint and the compiler know every call and say which is too new for whom. What is compiled
    // against changes nothing on a phone.
    compileSdk = 37
    defaultConfig {
        applicationId = "io.github.ljmerza.nebrio"
        // Android 10: the first that hands an app the certificate a server showed whole (`SslCertificate.getX509Certificate`, API 29; `Pages.kt`).
        // Its fingerprint is all by which the app knows a server, so before that no page could be shown from one.
        minSdk = 29
        // Android 16: the newest the tests run the app as (Robolectric 4.17 has no 37). A target is a promise that the app was tried with
        // that Android's stricter rules (services, notifications, windows without a fixed side), so it goes up when they can be.
        targetSdk = 36
        versionCode = releaseCode
        versionName = release
    }
    buildFeatures { compose = true }
    signingConfigs {
        if (signingGiven) create("outside") {
            storeFile = file(outside("nebrio.signing.storeFile")!!)
            storePassword = outside("nebrio.signing.storePassword")
            keyAlias = outside("nebrio.signing.keyAlias")
            keyPassword = outside("nebrio.signing.keyPassword")
        }
    }
    buildTypes {
        // The build to try: an app of its own (id and name), so it stands beside the one in use, and neither can take the
        // other's place or read its things.
        getByName("debug") { applicationIdSuffix = ".trial" }
        getByName("release") {
            // Smaller (code and resources shrunk), never renamed: what the core finds by name (class names in the
            // crash record and the connection log, enum names on disk) stays as written. See proguard-rules.pro.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (signingGiven) signingConfigs.getByName("outside") else null
        }
    }
    sourceSets {
        // The look's own font files, shipped once: read from the assets as `atlas/fonts/<file>`.
        getByName("main").assets.directories += "../look/src/desktopMain/resources"
        // Tests live in src/phoneTest (so the architecture test reads them as tests, as the desktop's do), with the core's
        // made-up server and world among their sources.
        getByName("test").kotlin.directories += listOf("src/phoneTest/kotlin", "../core/src/desktopTest/kotlin/nebrio/testing", "../together/src/bed/kotlin")
        getByName("test").resources.directories += "src/phoneTest/resources"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint {
        // What an older Android lacks (10 to 14) can't be run here; lint's check for calls too new must pass.
        checkOnly += setOf("NewApi", "InlinedApi", "UnusedAttribute", "ExportedReceiver", "ExportedService", "ExportedContentProvider", "UnprotectedSMSBroadcastReceiver")
        // The shared code runs on the phone too: a call too new in it fails the same way there.
        checkDependencies = true
        abortOnError = true
        warningsAsErrors = false
        error += setOf("NewApi", "ExportedReceiver", "ExportedService", "ExportedContentProvider")
        checkTestSources = false
    }
    testOptions {
        unitTests.isIncludeAndroidResources = true
        // Robolectric reaches into these on a newer Java.
        unitTests.all {
            it.jvmArgs("--add-opens=java.base/java.lang=ALL-UNNAMED", "--add-opens=java.base/java.io=ALL-UNNAMED", "--add-opens=java.base/java.util=ALL-UNNAMED", "--add-opens=java.base/jdk.internal.access=ALL-UNNAMED")
            it.maxHeapSize = "3g"
            it.systemProperty("user.home", System.getenv("HOME"))
            // One test JVM, never loading the computer; the tests' own folders stay inside the build, never in /tmp.
            it.maxParallelForks = 1
            val testTmp = layout.buildDirectory.dir("test-tmp").get().asFile
            it.doFirst { testTmp.mkdirs() }
            it.systemProperty("java.io.tmpdir", testTmp.absolutePath)
            // Nothing a test runs may reach a program of the system's.
            it.environment("PATH", "/nonexistent-nebrio-test-path")
        }
    }
}

/** The icon as Android draws it, made from the look's one drawing: the launcher's three layers as they are, and the status bar's small one from the one-colour form. */
abstract class IconFromLook : DefaultTask() {
    @get:InputDirectory @get:PathSensitive(PathSensitivity.NONE) abstract val drawing: DirectoryProperty
    @get:OutputDirectory abstract val out: DirectoryProperty

    @TaskAction fun make() {
        val to = out.get().asFile.resolve("drawable").apply { deleteRecursively(); mkdirs() }
        val from = drawing.get().asFile
        for (layer in listOf("ground", "spiral", "one_colour")) from.resolve("nebrio_icon_$layer.xml").copyTo(to.resolve("nebrio_icon_$layer.xml"))
        // The launcher leaves a margin round its icon, the status bar gives 24dp and wants them used: only the drawing's
        // safe zone (33 of 108 from the middle) is taken.
        val small = from.resolve("nebrio_icon_one_colour.xml").readText()
            .replace("android:width=\"108dp\"", "android:width=\"24dp\"").replace("android:height=\"108dp\"", "android:height=\"24dp\"")
            .replace("android:viewportWidth=\"108\"", "android:viewportWidth=\"66\"").replace(Regex("android:viewportHeight=\"108\">"), "android:viewportHeight=\"66\"><group android:translateX=\"-21\" android:translateY=\"-21\">")
            .replace("</vector>", "</group></vector>")
        check("<group" in small && "24dp" in small) { "the look's one-colour icon isn't drawn as expected" }
        to.resolve("ic_notify.xml").writeText(small)
    }
}
val iconFromLook = tasks.register<IconFromLook>("iconFromLook") { drawing.set(rootProject.layout.projectDirectory.dir("look/src/desktopMain/resources/atlas/icon")) }

/**
 * The notices of what is in the app (DESIGN §11.1), made outside this build from what it built, and handed in for the release's
 * last one with -Pnebrio.notices=<folder>: `NOTICES`, `notices.json` and `licences/`. Without them the page of licences says that it has none.
 */
abstract class NoticesIn : DefaultTask() {
    @get:InputDirectory @get:Optional @get:PathSensitive(PathSensitivity.RELATIVE) abstract val made: DirectoryProperty
    @get:OutputDirectory abstract val out: DirectoryProperty

    @TaskAction fun take() {
        val to = out.get().asFile.apply { deleteRecursively(); mkdirs() }
        val from = made.orNull?.asFile ?: return
        for (needed in listOf("NOTICES", "notices.json", "licences")) check(from.resolve(needed).exists()) { "$from has no $needed" }
        from.copyRecursively(to.resolve("notices"))
    }
}
val noticesIn = tasks.register<NoticesIn>("noticesIn") { outside("nebrio.notices")?.let { made.set(rootProject.file(it)) } }
androidComponents {
    onVariants {
        it.sources.res?.addGeneratedSourceDirectory(iconFromLook, IconFromLook::out)
        it.sources.assets?.addGeneratedSourceDirectory(noticesIn, NoticesIn::out)
    }
}

kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }
// The core's forced steps reach the core's internal seams: only the core's own tests can use them (as in :screens).
tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach { if (name.endsWith("UnitTestKotlin")) exclude("**/Steps.kt") }
dependencies {
    implementation(project(":screens"))
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.core)
    implementation(libs.androidx.activity)
    implementation(libs.androidx.lifecycle)
    implementation(libs.camera.camera2)
    implementation(libs.camera.lifecycle)
    implementation(libs.camera.view)
    implementation(libs.zxing)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.coroutines.test)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.ui.test)
    // Only for the core's made-up server (core/src/desktopTest/.../testing), as the screens' and desktop's tests have them.
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.okhttp.mockwebserver)
    debugImplementation(libs.androidx.ui.test.manifest)
}

@Suppress("UNCHECKED_CAST") val bed = rootProject.extra["bed"] as (Test) -> Unit
/** The phone's app and its service with the real server (`together/`), part of `:together:whole`: the unit tests' own task once more, with that test alone. */
val togetherTest = tasks.register<Test>("togetherTest") {
    description = "The phone's app, its service and its notifications with the real server."
    val unit = tasks.named<Test>("testDebugUnitTest").get()
    dependsOn(unit.taskDependencies)
    testClassesDirs = unit.testClassesDirs
    classpath = unit.classpath
    javaLauncher.set(unit.javaLauncher)
    jvmArgs(unit.jvmArgs.orEmpty())
    systemProperties(unit.systemProperties)
    maxHeapSize = unit.maxHeapSize
    filter.includeTestsMatching("nebrio.phone.TogetherTest")
    doFirst { layout.buildDirectory.dir("test-tmp").get().asFile.mkdirs() }
    bed(this)
    mustRunAfter(":together:clearWire", ":together:test", ":desktop:togetherTest")
}
tasks.withType<Test>().configureEach { if (name != "togetherTest") filter.excludeTestsMatching("nebrio.phone.TogetherTest") }

// What Gradle resolved for the release, for the phone's notices: `:phone:resolvedParts`.
apply(from = rootProject.file("packaging/gradle/resolved.gradle.kts"))
