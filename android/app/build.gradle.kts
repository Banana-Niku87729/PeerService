import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// 配布用の署名鍵(keystore.properties と release.jks)。なければ、開発用の鍵で署名する
val keystore = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "com.rec877.peerline"
    compileSdk { version = release(36) { minorApiLevel = 1 } }

    defaultConfig {
        applicationId = "com.rec877.peerline"
        minSdk = 29
        targetSdk = 36
        // 配るたびに versionCode を1つ上げる(上げないと、上書きで更新できない)
        versionCode = 3
        versionName = "1.2.0"
        buildConfigField("String", "BASE_URL", "\"https://rec877.com\"")
        // wrangler.toml の VAPID_PUBLIC_KEY と同じもの
        buildConfigField("String", "VAPID_KEY", "\"BJiZEEy-L6CgxcJ6OCTXh4sdrPnD-OoqI-9ICAKsaWfHRqYGAVTFxeXPnEfLRNQr160-lAE1es0QhMO0KmRvyoc\"")
    }

    signingConfigs {
        if (keystore.isNotEmpty()) create("release") {
            storeFile = rootProject.file(keystore.getProperty("file"))
            storePassword = keystore.getProperty("password")
            keyAlias = keystore.getProperty("alias")
            keyPassword = keystore.getProperty("password")
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
            // 手元のサーバーで試すとき: gradlew assembleDebug -PdevUrl=http://10.0.2.2:8787 -PdevVapid=公開鍵
            findProperty("devUrl")?.let { buildConfigField("String", "BASE_URL", "\"$it\"") }
            // 自動更新を試すとき、わざと番号の違うものを作る: -PdevVersion=3
            findProperty("devVersion")?.let { defaultConfig.versionCode = it.toString().toInt() }
            findProperty("devVapid")?.let { buildConfigField("String", "VAPID_KEY", "\"$it\"") }
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint { checkReleaseBuilds = false }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.03.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.core:core-ktx:1.18.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    implementation("androidx.exifinterface:exifinterface:1.4.1")
    implementation("com.squareup.okhttp3:okhttp:5.3.2")
    implementation("io.coil-kt.coil3:coil-compose:3.3.0")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.3.0")
    implementation("io.coil-kt.coil3:coil-gif:3.3.0")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-ui:1.8.0")
    implementation("androidx.media3:media3-datasource-okhttp:1.8.0")
    // 通知。FirebaseのプロジェクトなしでWeb Pushを受け取る(サーバーはブラウザへの通知と同じものを送る)
    implementation("org.unifiedpush.android:connector:3.3.6")
    implementation("org.unifiedpush.android:embedded-fcm-distributor:3.1.0")
}
