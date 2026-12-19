package com.qc.renpydocfinder

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 手机版外壳（不含界面）：整屏 WebView 加载电脑版的网页 UI，并负责：
 *  1. 把电脑版网页资源与文档数据提供给 WebView —— 文档数据优先读 App 私有目录（可被应用内更新覆盖）；
 *  2. 给 index.html 内联注入手机适配（mobile-boot.js / mobile.css / mobile.js / mobile-update.js）；
 *  3. 提供 window.renpyDocUpdate 与 Android.* 桥接（更新检测、外链、原文下载、文档读写）；
 *  4. 系统栏尺寸换算成 CSS 变量推给网页（--shell-top/bottom/left/right）；
 *  5. 崩溃日志记录。
 *
 * 界面部分（顶栏、搜索框、加载中、崩溃对话框、主题）在 MainActivity 里用 Compose + Miuix 画；
 * 原生模式下网页自己的顶栏由 mobile.css 隐藏，只保留章节芯片条。
 */
class WebShell(
    private val ctx: Context,
    private val onPageStarted: () -> Unit,
    private val onPageFinished: () -> Unit,
    private val onThemeDark: (Boolean) -> Unit,
    private val onCrashLog: (String) -> Unit,
    /** 顶栏是否由原生 Miuix 组件绘制（true：网页顶栏只留章节芯片条） */
    val nativeTopBar: Boolean = true,
) {
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var webView: WebView? = null

    private val assetsHandler by lazy { WebViewAssetLoader.AssetsPathHandler(ctx) }
    private val docStore by lazy { DocStore(ctx) }

    /** 最近一次的系统栏尺寸（物理像素）：left, top, right, bottom */
    private var shellInsets: IntArray? = null

    /* ---------------- 资源提供 ---------------- */

    private val webHandler = object : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? {
            if (path.isEmpty() || path == "index.html") {
                val html = readAsset("web/index.html") ?: return null
                /* 直接把引导脚本、样式、适配脚本内联进 HTML：
                   不依赖任何外部资源是否加载成功，确保手机适配一定生效 */
                val boot = readAsset("mobile-boot.js") ?: ""
                val css = readAsset("mobile.css") ?: ""
                val mobile = readAsset("mobile.js") ?: ""
                val docUpdate = readAsset("mobile-update.js") ?: ""
                val injected = html
                    .replaceFirst(
                        "<head>",
                        "<head>\n" + (if (nativeTopBar) NATIVE_TOP_BAR_TAG else "") +
                            "<script>" + boot + "</script>\n<style>" + css + "</style>"
                    )
                    .replaceFirst(
                        "</body>",
                        "<script>" + mobile + "</script>\n<script>" + docUpdate + "</script>\n</body>"
                    )
                return WebResourceResponse(
                    "text/html", "utf-8",
                    ByteArrayInputStream(injected.toByteArray(Charsets.UTF_8))
                )
            }
            /* 文档数据一律优先读私有目录（可被应用内更新覆盖），没有再回退到 APK 内置资源 */
            if (path.startsWith("data/")) {
                val bytes = docStore.read(path.removePrefix("data/"))
                if (bytes != null) {
                    return WebResourceResponse("application/javascript", "utf-8", ByteArrayInputStream(bytes))
                }
            }
            /* 文档图片同样从私有目录提供 */
            if (path.startsWith("assets/docimg/")) {
                val rel = path.removePrefix("assets/docimg/")
                val bytes = docStore.readImage(rel)
                if (bytes != null) {
                    return WebResourceResponse(mimeOf(rel), null, ByteArrayInputStream(bytes))
                }
            }
            /* 其余资源都在 assets/web/ 下 */
            return assetsHandler.handle("web/" + path)
        }
    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", assetsHandler)
            .addPathHandler("/web/", webHandler)
            .build()
    }

    /* ---------------- WebView ---------------- */

    @SuppressLint("SetJavaScriptEnabled")
    fun buildWebView(context: Context): WebView {
        val view = WebView(context)
        view.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        val s = view.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.useWideViewPort = true
        s.loadWithOverviewMode = false
        s.builtInZoomControls = true
        s.displayZoomControls = false

        view.addJavascriptInterface(Bridge(), "Android")
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (url.startsWith("https://appassets.androidplatform.net/")) return false
                if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("mailto:")) {
                    openExternal(url)
                    return true
                }
                return false
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                onPageStarted()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                shellInsets?.let { pushInsetsToPage(it[0], it[1], it[2], it[3]) }
                onPageFinished()
            }
        }
        webView = view
        return view
    }

    /** 启动：先把 APK 内置文档释放到私有目录，再从私有目录加载页面 */
    fun start() {
        val stamp = appVersionStamp()
        io.execute {
            var ok = false
            try {
                ok = docStore.ensureBundled(bundleStamp = stamp)
            } catch (e: Exception) {
                ok = false
            }
            if (!ok) android.util.Log.w("RenpyDoc", "文档释放失败，使用 APK 内置资源")
            main.post { webView?.loadUrl(HOME_URL) }
        }
    }

    fun destroy() {
        io.shutdown()
        webView?.destroy()
        webView = null
    }

    /* ---------------- 系统栏尺寸 → CSS 变量 ---------------- */

    fun pushInsets(left: Int, top: Int, right: Int, bottom: Int) {
        shellInsets = intArrayOf(left, top, right, bottom)
        pushInsetsToPage(left, top, right, bottom)
    }

    private fun pushInsetsToPage(left: Int, top: Int, right: Int, bottom: Int) {
        evaluate(
            "document.documentElement.style.setProperty('--shell-top','" + cssPx(top) + "');" +
                "document.documentElement.style.setProperty('--shell-bottom','" + cssPx(bottom) + "');" +
                "document.documentElement.style.setProperty('--shell-left','" + cssPx(left) + "');" +
                "document.documentElement.style.setProperty('--shell-right','" + cssPx(right) + "');"
        )
    }

    /** 物理像素 → CSS px（网页里的 px 是独立像素，要按屏幕密度换算） */
    private fun cssPx(physical: Int): String {
        val density = ctx.resources.displayMetrics.density
        val value = if (density > 0f) physical / density else physical.toFloat()
        return String.format(java.util.Locale.US, "%.2fpx", value)
    }

    private fun evaluate(js: String) {
        try {
            webView?.evaluateJavascript(js, null)
        } catch (e: Exception) { /* 页面未就绪时忽略 */ }
    }

    /** 网页主题变化 → WebView 底色跟着变（首帧/加载时不闪白） */
    fun applyWebBackground(dark: Boolean) {
        val color = if (dark) 0xFF000000.toInt() else 0xFFF7F7F7.toInt()
        main.post { webView?.setBackgroundColor(color) }
    }

    /* ---------------- 返回键 ---------------- */

    fun handleBack(onResult: (Boolean) -> Unit) {
        val view = webView
        if (view == null) {
            onResult(false)
            return
        }
        view.evaluateJavascript(BACK_JS) { result -> onResult(result == "\"true\"") }
    }

    /* ---------------- JS 桥 ---------------- */

    inner class Bridge {
        @JavascriptInterface
        fun openExternal(url: String?) {
            val value = url ?: return
            main.post { this@WebShell.openExternal(value) }
        }

        @JavascriptInterface
        fun shellTheme(dark: Boolean) {
            main.post {
                applyWebBackground(dark)
                onThemeDark(dark)
            }
        }

        @JavascriptInterface
        fun updateCheck(token: String?) {
            val t = token ?: return
            io.execute {
                var ok = false
                var payload = "网络不可用"
                try {
                    val r = UpdateChecker.check()
                    if (r.ok) {
                        payload = JSONObject()
                            .put(
                                "zh",
                                JSONObject().put("date", r.zhDate).put("sha", r.zhSha)
                                    .put("url", UpdateChecker.ZH_REPO)
                            )
                            .put("en", JSONObject().put("version", r.enVersion))
                            .toString()
                        ok = true
                    } else if (r.error.isNotEmpty()) {
                        payload = r.error
                    }
                } catch (e: Exception) {
                    payload = e.message ?: "网络不可用"
                }
                finishBridge(t, ok, payload)
            }
        }

        @JavascriptInterface
        fun syncDocs(token: String?, payload: String?) {
            val t = token ?: return
            finishBridge(t, false, "下载与重建由页面内的更新引擎完成（window.RPDDocs）")
        }

        /** 私有目录状态（JSON）：是否就绪、文件数、体积、文档生成时间与版本 */
        @JavascriptInterface
        fun docsInfo(): String = try { docStore.info() } catch (e: Exception) { "{}" }

        @JavascriptInterface
        fun beginUpdate(): Boolean = try { docStore.beginUpdate() } catch (e: Exception) { false }

        @JavascriptInterface
        fun writeDocFile(name: String?, content: String?): Boolean {
            if (name == null || content == null) return false
            return try { docStore.writeUpdate(name, content) } catch (e: Exception) { false }
        }

        @JavascriptInterface
        fun commitUpdate(): Boolean = try { docStore.commitUpdate() } catch (e: Exception) { false }

        @JavascriptInterface
        fun abortUpdate() {
            try { docStore.abortUpdate() } catch (e: Exception) { /* ignore */ }
        }

        /** 丢掉应用内更新的文档，恢复成 APK 内置文档 */
        @JavascriptInterface
        fun resetDocs(): Boolean = try {
            docStore.resetToBundled(appVersionStamp())
        } catch (e: Exception) {
            false
        }

        /** 下载文本（RST / HTML），由原生侧发请求，绕开网页的跨域限制 */
        @JavascriptInterface
        fun fetchText(token: String?, url: String?) {
            val t = token ?: return
            val target = url ?: return
            io.execute {
                var ok = false
                var payload = "下载失败"
                try {
                    val conn = URL(target).openConnection() as HttpURLConnection
                    conn.connectTimeout = 15000
                    conn.readTimeout = 30000
                    conn.instanceFollowRedirects = true
                    conn.setRequestProperty("User-Agent", UA)
                    val code = conn.responseCode
                    if (code in 200..299) {
                        payload = conn.inputStream.use { it.readBytes().toString(Charsets.UTF_8) }
                        ok = true
                    } else {
                        payload = "HTTP " + code
                    }
                    try { conn.disconnect() } catch (e: Exception) { /* ignore */ }
                } catch (e: Exception) {
                    payload = e.message ?: "网络错误"
                }
                finishBridge(t, ok, payload)
            }
        }
    }

    private fun finishBridge(token: String, ok: Boolean, payload: String) {
        val js = "window.__rpdBridgeResult && window.__rpdBridgeResult(" +
            JSONObject.quote(token) + "," + ok + "," + JSONObject.quote(payload) + ")"
        main.post { evaluate(js) }
    }

    /* ---------------- 原生组件 → 网页（window.RPDShell） ---------------- */

    /** 调用手机适配脚本暴露的外壳接口；网页还没就绪时静默忽略 */
    private fun callShellFn(name: String, arg: String? = null) {
        val call = if (arg == null) "window.RPDShell.$name()"
        else "window.RPDShell.$name(" + JSONObject.quote(arg) + ")"
        evaluate(
            "(function(){try{if(window.RPDShell&&window.RPDShell.$name){" + call +
                "}}catch(e){}})()"
        )
    }

    /** 原生搜索框的输入 → 网页搜索结果 */
    fun pushQuery(text: String) = callShellFn("setQuery", text)

    /** 原生键盘的回车/搜索键 → 打开选中的结果 */
    fun submitQuery() = callShellFn("submitQuery")

    /** 顶栏「目录」→ 打开网页侧边栏 */
    fun openMenu() = callShellFn("openMenu")

    /** 顶栏语言切换（中文 / EN） */
    fun toggleLang() = callShellFn("toggleLang")

    /** 顶栏深浅色切换 */
    fun toggleTheme() = callShellFn("toggleTheme")

    /** 顶栏检查文档更新 */
    fun checkUpdate() = callShellFn("checkUpdate")

    /* ---------------- 工具 ---------------- */

    private fun readAsset(path: String): String? = try {
        ctx.assets.open(path).use { it.readBytes().toString(Charsets.UTF_8) }
    } catch (e: Exception) {
        null
    }

    private fun mimeOf(name: String): String {
        val lower = name.lowercase()
        return when {
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".gif") -> "image/gif"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".svg") -> "image/svg+xml"
            else -> "application/octet-stream"
        }
    }

    private fun appVersionStamp(): String = try {
        val info = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        val code = if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
        code.toString()
    } catch (e: Exception) {
        ""
    }

    fun openExternal(url: String) {
        if (url.isEmpty()) return
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(intent)
        } catch (e: ActivityNotFoundException) { /* 没有浏览器时忽略 */ }
        catch (e: Exception) { /* ignore */ }
    }

    /* ---------------- 崩溃日志 ---------------- */

    fun installCrashHandler() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                java.io.File(ctx.filesDir, CRASH_LOG).appendText(
                    "\n[" + java.util.Date().toString() + "]\n" + throwable.stackTraceToString() + "\n"
                )
            } catch (e: Exception) { /* ignore */ }
            previous?.uncaughtException(thread, throwable)
        }
    }

    /** 取出上次的崩溃日志（读完即删），交给界面弹一个 Miuix 对话框 */
    fun takeCrashLog(): String? {
        val file = java.io.File(ctx.filesDir, CRASH_LOG)
        if (!file.exists()) return null
        val text = try { file.readText() } catch (e: Exception) { "" }
        try { file.delete() } catch (e: Exception) { /* ignore */ }
        if (text.isBlank()) return null
        onCrashLog(text)
        return text
    }

    companion object {
        private const val CRASH_LOG = "crash.log"

        /** 首帧前挂到 html 上的类名：原生顶栏模式下隐藏网页顶栏（见 mobile.css 第 6 节） */
        private const val NATIVE_TOP_BAR_TAG =
            "<script>document.documentElement.classList.add('native-topbar')</script>\n"
        const val UA = "RenPyDoc-Finder/1.0"
        private const val HOME_URL = "https://appassets.androidplatform.net/web/index.html"

        /** 返回键：先关侧边栏，再交给网页的 Esc（电脑版的返回逻辑） */
        private const val BACK_JS = "(function(){" +
            "var sb=document.querySelector('.sidebar');" +
            "if(sb&&sb.classList.contains('open')){sb.classList.remove('open');" +
            "var sc=document.getElementById('scrim');if(sc){sc.classList.remove('show');sc.hidden=true;}return 'true';}" +
            "var page=document.getElementById('viewPage');" +
            "if(page&&!page.hidden){window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));return 'true';}" +
            "var res=document.getElementById('viewResults');" +
            "if(res&&!res.hidden){window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));return 'true';}" +
            "return 'false';})()"
    }
}