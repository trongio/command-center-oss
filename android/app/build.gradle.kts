plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.commandcenter"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.commandcenter"
        minSdk = 26
        targetSdk = 36
        versionCode = 3
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Sideloaded build: signed with the debug key so `adb install -r` and the app's own updater can
            // install it over the last one. Android only accepts an update signed with the same key, so
            // keep building on the machine whose debug key signed the copy on the phone.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlin {
        compilerOptions {
            jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
        }
    }
}

dependencies {
    // FileProvider only: hands the camera a file to write and the installer the downloaded update.
    implementation("androidx.core:core:1.13.1")
}
