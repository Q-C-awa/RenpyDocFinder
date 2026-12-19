# RenpyDoc Finder 手机版（Android）

WebView 跑电脑版的网页 UI：`index.html` + `assets/style.css` + `assets/app.js` + `data/`，
**外壳用 Jetpack Compose + Miuix**（MIUI / HyperOS 原生组件库）实现，界面按组件逐个从网页搬到原生。

- `MainActivity.kt`：Compose + Miuix 界面层
  - `SmallTopAppBar`：顶栏（目录 / 标题 / 语言 / 主题 / 检查更新）
  - `TextField` + `SearchClearButton`：搜索框，输入直接驱动网页搜索（网页那边自带 60ms 防抖）
  - `InfiniteProgressIndicator` 加载页、`OverlayDialog` 崩溃对话框
  - 深浅色跟随网页主题（网页换主题 → `Android.shellTheme` → `MiuixTheme`）
- `WebShell.kt`：WebView 外壳（资源提供、手机适配注入、系统栏尺寸换算、JS Bridge、崩溃日志）

### 已经换成原生 Miuix 的组件（按顺序逐个来）

| 顺序 | 组件 | 原生实现 | 网页侧处理 |
| --- | --- | --- | --- |
| 1 | 顶栏（目录 / 标题 / 语言 / 主题 / 更新） | `SmallTopAppBar` + `IconButton` | `mobile.css` 第 6 节隐藏网页顶栏，只留章节芯片条（`#pageToc`）；侧边栏里的同名入口一并隐藏，避免两套控件 |
| 2 | 搜索框 | `TextField` + `SearchClearButton` | 原生输入经 `window.RPDShell.setQuery()` 写进网页的 `#searchInput` 并派发 `input` 事件 |
| 3 | 加载页 / 崩溃对话框（原本就是原生） | `InfiniteProgressIndicator` / `OverlayDialog` | — |

还没搬的：侧边栏目录、搜索结果列表、文档正文，仍然是网页 UI。

### 原生组件怎么驱动网页（`window.RPDShell`，见 `assets/mobile.js`）

| 方法 | 作用 |
| --- | --- |
| `setQuery(text)` | 原生搜索框输入 → 网页搜索结果 |
| `submitQuery()` | 原生键盘的回车/搜索键 → 打开选中结果 |
| `openMenu()` | 顶栏「目录」→ 打开网页侧边栏 |
| `toggleLang()` | 切中文 / EN |
| `toggleTheme()` | 切深浅色 |
| `checkUpdate()` | 检查文档更新 |
| `home()` | 回到首页 |

这些接口点的是电脑版 `app.js` 本来就绑好的那些按钮，所以逻辑、状态、离线数据全都不变。
「原文」按钮（`#topSource`）在原生模式下由 `mobile.js` 搬进文档页头，没打开文档时自动隐藏。

## 目录与数据流

```
APK assets/web/            电脑版网页与文档（构建时由 syncWebAssets 拷入）
        web/index.html     页面（Kotlin 侧注入 mobile.css / mobile-boot.js / mobile.js / mobile-update.js）
        web/assets/…       style.css、app.js、图标
        web/data/…         文档数据（meta.js + *.chunk.N.js + *.pages.N.js）
        web/core.js        文档解析与索引构建核心（build/core.js）

App 私有目录 files/docs/current/   ← 实际加载的文档（首次启动从 assets 释放）
                files/docs/staging/   ← 应用内更新时的临时目录，写完整体替换 current
                files/docs/extract-tmp/ ← 释放内置文档时的临时目录
```

关键点：**文档不再只存在于 APK 里**。

1. 启动时 `DocStore.ensureBundled()` 把 `assets/web/data` 下的文档与 `assets/web/assets/docimg` 下的图片
   释放到 `files/docs/current/`（已存在就跳过；换了新 APK 且用户没在应用内更新过时自动刷新一次）。
2. WebView 的 `/web/data/xxx.js`、`/web/assets/docimg/...` 请求由 `webHandler` 优先从私有目录返回，
   没有才回退到 APK 内置资源——所以更新文档不需要重新打包 APK。
3. 应用内更新（`mobile-update.js`）：下载最新中英文文档源 → 用 `core.js` 现场重建索引 →
   经 Bridge 写入 `staging/` → 整体替换 `current/` → 刷新页面即生效。

## 外壳提供的接口（`window.renpyDocUpdate`）

| 方法 | 说明 |
| --- | --- |
| `check()` | 更新检测（Gitee 最近提交 + renpy.org 版本号），由 `UpdateChecker` 完成 |
| `syncDocs(payload)` | 文档更新：`mobile-update.js` 覆盖为页面内实现（下载 → 重建 → 写私有目录） |
| `openExternal(url)` | 用系统浏览器打开外链 |
| `onProgress` | 进度回调走 `window.__rpdProgress(pct, 文字)`，供对话框进度条消费 |

Bridge（`Android.`）暴露给网页的还有：`docsInfo()`、`beginUpdate()`、`writeDocFile()`、`commitUpdate()`、
`abortUpdate()`、`resetDocs()`、`fetchText(token,url)`（原生发请求，绕开跨域）。

## 手机适配（全部在 assets 里，不动电脑版代码）

- `mobile-boot.js`：默认浅色主题、`window.renpyDocUpdate` 桥接
- `mobile.css`：系统栏内边距、顶栏 TOC、无毛玻璃、触摸反馈、代码复制按钮尺寸
- `mobile.js`：侧边栏收纳语言/主题/更新入口、全屏水波纹、TOC 固定到顶栏
- `mobile-update.js`：文档更新引擎（下载源文档、调用 core.js 重建、写入私有目录）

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
| Kotlin | 2.5.0 | AGP 9 内建 Kotlin 自带 2.2.10 读不了 Miuix（2.5 元数据）；根项目把 KGP 2.5.0 放进 classpath（`apply false`），AGP 内建 Kotlin 会用它，app 模块不再显式应用 `org.jetbrains.kotlin.android` |
| compileSdk / targetSdk | 37 | SDK 平台装成 `android-37.0`，AGP 8/9 按 `android-37` 找，本机加了目录联接 |
| Compose | 1.13.0 | 由 Miuix 传递引入（`org.jetbrains.compose.*`） |
| Miuix | 0.9.5-rc06 | `top.yukonga.miuix.kmp:miuix-ui` |
| Java | 17 | `compileOptions` 17，JDK 用 Android Studio 自带 jbr（21） |

`app/build.gradle.kts` 里的 `syncWebAssets` / `syncBrandIcon` 会在构建前把电脑版的网页、文档数据、
构建核心与图标复制进 APK。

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

**想回到 APK 自带文档**：页面里调用 `window.RPDDocs.reset()`（或 `window.renpyDocUpdate.resetDocs()`）。