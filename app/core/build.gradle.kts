import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kmp)
    alias(libs.plugins.android.kmp)
    alias(libs.plugins.compose.compiler)
}
kotlin {
    android {
        namespace = "nebrio.core"
        compileSdk = 37
        // The oldest Android the phone's app runs on: the reason stands in `phone/build.gradle.kts`.
        minSdk = 29
        compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
    }
    jvm("desktop") { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }
    sourceSets {
        // The model is the contract's own, built from where it lies: there is no copy of it here.
        commonMain { kotlin.srcDir("$rootDir/../contract/kotlin") }
        commonMain.dependencies {
            api(libs.compose.runtime)
            api(libs.coroutines.core)
            api(libs.okhttp)
            // On Android org.json is the system's own.
            compileOnly(libs.org.json)
        }
        androidMain.dependencies {
        }
        getByName("desktopMain").dependencies {
            api(libs.org.json)
        }
        getByName("desktopTest").dependencies {
            implementation(libs.junit)
            implementation(libs.coroutines.test)
            implementation(libs.okhttp.tls)
            implementation(libs.okhttp.mockwebserver)
        }
    }
}
dependencies {
    constraints {
        // OkHttp's start on Android asks for 1.0.0 through androidx.startup. The app ships a later one, and the core is checked with that.
        "androidMainImplementation"(libs.androidx.tracing)
    }
}
