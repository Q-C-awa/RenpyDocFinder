package com.qc.renpydocfinder

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * 文档数据读取（原生版）：直接读与电脑版同一套数据文件（data 目录下的 js）。
 *
 * 文件位置顺序：
 *   1. App 私有目录 files/docs/current/（应用内更新写进来的，优先）
 *   2. APK 内置 assets/web/data/（构建时由 syncWebAssets 拷入）
 *
 * 数据格式（和电脑版完全一致，所以应用内更新不用改格式）：
 *   meta.js            window.RPD_META = JSON.parse("…") —— 版本、导航、分块清单
 *   <lang>.chunk.N.js  window.RPD_XX_CHUNKS.push([{slug,title,sections,terms,…}])  索引层（不含正文）
 *   <lang>.pages.N.js  window.RPD_XX_PAGES.push([{slug,html}])                    正文层（按需用）
 * 其中 index 页的正文内联在索引层的 homeHtml 字段里。
 */
class DocData(private val ctx: Context) {

    private val store = DocStore(ctx)

    data class Meta(
        val generated: String,
        val zhVersion: String,
        val enVersion: String,
        val zhPages: Int,
        val enPages: Int,
        val zhLabel: String,
        val enLabel: String,
        val navZh: List<NavGroup>,
        val navEn: List<NavGroup>,
        val chunksZh: List<String>,
        val chunksEn: List<String>,
        val pagesZh: List<String>,
        val pagesEn: List<String>,
        val fromPrivate: Boolean,
    ) {
        fun nav(lang: String): List<NavGroup> = if (lang == "en") navEn else navZh
        fun pageCount(lang: String): Int = if (lang == "en") enPages else zhPages
        fun version(lang: String): String = if (lang == "en") enVersion else zhVersion
        fun chunks(lang: String): List<String> = if (lang == "en") chunksEn else chunksZh
        fun pagesOf(lang: String): List<String> = if (lang == "en") pagesEn else pagesZh
        fun label(lang: String): String = if (lang == "en") enLabel else zhLabel
    }

    private var metaCache: Meta? = null
    private val pageHtmlCache = HashMap<String, String>()

    /* ---------------- 文件定位 ---------------- */

    /** 先私有目录（更新过的），再 APK 内置 */
    private fun readData(name: String): String? {
        val base = name.substringAfterLast('/')
        try {
            val bytes = store.read(base)
            if (bytes != null) return bytes.toString(Charsets.UTF_8)
        } catch (e: Exception) { /* ignore */ }
        return try {
            ctx.assets.open("web/data/" + base).use { it.readBytes().toString(Charsets.UTF_8) }
        } catch (e: Exception) {
            null
        }
    }

    private fun metaFromPrivate(): Boolean = try {
        File(store.currentDir, "meta.js").isFile
    } catch (e: Exception) {
        false
    }

    /** 私有目录里可选出来的文档图片（更新写入的） */
    fun readImage(relPath: String): ByteArray? = try {
        store.readImage(relPath)
    } catch (e: Exception) {
        null
    }

    fun assetImage(relPath: String): ByteArray? = try {
        ctx.assets.open("web/assets/docimg/" + relPath).use { it.readBytes() }
    } catch (e: Exception) {
        null
    }

    /* ---------------- meta ---------------- */

    fun loadMeta(): Meta? {
        metaCache?.let { return it }
        val text = readData("meta.js") ?: return null
        val json = jsonParseArg(text) ?: return null
        val o = try { JSONObject(json) } catch (e: Exception) { return null }
        val zh = o.optJSONObject("docZh") ?: JSONObject()
        val en = o.optJSONObject("docEn") ?: JSONObject()
        val nav = o.optJSONObject("nav") ?: JSONObject()
        val chunks = o.optJSONObject("chunks") ?: JSONObject()
        val pages = o.optJSONObject("pages") ?: JSONObject()
        val meta = Meta(
            generated = o.optString("generated", ""),
            zhVersion = zh.optString("version", ""),
            enVersion = en.optString("version", ""),
            zhPages = zh.optInt("pages", 0),
            enPages = en.optInt("pages", 0),
            zhLabel = zh.optString("label", "中文翻译"),
            enLabel = en.optString("label", "英文原版"),
            navZh = parseNav(nav.optJSONObject("zh")),
            navEn = parseNav(nav.optJSONObject("en")),
            chunksZh = strings(chunks.optJSONArray("zh")),
            chunksEn = strings(chunks.optJSONArray("en")),
            pagesZh = strings(pages.optJSONArray("zh")),
            pagesEn = strings(pages.optJSONArray("en")),
            fromPrivate = metaFromPrivate(),
        )
        metaCache = meta
        return meta
    }

