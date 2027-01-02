import org.jetbrains.compose.desktop.application.dsl.TargetFormat
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.compose)
}
kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
    // The tests live in src/desktopTest (as in the other modules), so the architecture test reads them as tests. The core's
    // made-up server and world are among their sources, as they are among the screens' tests.
    sourceSets.getByName("test").kotlin.setSrcDirs(listOf("src/desktopTest/kotlin", "../core/src/desktopTest/kotlin/nebrio/testing", "../together/src/bed/kotlin"))
    // The core's test steps reach the core's internal seams: only the core's own tests can use them (as in :screens).
    sourceSets.getByName("test").kotlin.exclude("Steps.kt")
}
sourceSets.getByName("test").resources.setSrcDirs(listOf("src/desktopTest/resources"))
java { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
dependencies {
    implementation(project(":screens"))
    implementation(compose.desktop.currentOs)
    implementation(libs.coroutines.swing)
    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
    // The day as a person meets it, drawn and pressed (DayTest), as the screens' tests draw.
    testImplementation(libs.compose.ui.test)
    // Only for the core's made-up server (core/src/desktopTest/.../testing), as the screens' tests have them.
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.okhttp.mockwebserver)
}

@Suppress("UNCHECKED_CAST") val bed = rootProject.extra["bed"] as (Test) -> Unit
/** The app's window with the real server (`together/`), part of `:together:whole`. */
val togetherTest = tasks.register<Test>("togetherTest") {
    description = "The desktop's real window with the real server."
    testClassesDirs = sourceSets["test"].output.classesDirs
    classpath = sourceSets["test"].runtimeClasspath
    filter.includeTestsMatching("nebrio.desktop.TogetherTest")
    bed(this)
    mustRunAfter(":together:clearWire", ":together:test")
}
tasks.withType<Test>().configureEach {
    // One build at a time and never loading the computer: one test JVM, headless (nothing is shown on a screen).
    maxParallelForks = 1
    maxHeapSize = "2g"
    systemProperty("java.awt.headless", "true")
    // The tests' own folders (each made and removed by its test) stay inside the build, never in the system's /tmp.
    val testTmp = layout.buildDirectory.dir("test-tmp").get().asFile
    doFirst { testTmp.mkdirs() }
    systemProperty("java.io.tmpdir", testTmp.absolutePath)
    // The system's own programs are never reached from a test: each test hands in a folder of stand-ins.
    environment("PATH", "/nonexistent-nebrio-test-path")
    // The one exception, for the real window's test alone: where a display's own programs are, if they are here (stage/stage.py).
    fun onPath(name: String) = System.getenv("PATH").orEmpty().split(File.pathSeparator).map { File(it, name) }.firstOrNull { it.canExecute() }?.path.orEmpty()
    systemProperty("nebrio.xwayland", onPath("Xwayland"))
    systemProperty("nebrio.python", onPath("python3"))
    doFirst { systemProperty("nebrio.jvmArgs", memoryArgs.joinToString(" ")) }
    // The one with the real server is `togetherTest`'s.
    if (name == "test") filter.excludeTestsMatching("nebrio.desktop.TogetherTest")
}

val release: String by rootProject.extra

/**
 * What the app may hold of the computer. Its own things are small (some 20 MB), but what is drawn lives outside Java's heap
 * and is given back only when Java collects, which an app at rest hardly does: so it collects every ten seconds while at
 * rest, hands freed memory back to the system, and never takes a quarter of the computer's memory for its heap.
 */
val memoryArgs = listOf("-Xmx768m", "-XX:G1PeriodicGCInterval=10000", "-XX:TrimNativeHeapInterval=10000")

compose.desktop {
    application {
        mainClass = "nebrio.desktop.MainKt"
        jvmArgs += listOf("-Dnebrio.version=$release") + memoryArgs
        nativeDistributions {
            // Only the app with its Java, as a folder (`createDistributable`), for the system and processor it is built on.
            // The packages are made of it by `packaging/`, which has their names, texts and scripts.
            targetFormats(TargetFormat.AppImage)
            // The launcher's name. On Linux that of the package; a Mac and Windows show it to the person.
            packageName = if (System.getProperty("os.name") == "Linux") "nebrio-desktop" else "Nebrio"
            packageVersion = release
            description = "Where your coding agents find you when they need a decision"
            // What the app reaches of the JDK: windows and the clipboard, logging, EC keys and TLS, names, the unsafe
            // bits Compose's renderer and coroutines use (`suggestRuntimeModules` adds java.instrument), the code pages
            // Windows' own programs answer in, and the bridge screen readers use on Windows. `packaging/test/image.test.ts` holds it.
            modules("java.desktop", "java.logging", "java.naming", "jdk.crypto.ec", "jdk.unsupported", "java.management", "jdk.net",
                "java.instrument", "jdk.charsets", "jdk.accessibility")
            linux { iconFile.set(rootProject.file("look/icon/nebrio-desktop.png")) }
            macOS {
                iconFile.set(rootProject.file("look/icon/nebrio-desktop.icns"))
                bundleID = "io.github.ljmerza.nebrio.desktop"
                appCategory = "public.app-category.developer-tools"
                // The oldest that the Java it brings runs on.
                minimumSystemVersion = "11.0"
                // Links that open the app: nebrio://… (the system hands them to the open-URI handler).
                infoPlist {
                    extraKeysRawXml = """
                        <key>CFBundleURLTypes</key>
                        <array><dict>
                            <key>CFBundleURLName</key><string>Nebrio pairing link</string>
                            <key>CFBundleURLSchemes</key><array><string>nebrio</string></array>
                        </dict></array>
                        <key>NSMicrophoneUsageDescription</key>
                        <string>What you say after you press Speak goes to the computer your session is on, and becomes words there.</string>
                        <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
                    """.trimIndent()
                }
            }
            windows { iconFile.set(rootProject.file("look/icon/nebrio-desktop.ico")) }
        }
    }
}

// What Gradle resolved for the app, for its notices: `:desktop:writeResolved`.
apply(from = rootProject.file("packaging/gradle/resolved.gradle.kts"))
