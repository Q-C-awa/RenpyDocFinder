# RenpyDoc Finder 手机版（Android）

**纯原生界面**：Jetpack Compose + Miuix（MIUI / HyperOS 原生组件库），没有网页、没有 WebView 界面。

- `MainActivity.kt`：Miuix `Scaffold` + `TopAppBar` + `BasicComponent` 列表 + `OverlayDialog` 对话框
  （首页 / 搜索 / 文档页 / 设置与更新 / 侧边目录抽屉）
- `AppState.kt`：界面状态与数据操作（读索引、搜索、开页、更新进度）
- `SearchEngine.kt`：电脑版 `assets/app.js` 搜索算法的 Kotlin 移植（词条 + 正文分节，模糊匹配）
- `HtmlBlocks.kt`：把文档 HTML 切成块（标题 / 段落 / 代码 / 列表 / 表格 / 提示框 / 图片）并用原生组件渲染
- `DocData.kt` / `DocStore.kt`：数据读取（私有目录优先，回退 APK 内置）与私有目录读写
- `UpdateHost.kt` + `assets/update.html` + `assets/update-build.js`：应用内更新（见下）
- `AppIcons.kt`：自带的矢量图标（不引额外图标库）

## 数据与更新

文档数据和电脑版是**同一套** `data/*.js`（meta + 索引分块 + 正文分块）：

1. 首次启动 `DocStore.ensureBundled()` 把 APK 内置的文档与图片释放到 `files/docs/current/`；
2. `DocData` 读数据时先看私有目录、再看 APK 内置 —— 所以应用内更新过的文档优先；
3. 应用内更新：`UpdateHost` 起一个 1×1 全透明的隐藏 WebView，跑 `update.html` 里的
   `update-build.js`（下载 Gitee 中文 RST + renpy.org 英文 HTML → 用 `core.js` 解析重建
   → 通过 Bridge 写进私有目录 → 整体替换）——界面全原生，WebView 只当“解析引擎”，用户看不到；
4. 更新完成后原生层清缓存重新载入数据。

## 构建

Android Studio 打开 `renpy-doc-app/android` → Sync → Run，或：

```
gradlew.bat assembleDebug
gradlew.bat assembleRelease
```

工具链（为了用 Miuix 0.9.5-rc06 必须升到这里）：

| 组件 | 版本 | 说明 |
| --- | --- | --- |
| Gradle | 9.4.0 | wrapper 指向官方 9.4.0（国内慢的话可换腾讯云镜像） |
| AGP | 9.1.1 | androidx.compose 1.13 / core 1.20 硬性要求 AGP ≥ 9.1 |
| Kotlin | 2.5.0 | AGP 9 内建 Kotlin 自带 2.2.10 读不了 Miuix（2.5 元数据）；根项目把 KGP 2.5.0 放进 classpath（`apply false`），app 模块不再显式应用 `org.jetbrains.kotlin.android` |
| compileSdk / targetSdk | 37 | SDK 平台装成 `android-37.0`，AGP 8/9 按 `android-37` 找，本机加了目录联接 |
| Compose | 1.13.0 | 由 Miuix 传递引入（`org.jetbrains.compose.*`） |
| Miuix | 0.9.5-rc06 | `top.yukonga.miuix.kmp:miuix-ui` |
| Java | 17 | `compileOptions` 17，JDK 用 Android Studio 自带 jbr（21） |

`app/build.gradle.kts` 里的 `syncWebAssets` / `syncBrandIcon` 会在构建前把电脑版的文档数据（data 下的 js）、
文档图片、解析核心 `core.js` 与启动图标复制进 APK。

## 备注

- 启动图标用电脑版自己的 `assets/ico/window-icon.png`（`syncBrandIcon` 拷入）。
- 文档版本戳：私有目录里的 `.stamp` 记录释放时的 APK versionCode，`.source` 记录来源（bundle / update）；
  用户应用内更新过（update）后，换新 APK 也不会覆盖用户的文档。
- 崩溃会写 `filesDir/crash.log`，下次启动弹窗显示堆栈，便于定位闪退。

## 常见问题

**AAR metadata 校验失败**（"requires Android Gradle plugin 9.1.0 or higher"）
：Compose 1.13 / core 1.20 要求 AGP ≥ 9.1，本工程已升到 AGP 9.1.1 + Gradle 9.4.0 + Kotlin 2.5.0 + compileSdk 37。
不要再回退 AGP 8.x，否则 Miuix 依赖会直接报这个错。

**Platform 找不到（Failed to find target with hash string 'android-37'）**
：新版 SDK 把平台装成 `platforms/android-37.0`，而 AGP 按 `android-37` 查找。
在 SDK 的 platforms 目录建一个联接即可：
`mklink /J android-37 android-37.0`（或把 android-37.0 复制成 android-37）。

**Kotlin 元数据不兼容（binary version of its metadata is 2.5.0）**
：说明内建 Kotlin 用了 AGP 自带的 2.2.10。检查根 `build.gradle.kts` 里
`alias(libs.plugins.kotlin.android) apply false` 是否还在（KGP 2.5.0 必须在 classpath 上），
以及 app 模块是否**没有**显式应用 `org.jetbrains.kotlin.android`。

**首页空白**：私有目录与 APK 内置文档都缺失，通常是 `data/` 没生成就构建（`syncWebAssets` 拷不到数据）。

**想回到 APK 自带文档**：设置里点「恢复 APK 内置文档」（内部调 `DocStore.resetToBundled()`）。