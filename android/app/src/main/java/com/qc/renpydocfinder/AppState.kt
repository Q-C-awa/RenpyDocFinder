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
    var engine by mutableStateOf<SearchEngine?>(null)
        private set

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

    private val langCache = HashMap<String, Pair<List<DocPage>, SearchEngine>>()

    suspend fun start() {
        val p = RenPyDocApp.prefs
        lang = p.lang
        dark = when (p.theme) {
            Prefs.THEME_DARK -> true
            Prefs.THEME_LIGHT -> false
            else -> isSystemDark()
        }
        loadLanguage(lang, first = true)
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

    suspend fun loadLanguage(target: String, first: Boolean = false) {
        if (first) {
            loading = true
            stage = "正在读取文档索引…"
        }
        val cached = langCache[target]
        if (cached != null) {
            pages = cached.first
            engine = cached.second
            homeBlocks = withContext(Dispatchers.Default) {
                HtmlBlocks.parse(RenPyDocApp.data.pageHtml(target, "index") ?: "")
            }
            loading = false
            error = null
            return
        }
        try {
            val loaded = withContext(Dispatchers.Default) {
                val m = RenPyDocApp.data.loadMeta()
                val list = RenPyDocApp.data.loadPages(target)
                val eng = SearchEngine(list)
                val home = HtmlBlocks.parse(RenPyDocApp.data.pageHtml(target, "index") ?: "")
                arrayListOf<Any>(m ?: Any(), list, eng, home)
            }
            meta = loaded[0] as? DocData.Meta
            pages = @Suppress("UNCHECKED_CAST") (loaded[1] as List<DocPage>)
            engine = loaded[2] as SearchEngine
            homeBlocks = @Suppress("UNCHECKED_CAST") (loaded[3] as List<Block>)
            langCache[target] = pages to engine!!
            error = if (pages.isEmpty()) "没有找到文档数据（assets/web/data 缺失？）" else null
        } catch (e: Exception) {
            error = e.message ?: "读取文档失败"
        }
        loading = false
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
        val eng = engine
        if (eng == null) {
            searching = false
            toast = "文档索引还没准备好"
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
        val page = engine?.pageOf(slug) ?: pages.firstOrNull { it.slug == slug }
        if (page == null) {
            toast = "找不到页面：" + slug
            return
        }
        current = page
        pageLoading = true
        currentBlocks = emptyList()
        val html = withContext(Dispatchers.Default) { RenPyDocApp.data.pageHtml(lang, slug) ?: "" }
        currentBlocks = withContext(Dispatchers.Default) { HtmlBlocks.parse(html) }
        pageLoading = false
    }

    fun closePage() {
        current = null
        currentBlocks = emptyList()
    }

    fun titleOf(slug: String): String {
        val p = engine?.pageOf(slug) ?: pages.firstOrNull { it.slug == slug }
        if (p != null && p.title.isNotBlank()) return p.title
        val nav = meta?.nav(lang) ?: emptyList()
        for (g in nav) for (it in g.items) if (it.slug == slug) return it.title
        return slug
    }

    fun dataSourceLabel(): String =
        if (meta?.fromPrivate == true) "App 私有目录（应用内更新）" else "APK 内置文档"

    fun docInfoLine(): String {
        val m = meta ?: return ""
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
        updateBusy = false
        updateRunning = false
        meta = null
        loadLanguage(lang, first = true)
    }

    /** 更新时下载的清单：取 meta 里中英文导航的全部 slug（与电脑版更新的做法一致） */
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
