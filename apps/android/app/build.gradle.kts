plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("org.jetbrains.kotlin.plugin.compose")
  id("com.google.devtools.ksp")
}

val releaseStoreFile = providers.environmentVariable("IMS_KEYSTORE_PATH").orNull
val releaseStorePassword = providers.environmentVariable("IMS_KEYSTORE_PASSWORD").orNull
val releaseKeyAlias = providers.environmentVariable("IMS_KEY_ALIAS").orNull
val releaseKeyPassword = providers.environmentVariable("IMS_KEY_PASSWORD").orNull
val hasReleaseSigning = listOf(releaseStoreFile, releaseStorePassword, releaseKeyAlias, releaseKeyPassword)
  .all { !it.isNullOrBlank() }
val releaseApiBaseUrl = providers.environmentVariable("IMS_API_BASE_URL").orNull
fun quotedBuildConfig(value: String): String = "\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""

android {
  namespace = "com.ims.android"
  compileSdk = 36

  defaultConfig {
    applicationId = "com.ims.android"
    minSdk = 26
    targetSdk = 36
    versionCode = 1
    versionName = "0.1.0"
    buildConfigField("String", "API_BASE_URL", quotedBuildConfig("http://10.0.2.2:8787"))
  }

  signingConfigs {
    if (hasReleaseSigning) {
      create("release") {
        storeFile = file(requireNotNull(releaseStoreFile))
        storePassword = releaseStorePassword
        keyAlias = releaseKeyAlias
        keyPassword = releaseKeyPassword
      }
    }
  }

  buildTypes {
    getByName("debug") {
      buildConfigField("String", "API_BASE_URL", quotedBuildConfig("http://10.0.2.2:8787"))
    }
    getByName("release") {
      buildConfigField("String", "API_BASE_URL", quotedBuildConfig(releaseApiBaseUrl.orEmpty()))
      if (hasReleaseSigning) {
        signingConfig = signingConfigs.getByName("release")
      }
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
}

kotlin {
  compilerOptions {
    jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
  }
}

dependencies {
  implementation(platform("androidx.compose:compose-bom:2025.12.01"))
  implementation("androidx.activity:activity-compose:1.12.2")
  implementation("androidx.compose.material3:material3")
  implementation("androidx.compose.ui:ui")
  implementation("androidx.compose.ui:ui-tooling-preview")
  implementation("androidx.work:work-runtime-ktx:2.11.0")
  implementation("androidx.room:room-runtime:2.8.4")
  implementation("androidx.room:room-ktx:2.8.4")
  ksp("androidx.room:room-compiler:2.8.4")
  implementation("com.squareup.okhttp3:okhttp:5.3.2")
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
  implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
}

val validateReleaseApiConfiguration = tasks.register("validateReleaseApiConfiguration") {
  doLast {
    if (releaseApiBaseUrl.isNullOrBlank() || !releaseApiBaseUrl.startsWith("https://")) {
      throw GradleException("A production HTTPS API URL is required. Set IMS_API_BASE_URL before building a release APK.")
    }
  }
}

tasks.configureEach {
  if (name == "preReleaseBuild") dependsOn(validateReleaseApiConfiguration)
}
