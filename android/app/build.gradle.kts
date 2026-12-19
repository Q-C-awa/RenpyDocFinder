plugins {
    /* AGP 9 自带 Kotlin 支持，不再显式应用 org.jetbrains.kotlin.android；
       KGP 2.5.0 由根项目放到 classpath，AGP 内建 Kotlin 会用它（Miuix 需要 Kotlin 2.5 元数据） */
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

/* ---------------------------------------------------------------
 * 品牌图标：直接用电脑版自己的 assets/ico/window-icon.png
 * （和电脑版顶栏 logo、窗口图标是同一张图）
 * 构建时复制到生成资源目录，避免在仓库里重复存一份二进制文件。
 * --------------------------------------------------------------- */
val brandIconSource = rootProject.file("../assets/ico/window-icon.png")
val brandResDir = layout.buildDirectory.dir("generated/brand-res")

val syncBrandIcon = tasks.register<Copy>("syncBrandIcon") {
    description = "把电脑版的 assets/ico/window-icon.png 复制为 Android 图标资源"
    from(brandIconSource)
    into(brandResDir.map { it.dir("mipmap-nodpi") })
    rename { "launcher_source.png" }
}

/* ---------------------------------------------------------------
 * 手机版直接跑电脑版的网页 UI：构建时把 index.html / assets / data
 * 复制进 APK 的 assets/web，Android 侧只做一层外壳。
 * --------------------------------------------------------------- */
val webAssetsDir = layout.buildDirectory.dir("generated/web-assets")

val syncWebAssets = tasks.register<Copy>("syncWebAssets") {
    description = "把电脑版网页 UI 与文档数据复制进 Android assets/web"
    from(rootProject.file("../index.html")) { into("web") }
    from(rootProject.file("../assets")) {
        into("web/assets")
        include("style.css", "app.js")
    }
    from(rootProject.file("../assets/ico")) { into("web/assets/ico") }
    from(rootProject.file("../assets/docimg")) { into("web/assets/docimg") }
    from(rootProject.file("../data")) {
        into("web/data")
        include("*.js")
    }
    /* 文档解析/构建核心：手机版应用内更新时在 WebView 里直接用它重建索引 */
    from(rootProject.file("../build/core.js")) { into("web") }
    into(webAssetsDir)
}

android {
    namespace = "com.qc.renpydocfinder"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.qc.renpydocfinder"
        minSdk = 30
        targetSdk = 37
        versionCode = 9
        versionName = "1.8"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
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
    buildFeatures {
        viewBinding = true
        compose = true
    }

    sourceSets.getByName("main") {
        /* AGP 9：srcDir 已废弃，改用 directories 集合 */
        res.directories.add(brandResDir.get().asFile.absolutePath)
        assets.directories.add(webAssetsDir.get().asFile.absolutePath)
    }
}

/* 资源合并前必须先拷好图标（preBuild 之外再兜一层，避免个别构建路径漏掉） */
tasks.named("preBuild") { dependsOn(syncBrandIcon, syncWebAssets) }
tasks.matching {
    it.name.startsWith("merge") && (it.name.endsWith("Resources") || it.name.endsWith("Assets"))
}.configureEach { dependsOn(syncBrandIcon, syncWebAssets) }

dependencies {

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    implementation(libs.androidx.recyclerview)
    implementation(libs.androidx.drawerlayout)
    implementation(libs.androidx.webkit)
    /* Compose + Miuix（MIUI / HyperOS 原生组件库）：用来做手机外壳的原生部分
       （启动加载、崩溃对话框、主题与系统栏配色），网页正文仍由 WebView 承载 */
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.runtime)
    implementation(libs.miuix.ui)
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
}