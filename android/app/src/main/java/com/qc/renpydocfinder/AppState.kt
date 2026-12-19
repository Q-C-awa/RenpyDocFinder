package com.qc.renpydocfinder

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** 界面状态与数据操作（原生版：全部走 Kotlin 数据层，不再有网页） */
class AppState(private val ctx: Context) {

    var meta by mutableStateOf<DocData.Meta?>(null)
        private set
    var pages by mutableStateOf<List<DocPage>>(emptyList())
        private set
    /** 搜索索引：首次搜索时再建，避免启动时构建太重 */
    private var engine: SearchEngine? = null
    private var engineLang: String = ""

    var lang by mutableStateOf("zh")
        private set
    var dark by mutableStateOf(false)
        private set

    var loading by mutableStateOf(true)
        private set
    var stage by mutableStateOf("正在载入文档…")
        private set
    var error by mutableStateOf<String?>(null)
        private set
    /** 诊断信息（首页显示一行，方便定位“文档不见了”这类问题） */
    var diag by mutableStateOf("")
        private set

    var query by mutableStateOf("")
    var outcome by mutableStateOf<SearchEngine.Outcome?>(null)
        private set
    var searching by mutableStateOf(false)
        private set
    var snippets by mutableStateOf<Map<String, SearchEngine.Snippet>>(emptyMap())
        private set

    var current by mutableStateOf<DocPage?>(null)
        private set
    var currentBlocks by mutableStateOf<List<Block>>(emptyList())
        private set
    var pageLoading by mutableStateOf(false)
        private set

    var homeBlocks by mutableStateOf<List<Block>>(emptyList())
        private set
    var toast by mutableStateOf<String?>(null)

    var updateInfo by mutableStateOf<UpdateChecker.Result?>(null)
        private set
    var updateCheckError by mutableStateOf<String?>(null)
    var updateBusy by mutableStateOf(false)
        private set
    var updatePct by mutableStateOf(0)
    var updateStage by mutableStateOf("")
    var updateRunning by mutableStateOf(false)
        private set

    private val langCache = HashMap<String, Pair<List<DocPage>, List<Block>>>()

    suspend fun start() {
        val p = RenPyDocApp.prefs
        lang = p.lang
        dark = when (p.theme) {
            Prefs.THEME_DARK -> true
            Prefs.THEME_LIGHT -> false
            else -> isSystemDark()
        }
        /* 1) 先把 APK 内置文档释放到私有目录（失败也不影响读 APK 内置） */
        loading = true
        stage = "正在准备文档…"
        val bundledOk = withContext(Dispatchers.IO) {
            try {
                RenPyDocApp.store.ensureBundled(bundleStamp = versionStamp().toString())
            } catch (e: Throwable) {
                false
            }
        }
        /* 2) 再读索引 */
        loadLanguage(lang, first = true, bundled = bundledOk)
    }

    private fun versionStamp(): Long = try {
        val info = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
    } catch (e: Throwable) {
        0L
    }

    private fun isSystemDark(): Boolean {
        val mode = ctx.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK
        return mode == android.content.res.Configuration.UI_MODE_NIGHT_YES
    }

    fun toggleTheme() {
        dark = !dark
        RenPyDocApp.prefs.theme = if (dark) Prefs.THEME_DARK else Prefs.THEME_LIGHT
    }

    fun switchLang(newLang: String) {
        if (newLang == lang) return
        lang = newLang
        RenPyDocApp.prefs.lang = newLang
        current = null
        currentBlocks = emptyList()
        outcome = null
        snippets = emptyMap()
        query = ""
    }

    suspend fun loadLanguage(target: String, first: Boolean = false, bundled: Boolean = true) {
        if (first) {
            loading = true
            stage = "正在读取文档索引…"
        }
        val cached = langCache[target]
        if (cached != null) {
            pages = cached.first
            homeBlocks = cached.second
            loading = false
            error = null
            return
        }
        try {
            val loaded = withContext(Dispatchers.Default) {
                val m = RenPyDocApp.data.loadMeta()
                val list = RenPyDocApp.data.loadPages(target)
                val home = HtmlBlocks.parse(RenPyDocApp.data.pageHtml(target, "index") ?: "")
                Triple(m, list, home)
            }
            meta = loaded.first
            pages = loaded.second
            homeBlocks = loaded.third
            engine = null
            engineLang = ""
            langCache[target] = pages to homeBlocks
            error = if (pages.isEmpty()) "没有读到文档数据" else null
            diag = buildDiag(bundled)
        } catch (e: Throwable) {
            error = (e.message ?: e.toString()).take(300)
            diag = "读取失败：" + (e.message ?: e.toString()).take(200)
        }
        loading = false
    }

