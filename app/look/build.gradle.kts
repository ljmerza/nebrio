import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kmp)
    alias(libs.plugins.android.kmp)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.compose)
}
kotlin {
    android {
        namespace = "nebrio.look"
        compileSdk = 37
        // The oldest Android the phone's app runs on: the reason stands in `phone/build.gradle.kts`.
        minSdk = 29
        compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
    }
    jvm("desktop") { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }
    sourceSets {
        commonMain.dependencies {
            api(libs.compose.ui)
            api(libs.coroutines.core)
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
            implementation(compose.desktop.currentOs)
            implementation(libs.compose.ui.test)
        }
    }
}
