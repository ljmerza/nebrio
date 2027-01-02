import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kmp)
    alias(libs.plugins.android.kmp)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.compose)
}
kotlin {
    android {
        namespace = "nebrio.screens"
        compileSdk = 37
        // The oldest Android the phone's app runs on: the reason stands in `phone/build.gradle.kts`.
        minSdk = 29
        compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
    }
    jvm("desktop") { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }
    sourceSets {
        getByName("desktopTest").kotlin.srcDir("../core/src/desktopTest/kotlin/nebrio/testing")
        // That folder's top-level file reaches the core's internal seams (Ticker.stepped, VirtualClock.woke), which only the core's own tests can.
        getByName("desktopTest").kotlin.exclude("Steps.kt")
        commonMain.dependencies {
            api(project(":core"))
            api(project(":look"))
            api(libs.compose.ui)
            compileOnly(libs.compose.foundation)
            compileOnly(libs.compose.animation)
        }
        androidMain.dependencies {
            implementation(project.dependencies.platform(libs.androidx.compose.bom))
            api(libs.androidx.foundation)
            api(libs.androidx.animation)
        }
        getByName("desktopMain").dependencies {
            api(libs.compose.foundation)
            api(libs.compose.animation)
        }
        getByName("desktopTest").dependencies {
            implementation(kotlin("test"))
            implementation(libs.junit)
            implementation(libs.coroutines.test)
            implementation(libs.okhttp.tls)
            implementation(libs.okhttp.mockwebserver)
            implementation(compose.desktop.currentOs)
            implementation(libs.compose.ui.test)
        }
    }
}
