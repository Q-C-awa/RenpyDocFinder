package com.qc.renpydocfinder

import android.content.Context
import org.json.JSONObject
import java.io.File

/**
 * 文档私有目录（/data/data/<包名>/files/docs/current/）。
 *
 * 为什么这么做：
 *  以前文档数据直接打包在 APK 的 assets 里，更新文档必须重新打包 APK；
 *  现在首次启动时把 APK 内置的文档（assets 里 web/data 下的 js）释放到私有目录，
 *  网页里的 /web/data/xxx.js 一律从私有目录读，应用内更新也只写这个目录，
 *  所以更新完刷新页面就是新文档，不需要重装。
 *
 * 目录结构：
 *   files/docs/current/      生效中的文档（meta.js + *.chunk.N.js + *.pages.N.js）
 *   files/docs/staging/      更新中的临时目录，写完后整体替换 current
 *   files/docs/extract-tmp/  释放内置文档时的临时目录
 */
class DocStore(private val ctx: Context) {

    private val root = File(ctx.filesDir, "docs")
    val currentDir = File(root, "current")
    private val stagingDir = File(root, "staging")

    /** 私有目录里是否已有可用文档 */
    fun isReady(): Boolean = File(currentDir, "meta.js").isFile

    /** APK 内置的文档文件名（不含 data/ 前缀） */
    fun listBundled(): List<String> = try {
        (ctx.assets.list("web/data") ?: emptyArray())
            .filter { it.endsWith(".js") }
            .sorted()
    } catch (e: Exception) {
        emptyList()
    }

    /** 把 APK 内置文档释放到私有目录；force=true 时用内置数据覆盖用户更新过的文档 */
    @Synchronized
    fun ensureBundled(force: Boolean = false, bundleStamp: String = ""): Boolean {
        if (!force && isReady() && !needsRefresh(bundleStamp)) return true
        val names = listBundled()
        if (names.isEmpty()) return false
        val tmp = File(root, "extract-tmp")
        tmp.deleteRecursively()
        if (!tmp.mkdirs()) return false
        try {
            for (name in names) {
                val out = File(tmp, name)
                ctx.assets.open("web/data/" + name).use { input ->
                    out.outputStream().use { output -> input.copyTo(output) }
                }
            }
            /* 文档图片（assets/web/assets/docimg）也一起释放，网页里的 assets/docimg/... 从私有目录读；
               图片缺失不应该让整个释放失败，所以单独兜一层 */
            try {
                copyAssetDir("web/assets/docimg", File(tmp, "docimg"))
            } catch (e: Exception) { /* 没有图片也能正常用 */ }
        } catch (e: Exception) {
            tmp.deleteRecursively()
            return false
        }
        File(tmp, MARKER).writeText("bundle")
        File(tmp, STAMP).writeText(bundleStamp)
        return swapIn(tmp)
    }

    /**
     * 需要重新释放内置文档吗：
     *  - 用户在应用内更新过（marker=update）：不覆盖，保留用户的新文档
     *  - 否则比较 APK 版本戳，换代了就用新 APK 自带的文档刷新一次
     */
    private fun needsRefresh(bundleStamp: String): Boolean {
        if (bundleStamp.isEmpty()) return false
        val marker = File(currentDir, MARKER)
        val source = if (marker.isFile) marker.readText().trim() else ""
        if (source == "update") return false
        val stampFile = File(currentDir, STAMP)
        val stored = if (stampFile.isFile) stampFile.readText().trim() else ""
        return stored != bundleStamp
    }

    /** 递归复制 assets 下的目录（用于文档图片） */
    private fun copyAssetDir(assetPath: String, outDir: File) {
        val names = ctx.assets.list(assetPath) ?: return
        outDir.mkdirs()
        for (name in names) {
            val child = assetPath + "/" + name
            val sub = ctx.assets.list(child)
            if (sub != null && sub.isNotEmpty()) {
                copyAssetDir(child, File(outDir, name))
            } else {
                val out = File(outDir, name)
                out.parentFile?.mkdirs()
                ctx.assets.open(child).use { input ->
                    out.outputStream().use { output -> input.copyTo(output) }
                }
            }
        }
    }

    /** 读取私有目录里的文档图片（相对 docimg/ 的路径，如 zh/gui/text.jpg） */
    fun readImage(relPath: String): ByteArray? {
        val clean = relPath.replace('\\', '/').trimStart('/')
        if (clean.isEmpty() || clean.contains("..")) return null
        val file = File(File(currentDir, "docimg"), clean)
        if (!file.isFile) return null
        return try {
            file.readBytes()
        } catch (e: Exception) {
            null
        }
    }

