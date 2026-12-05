# RenpyDoc Finder 手机版（Android）

整屏 WebView 直接跑电脑版的网页 UI：`index.html` + `assets/style.css` + `assets/app.js` + `data/`。
Android 侧只做外壳——提供资源、注入手机适配、处理系统栏与返回键、提供文档更新通道。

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

`app/build.gradle.kts` 里的 `syncWebAssets` / `syncBrandIcon` 会在构建前把电脑版的网页、文档数据、
构建核心与图标复制进 APK。

## 备注

- 启动图标用电脑版自己的 `assets/ico/window-icon.png`（`syncBrandIcon` 拷入）。
- 文档版本戳：私有目录里的 `.stamp` 记录释放时的 APK versionCode，`.source` 记录来源（bundle / update）；
  用户应用内更新过（update）后，换新 APK 也不会覆盖用户的文档。
- 崩溃会写 `filesDir/crash.log`，下次启动弹窗显示堆栈，便于定位闪退。

## 常见问题

**AAR metadata 校验失败**（androidx.core 1.19+ 要求 compileSdk 37 / AGP 9.1）
：本工程是 AGP 8.13.2 + compileSdk 36，`gradle/libs.versions.toml` 里 coreKtx 锁 1.13.1，
material 锁 1.11.0（1.13+ 引入 `<macro>` 资源，AGP 8.13.2 的 aapt2 不支持，会报
"Can not extract resource from ParsedResource"），并在 `app/build.gradle.kts` 用
`resolutionStrategy.force` 锁死。以后整体升到 AGP 9.1+ / compileSdk 37 再一起调高。

**首页空白**：私有目录与 APK 内置文档都缺失，通常是 `data/` 没生成就构建（`syncWebAssets` 拷不到数据）。

**想回到 APK 自带文档**：页面里调用 `window.RPDDocs.reset()`（或 `window.renpyDocUpdate.resetDocs()`）。
