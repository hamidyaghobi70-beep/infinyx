plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ir.infinyx.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "ir.infinyx.app.beta"
        minSdk = 23
        targetSdk = 35
        versionCode = 3
        versionName = "0.2.1-beta"
    }
}