    private fun buildDiag(bundled: Boolean): String {
        val m = meta
        val sb = StringBuilder()
        sb.append("meta=").append(if (m == null) "无" else "有")
        sb.append(" · 索引层 ").append(pages.size).append(" 页")
        sb.append(" · 首页块 ").append(homeBlocks.size)
        sb.append(" · 目录 ").append(m?.nav(lang)?.size ?: 0).append(" 组")
        sb.append(" · 释放内置=").append(if (bundled) "成功" else "跳过/失败")
        sb.append(" · 来源=").append(if (m?.fromPrivate == true) "私有目录" else "APK 内置")
        return sb.toString()
    }

    /** 首次搜索时构建索引（耗时主要在这里，所以不放进启动流程） */
    private suspend fun ensureEngine(): SearchEngine? {
        if (engineLang == lang && engine != null) return engine
        if (pages.isEmpty()) return null
        val list = pages
        val built = withContext(Dispatchers.Default) {
            try {
                SearchEngine(list)
            } catch (e: Throwable) {
                null
            }
        }
        engine = built
        engineLang = lang
        return built
    }

    suspend fun runSearch(text: String) {
        val q = text.trim()
        query = text
        if (q.isEmpty()) {
            outcome = null
            snippets = emptyMap()
            return
        }
        searching = true
        val eng = ensureEngine()
        if (eng == null) {
            searching = false
            toast = if (pages.isEmpty()) "文档数据还没读到" else "搜索索引建不起来"
            return
        }
        val res = withContext(Dispatchers.Default) {
            val tokens = eng.tokenize(q)
            val out = eng.search(q)
            val snips = HashMap<String, SearchEngine.Snippet>()
            for (ph in out.pages.take(40)) {
                val s = ph.sections.firstOrNull() ?: continue
                snips[ph.page.slug + "|" + s.section.id] = eng.snippet(s.section.text, tokens)
            }
            out to snips
        }
        outcome = res.first
        snippets = res.second
        searching = false
    }

    suspend fun openPage(slug: String) {
        val page = pages.firstOrNull { it.slug == slug } ?: engine?.pageOf(slug)
        if (page == null) {
            toast = "找不到页面：" + slug
            return
        }
        current = page
        pageLoading = true
        currentBlocks = emptyList()
        try {
            currentBlocks = withContext(Dispatchers.Default) {
                HtmlBlocks.parse(RenPyDocApp.data.pageHtml(lang, slug) ?: "")
            }
            if (currentBlocks.isEmpty()) toast = "这一页没有正文数据：" + slug
        } catch (e: Throwable) {
            toast = "正文解析失败：" + (e.message ?: e.toString()).take(120)
        }
        pageLoading = false
    }

    fun closePage() {
        current = null
        currentBlocks = emptyList()
    }

    fun titleOf(slug: String): String {
        val p = pages.firstOrNull { it.slug == slug }
        if (p != null && p.title.isNotBlank()) return p.title
        val nav = meta?.nav(lang) ?: emptyList()
        for (g in nav) for (it in g.items) if (it.slug == slug) return it.title
        return slug
    }

    fun hasPage(slug: String): Boolean = pages.any { it.slug == slug }

    fun dataSourceLabel(): String =
        if (meta?.fromPrivate == true) "App 私有目录（应用内更新）" else "APK 内置文档"

    fun docInfoLine(): String {
        val m = meta ?: return "文档数据未读到"
        val zh = if (m.zhPages > 0) "中文 " + m.zhPages + " 页" else "中文 —"
        val en = if (m.enPages > 0) "英文 " + m.enPages + " 页 · v" + m.enVersion else "英文 —"
        return zh + " · " + en
    }

    suspend fun checkUpdate() {
        updateCheckError = null
        updateInfo = null
        val r = withContext(Dispatchers.IO) { UpdateChecker.check() }
        if (r.ok) updateInfo = r else updateCheckError = r.error.ifEmpty { "网络不可用" }
    }

    fun beginUpdate() {
        updateBusy = true
        updateRunning = true
        updatePct = 0
        updateStage = "准备更新…"
    }

    fun failUpdate(msg: String) {
        updateBusy = false
        updateRunning = false
        updateStage = msg
    }

    suspend fun finishUpdate() {
        langCache.clear()
        engine = null
        engineLang = ""
        updateBusy = false
        updateRunning = false
        meta = null
        loadLanguage(lang, first = true)
    }

    /** 更新时下载的清单：中英文导航里的全部 slug */
    fun syncPayload(): String {
        val m = meta
        val zh = ArrayList<String>()
        val en = ArrayList<String>()
        fun collect(groups: List<NavGroup>, out: MutableList<String>) {
            for (g in groups) for (it in g.items) if (!out.contains(it.slug)) out.add(it.slug)
        }
        collect(m?.navZh ?: emptyList(), zh)
        collect(m?.navEn ?: emptyList(), en)
        for (p in pages) {
            val t = if (lang == "zh") zh else en
            if (!t.contains(p.slug)) t.add(p.slug)
        }
        val o = org.json.JSONObject()
        o.put("zh", org.json.JSONArray(zh))
        o.put("en", org.json.JSONArray(en))
        return o.toString()
    }
}
