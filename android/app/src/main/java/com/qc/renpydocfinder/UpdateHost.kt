package com.qc.renpydocfinder

import android.annotation.SuppressLint
import android.content.Context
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
 * 应用内文档更新：界面已经全原生，但“把文档源解析成索引”用的是电脑版同一套解析器
 * （build/core.js）。这里的隐藏 WebView 只干一件事——跑 update.html 里的 JS 构建脚本，
 * 然后通过 Bridge 把生成的数据文件写进 App 私有目录。
 * 用户看不到任何网页，WebView 只有 1×1 像素且全透明。
 */
class UpdateHost(private val ctx: Context) {

    private var webView: WebView? = null
    private var pageReady = false
    private var pendingPayload: String? = null
    private var progressCb: ((Int, String) -> Unit)? = null
    private var doneCb: ((Boolean, String) -> Unit)? = null

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val store = DocStore(ctx)
    private val assetsHandler = WebViewAssetLoader.AssetsPathHandler(ctx)

    private val webHandler = object : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? {
            if (path.startsWith("data/")) {
                val bytes = store.read(path.removePrefix("data/"))
                if (bytes != null) {
                    return WebResourceResponse("application/javascript", "utf-8", ByteArrayInputStream(bytes))
                }
            }
            return assetsHandler.handle("web/" + path)
        }
    }

    private val loader: WebViewAssetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", assetsHandler)
            .addPathHandler("/web/", webHandler)
            .build()
    }

    fun bind(onProgress: (Int, String) -> Unit, onDone: (Boolean, String) -> Unit) {
        progressCb = onProgress
        doneCb = onDone
    }

    /** 开始同步：确保隐藏 WebView 就绪后调用页面里的构建脚本 */
    fun sync(payloadJson: String) {
        pendingPayload = payloadJson
        if (pageReady) runPending() else ensureWebView()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebView() {
        if (webView != null) return
        val wv = WebView(ctx)
        wv.settings.javaScriptEnabled = true
        wv.settings.domStorageEnabled = true
        wv.addJavascriptInterface(Bridge(), "Android")
        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun onPageFinished(view: WebView?, url: String?) {
                pageReady = true
                runPending()
            }
        }
        /* 挂到窗口上（1×1、全透明）：不挂的话部分 JS 定时器不会跑 */
        try {
            val host = (ctx as? android.app.Activity)?.window?.decorView as? ViewGroup
            host?.addView(wv, ViewGroup.LayoutParams(1, 1))
            wv.alpha = 0f
        } catch (e: Exception) { /* 挂不上也继续，多数情况 JS 仍可运行 */ }
        webView = wv
        wv.loadUrl("https://appassets.androidplatform.net/assets/update.html")
    }

    private fun runPending() {
        val payload = pendingPayload ?: return
        val wv = webView ?: return
        if (!pageReady) return
        pendingPayload = null
        val quoted = JSONObject.quote(payload)
        wv.evaluateJavascript("window.rpdSync(" + quoted + ")", null)
    }

    fun destroy() {
        try { io.shutdown() } catch (e: Exception) { /* ignore */ }
        try { webView?.destroy() } catch (e: Exception) { /* ignore */ }
        webView = null
        pageReady = false
    }

    /* ---------------- JS 桥 ---------------- */

    inner class Bridge {
        @JavascriptInterface
        fun updateProgress(pct: Int, label: String?) {
            main.post { progressCb?.invoke(pct, label ?: "") }
        }

        @JavascriptInterface
        fun updateDone(ok: Boolean, message: String?) {
            main.post {
                pageReady = true
                doneCb?.invoke(ok, message ?: "")
            }
        }

        @JavascriptInterface
        fun beginUpdate(): Boolean = try { store.beginUpdate() } catch (e: Exception) { false }

        @JavascriptInterface
        fun writeDocFile(name: String?, content: String?): Boolean {
            if (name == null || content == null) return false
            return try { store.writeUpdate(name, content) } catch (e: Exception) { false }
        }

        @JavascriptInterface
        fun commitUpdate(): Boolean = try { store.commitUpdate() } catch (e: Exception) { false }

        @JavascriptInterface
        fun abortUpdate() {
            try { store.abortUpdate() } catch (e: Exception) { /* ignore */ }
        }

        /** 下载文档源（RST / HTML），由原生侧发请求，避开网页跨域限制 */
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
                    conn.setRequestProperty("User-Agent", RenPyDocApp.UA)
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
                val js = "window.__rpdBridgeResult && window.__rpdBridgeResult(" +
                    JSONObject.quote(t) + "," + ok + "," + JSONObject.quote(payload) + ")"
                main.post {
                    try { webView?.evaluateJavascript(js, null) } catch (e: Exception) { /* ignore */ }
                }
            }
        }
    }
}