    /** 读取生效中的文档文件 */
    fun read(name: String): ByteArray? {
        val safe = safeName(name) ?: return null
        val file = File(currentDir, safe)
        if (!file.isFile) return null
        return try {
            file.readBytes()
        } catch (e: Exception) {
            null
        }
    }

    /* ---------------- 应用内更新 ---------------- */

    @Synchronized
    fun beginUpdate(): Boolean {
        stagingDir.deleteRecursively()
        stagingDir.mkdirs()
        return true
    }

    @Synchronized
    fun writeUpdate(name: String, content: String): Boolean {
        val safe = safeName(name) ?: return false
        return try {
            File(stagingDir, safe).writeText(content, Charsets.UTF_8)
            true
        } catch (e: Exception) {
            false
        }
    }

    /** 更新写入完成后整体替换（改名失败时退化为逐文件复制） */
    @Synchronized
    fun commitUpdate(): Boolean {
        if (!File(stagingDir, "meta.js").isFile) return false
        File(stagingDir, MARKER).writeText("update")
        File(stagingDir, STAMP).writeText("")
        return swapIn(stagingDir)
    }

    @Synchronized
    fun abortUpdate() {
        stagingDir.deleteRecursively()
    }

    /** 恢复到 APK 内置文档 */
    @Synchronized
    fun resetToBundled(bundleStamp: String = ""): Boolean = ensureBundled(force = true, bundleStamp = bundleStamp)

    /** 私有目录状态，给网页显示用 */
    fun info(): String {
        val all = currentDir.listFiles() ?: emptyArray()
        val files = all.filter { it.name.endsWith(".js") }
        var bytes = 0L
        for (f in files) bytes += f.length()
        val marker = File(currentDir, MARKER)
        val source = if (marker.isFile) marker.readText().trim() else "bundle"
        val meta = File(currentDir, "meta.js")
        var generated = ""
        var zhVersion = ""
        var enVersion = ""
        try {
            if (meta.isFile) {
                val parsed = parseMeta(meta.readText())
                if (parsed != null) {
                    generated = parsed.optString("generated")
                    val zh = parsed.optJSONObject("docZh")
                    val en = parsed.optJSONObject("docEn")
                    if (zh != null) zhVersion = zh.optString("version")
                    if (en != null) enVersion = en.optString("version")
                }
            }
        } catch (e: Exception) { /* 读不到就留空 */ }
        return JSONObject()
            .put("ready", isReady())
            .put("source", source)
            .put("dir", currentDir.absolutePath)
            .put("files", files.size)
            .put("bytes", bytes)
            .put("generated", generated)
            .put("zhVersion", zhVersion)
            .put("enVersion", enVersion)
            .toString()
    }

    /* ---------------- 内部工具 ---------------- */

    /** meta.js 形如 window.RPD_META = JSON.parse("<转义后的 JSON>"); */
    private fun parseMeta(text: String): JSONObject? {
        val open = text.indexOf("JSON.parse(")
        if (open < 0) return null
        var body = text.substring(open + "JSON.parse(".length).trim()
        if (body.endsWith(");")) body = body.substring(0, body.length - 2).trim()
        if (body.endsWith(")")) body = body.substring(0, body.length - 1).trim()
        if (body.startsWith("\"")) body = body.substring(1)
        if (body.endsWith("\"")) body = body.substring(0, body.length - 1)
        val json = body.replace("\\\"", "\"")
        return try { JSONObject(json) } catch (e: Exception) { null }
    }

    private fun swapIn(src: File): Boolean {
        currentDir.deleteRecursively()
        root.mkdirs()
        if (src.renameTo(currentDir)) return isReady()
        return try {
            src.copyRecursively(currentDir, overwrite = true)
            src.deleteRecursively()
            isReady()
        } catch (e: Exception) {
            false
        }
    }

    /** 只允许简单的文件名，挡掉 ../ 之类的路径穿越 */
    private fun safeName(name: String): String? {
        val base = name.substringAfterLast('/')
        if (base.isEmpty() || base.contains("..")) return null
        if (!base.endsWith(".js")) return null
        return base
    }

    companion object {
        /** 文档来源标记：bundle = APK 内置，update = 应用内更新 */
        private const val MARKER = ".source"
        /** 释放内置文档时的 APK 版本戳，换代后自动刷新一次 */
        private const val STAMP = ".stamp"
    }
}