    private fun strings(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) out.add(arr.optString(i, ""))
        return out.filter { it.isNotEmpty() }
    }

    private fun parseNav(o: JSONObject?): List<NavGroup> {
        if (o == null) return emptyList()
        val out = ArrayList<NavGroup>()
        val groups = o.optJSONArray("groups")
        if (groups != null) {
            for (i in 0 until groups.length()) {
                val g = groups.optJSONObject(i) ?: continue
                val items = items(g.optJSONArray("items"))
                if (items.isNotEmpty()) out.add(NavGroup(g.optString("caption", ""), items))
            }
        }
        val extras = items(o.optJSONArray("extras"))
        if (extras.isNotEmpty()) out.add(NavGroup("索引与样例", extras))
        return out
    }

    private fun items(arr: JSONArray?): List<NavItem> {
        if (arr == null) return emptyList()
        val out = ArrayList<NavItem>(arr.length())
        for (i in 0 until arr.length()) {
            val it = arr.optJSONObject(i) ?: continue
            val slug = it.optString("slug", "")
            if (slug.isEmpty()) continue
            out.add(NavItem(slug, it.optString("title", slug)))
        }
        return out
    }

    /* ---------------- 索引层（搜索用） ---------------- */

    fun loadPages(lang: String): List<DocPage> {
        val meta = loadMeta() ?: return emptyList()
        val pages = ArrayList<DocPage>(128)
        val homeHtml = StringBuilder()
        for (name in meta.chunks(lang)) {
            val text = readData(name) ?: continue
            for (arrText in jsonArrays(text)) {
                val arr = try { JSONArray(arrText) } catch (e: Exception) { continue }
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val slug = o.optString("slug", "")
                    if (slug.isEmpty()) continue
                    val home = o.optString("homeHtml", "")
                    if (slug == "index" && home.isNotEmpty()) homeHtml.append(home)
                    pages.add(parsePage(o, lang))
                }
            }
        }
        if (homeHtml.isNotEmpty()) pageHtmlCache[lang + "/index"] = homeHtml.toString()
        return pages
    }

    private fun parsePage(o: JSONObject, lang: String): DocPage {
        val sections = ArrayList<DocSection>()
        val secArr = o.optJSONArray("sections")
        if (secArr != null) {
            for (i in 0 until secArr.length()) {
                val s = secArr.optJSONObject(i) ?: continue
                sections.add(DocSection(s.optString("id", ""), s.optString("title", ""), s.optString("text", "")))
            }
        }
        val terms = ArrayList<DocTerm>()
        val termArr = o.optJSONArray("terms")
        if (termArr != null) {
            for (i in 0 until termArr.length()) {
                val t = termArr.optJSONObject(i) ?: continue
                val name = t.optString("name", "")
                if (name.isEmpty()) continue
                terms.add(DocTerm(t.optString("id", ""), name, t.optString("kind", "api"), t.optBoolean("alias", false)))
            }
        }
        return DocPage(
            slug = o.optString("slug", ""),
            title = o.optString("title", ""),
            source = o.optString("source", ""),
            lang = lang,
            sections = sections,
            terms = terms,
        )
    }

    /* ---------------- 正文层 ---------------- */

    /** 取一页正文；第一次调用会把该语言的正文层全部读进来缓存（比逐页解析快） */
    fun pageHtml(lang: String, slug: String): String? {
        val key = lang + "/" + slug
        pageHtmlCache[key]?.let { return it }
        val meta = loadMeta() ?: return null
        for (name in meta.pagesOf(lang)) {
            val text = readData(name) ?: continue
            for (arrText in jsonArrays(text)) {
                val arr = try { JSONArray(arrText) } catch (e: Exception) { continue }
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val s = o.optString("slug", "")
                    if (s.isNotEmpty()) pageHtmlCache[lang + "/" + s] = o.optString("html", "")
                }
            }
        }
        return pageHtmlCache[key]
    }

    /* ---------------- JS 文本解析工具 ---------------- */

    /** window.RPD_META = JSON.parse("…"); → 里面的 JSON 字符串 */
    private fun jsonParseArg(text: String): String? {
        val start = text.indexOf("JSON.parse(")
        if (start < 0) return null
        var body = text.substring(start + "JSON.parse(".length).trim()
        if (body.endsWith(");")) body = body.substring(0, body.length - 2).trim()
        if (body.endsWith(")")) body = body.substring(0, body.length - 1).trim()
        if (body.startsWith("\"")) body = body.substring(1)
        if (body.endsWith("\"")) body = body.substring(0, body.length - 1)
        return body.replace("\\\"", "\"")
    }

    /** 从 push([ … ]) 里抠出所有顶层 JSON 数组文本 */
    private fun jsonArrays(text: String): List<String> {
        val out = ArrayList<String>()
        var from = 0
        while (true) {
            val p = text.indexOf("push(", from)
            if (p < 0) break
            var i = p + 5
            while (i < text.length && text[i] != '[') i++
            if (i >= text.length) break
            var depth = 0
            var inStr = false
            var esc = false
            var end = -1
            var j = i
            while (j < text.length) {
                val c = text[j]
                if (inStr) {
                    if (esc) esc = false
                    else if (c == '\\') esc = true
                    else if (c == '"') inStr = false
                } else {
                    when (c) {
                        '"' -> inStr = true
                        '[', '{' -> depth++
                        ']', '}' -> {
                            depth--
                            if (depth == 0) { end = j; break }
                        }
                    }
                }
                j++
            }
            if (end < 0) break
            out.add(text.substring(i, end + 1))
            from = end + 1
        }
        return out
    }
}
