// Single-module Android app. The WebView UI is built by web-build.mjs (shared TypeScript engine);
// native pieces (widgets, nudges, storage host) are Kotlin/Java in this project.
plugins {
    id("com.android.application") version "9.5.3"
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0"
}

// The manifest stays the single source of truth for the version: web-build.mjs and build.ps1 read it too.
val manifestText = file("AndroidManifest.xml").readText()
val appVersionName = Regex("""android:versionName="(\d+\.\d+\.\d+)"""").find(manifestText)?.groupValues?.get(1)
    ?: error("AndroidManifest.xml must declare a numeric versionName")
val appVersionCode = Regex("""android:versionCode="(\d+)"""").find(manifestText)?.groupValues?.get(1)?.toInt()
    ?: error("AndroidManifest.xml must declare versionCode")

android {
    namespace = "org.examinedhuman.app"
    compileSdk = 36
    defaultConfig {
        applicationId = "org.examinedhuman.app"
        minSdk = 26
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersionName
    }
    sourceSets["main"].apply {
        manifest.srcFile("AndroidManifest.xml")
        java.directories.add("java")
        kotlin.directories.add("kotlin")
        res.directories.addAll(listOf("res", "build/generated-res"))
        assets.directories.add("build/assets")
    }
    signingConfigs {
        // build.ps1 supplies the sideload identity through the environment; nothing secret lives here.
        val store = System.getenv("EH_KEYSTORE")
        if (store != null) create("preview") {
            storeFile = file(store)
            storeType = "PKCS12"
            storePassword = System.getenv("EH_KEY_PASS")
            keyAlias = "preview"
            keyPassword = System.getenv("EH_KEY_PASS")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("preview")
        }
        debug {
            // A separate package so a QA build never replaces a real install or touches its data.
            applicationIdSuffix = ".qa"
            versionNameSuffix = "-qa"
        }
    }
    buildFeatures {
        compose = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    packaging {
        resources.excludes += setOf("META-INF/*.version", "META-INF/*.kotlin_module", "kotlin/**", "DebugProbesKt.bin")
    }
    lint {
        checkReleaseBuilds = false
    }
}

dependencies {
    implementation("androidx.glance:glance-appwidget:1.2.0")
    implementation("androidx.glance:glance-material3:1.2.0")
}

val webAssets = tasks.register<Exec>("webAssets") {
    description = "Bundles the shared TypeScript UI and engine into build/assets."
    workingDir = projectDir
    commandLine("node", "web-build.mjs")
    inputs.dir("web")
    inputs.dir("../src")
    inputs.file("AndroidManifest.xml")
    outputs.dir("build/assets")
    outputs.dir("build/generated-res")
}
tasks.named("preBuild") { dependsOn(webAssets) }
