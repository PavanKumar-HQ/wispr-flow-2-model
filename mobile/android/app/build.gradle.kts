plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ai.voxquest"
    compileSdk = 35

    defaultConfig {
        applicationId = "ai.voxquest"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }

    signingConfigs {
        create("release") {
            val ksFile = rootProject.file("keystore/voxquest-release.jks")
            if (ksFile.exists()) {
                storeFile = ksFile
                storePassword = System.getenv("VQ_KEYSTORE_PASS") ?: "voxquest2026"
                keyAlias = System.getenv("VQ_KEY_ALIAS") ?: "voxquest"
                keyPassword = System.getenv("VQ_KEY_PASS") ?: "voxquest2026"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            val relSigning = signingConfigs.findByName("release")
            if (relSigning?.storeFile != null) {
                signingConfig = relSigning
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
}
