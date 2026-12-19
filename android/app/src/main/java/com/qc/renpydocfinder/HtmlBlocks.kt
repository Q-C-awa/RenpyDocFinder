package com.qc.renpydocfinder

import android.graphics.BitmapFactory
import android.text.Html
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.fromHtml
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.theme.MiuixTheme
import java.net.HttpURLConnection
import java.net.URL

/** 文档正文的一个块 */
sealed interface Block {
    data class Heading(val level: Int, val html: String) : Block
    data class Para(val html: String) : Block
    data class Code(val text: String) : Block
    data class Bullets(val html: String) : Block
    data class TableBlock(val html: String) : Block
    data class Admonition(val kind: String, val title: String, val html: String) : Block
    data class Picture(val src: String, val alt: String) : Block
    data object Divider : Block
}

/** 把文档 HTML 切成顶层块（够用就好：标题 / 段落 / 代码 / 列表 / 表格 / 提示框 / 图片） */
object HtmlBlocks {

    private val VOID = setOf("br", "img", "hr", "input", "meta", "link", "source")

    fun parse(html: String): List<Block> {
        val out = ArrayList<Block>()
        parseInto(html, out)
        return out
    }

    private fun parseInto(html: String, out: MutableList<Block>) {
        var i = 0
        val n = html.length
        while (i < n) {
            val lt = html.indexOf('<', i)
            if (lt < 0) {
                val rest = html.substring(i).trim()
                if (rest.isNotEmpty()) out.add(Block.Para(rest))
                break
            }
            if (lt > i) {
                val textBetween = html.substring(i, lt).trim()
                if (textBetween.isNotEmpty()) out.add(Block.Para(textBetween))
            }
            val gt = tagEnd(html, lt)
            if (gt < 0) break
            val raw = html.substring(lt + 1, gt)
            val name = tagName(raw)
            if (name.isEmpty()) { i = gt + 1; continue }
            if (raw.endsWith("/")) { i = gt + 1; continue }
            val close = if (name in VOID) gt else findClose(html, gt + 1, name)
            val inner = if (close < 0) "" else html.substring(gt + 1, close)
            val next = if (close < 0) n else close + name.length + 3

            when (name) {
                "h1", "h2", "h3", "h4", "h5", "h6" -> {
                    val lv = name.substring(1).toIntOrNull() ?: 3
                    out.add(Block.Heading(lv, inner))
                }
                "p" -> if (inner.isNotBlank()) out.add(Block.Para(inner))
                "pre" -> out.add(Block.Code(plain(inner)))
                "ul", "ol" -> out.add(Block.Bullets(inner))
                "table" -> out.add(Block.TableBlock(inner))
                "blockquote" -> out.add(Block.Bullets(inner))
                "img" -> {
                    val src = attr(raw, "src")
                    if (src.isNotEmpty()) out.add(Block.Picture(src, attr(raw, "alt")))
                }
                "hr" -> out.add(Block.Divider)
                "div", "section", "figure", "figcaption", "dl", "center" -> handleContainer(raw, name, inner, out)
                "span", "a", "code", "em", "strong", "b", "i", "tt" -> {
                    if (inner.isNotBlank()) out.add(Block.Para(html.substring(lt, if (close < 0) n else close + name.length + 3)))
                }
                else -> if (inner.isNotBlank()) parseInto(inner, out)
            }
            i = next
            if (close < 0) break
        }
    }

    private fun handleContainer(rawTag: String, name: String, inner: String, out: MutableList<Block>) {
        val cls = attr(rawTag, "class")
        if (cls.contains("admonition-title")) return
        if (cls.contains("admonition")) {
            val kind = when {
                cls.contains("warning") || cls.contains("caution") || cls.contains("error") || cls.contains("danger") -> "warn"
                cls.contains("tip") || cls.contains("important") -> "tip"
                cls.contains("seealso") -> "see"
                else -> "note"
            }
            var title = ""
            val tIdx = inner.indexOf("admonition-title")
            if (tIdx >= 0) {
                val gt = inner.indexOf('>', tIdx)
                val close = inner.indexOf("</div>", gt)
                if (gt > 0 && close > gt) title = plain(inner.substring(gt + 1, close))
            }
            val body = if (title.isEmpty()) inner else inner.replaceFirst(Regex("<div[^>]*admonition-title[^>]*>[\\s\\S]*?</div>"), "")
            out.add(Block.Admonition(kind, title, body))
            return
        }
        if (cls.contains("doc-figure") || cls.contains("figure")) {
            val imgIdx = inner.indexOf("<img")
            if (imgIdx >= 0) {
                val gt = tagEnd(inner, imgIdx)
                if (gt > 0) {
                    val tag = inner.substring(imgIdx + 1, gt)
                    val src = attr(tag, "src")
                    if (src.isNotEmpty()) out.add(Block.Picture(src, attr(tag, "alt")))
                }
            }
            val capIdx = inner.indexOf("<figcaption")
            if (capIdx >= 0) {
                val gt = inner.indexOf('>', capIdx)
                val close = inner.indexOf("</figcaption>", gt)
                if (gt > 0 && close > gt) {
                    val cap = inner.substring(gt + 1, close).trim()
                    if (cap.isNotEmpty()) out.add(Block.Para(cap))
                }
            }
            return
        }
        if (name == "dl") {
            out.add(Block.Bullets(inner))
            return
        }
        parseInto(inner, out)
    }

    /* ---------------- HTML 小工具 ---------------- */

    private fun tagEnd(s: String, from: Int): Int {
        var i = from + 1
        var quote = 0
        while (i < s.length) {
            val c = s[i]
            if (quote == 0) {
                if (c == '"' || c == '\'') quote = c.code
                else if (c == '>') return i
            } else if (c.code == quote) quote = 0
            i++
        }
        return -1
    }

    private fun tagName(raw: String): String {
        val end = raw.indexOfFirst { it == ' ' || it == '\t' || it == '\n' || it == '\r' || it == '/' }
        val name = if (end < 0) raw else raw.substring(0, end)
        return name.lowercase().trim()
    }

    private fun findClose(s: String, from: Int, name: String): Int {
        val open = "<$name"
        val close = "</$name>"
        var depth = 1
        var i = from
        while (i < s.length) {
            val nextClose = s.indexOf(close, i)
            if (nextClose < 0) return -1
            var nextOpen = s.indexOf(open, i)
            while (nextOpen >= 0 && nextOpen < nextClose) {
                val after = nextOpen + open.length
                val ch = if (after < s.length) s[after] else ' '
                if (ch == '>' || ch == ' ' || ch == '\t' || ch == '\n' || ch == '/') depth++
                nextOpen = s.indexOf(open, after)
            }
            depth--
            if (depth == 0) return nextClose
            i = nextClose + close.length
        }
        return -1
    }

    fun attr(tag: String, name: String): String {
        val re = Regex("\\b" + name + "\\s*=\\s*\"([^\"]*)\"")
        val m = re.find(tag)
        if (m != null) return m.groupValues[1]
        val re2 = Regex("\\b" + name + "\\s*=\\s*'([^']*)'")
        val m2 = re2.find(tag)
        return m2?.groupValues?.get(1) ?: ""
    }

    /** 去标签 + 还原实体（代码块用） */
    fun plain(html: String): String {
        val decoded = try {
            Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY).toString()
        } catch (e: Exception) {
            html.replace(Regex("<[^>]+>"), "")
        }
        return decoded.trim('\n').replace("\u00A0", " ")
    }
}

/* ---------------- 渲染 ---------------- */

/** 文档正文（Compose 原生渲染：标题 / 段落 / 代码 / 列表 / 表格 / 提示框 / 图片） */
@Composable
fun DocBlocks(
    blocks: List<Block>,
    onLink: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val uri = LocalUriHandler.current
    val linkStyles = TextLinkStyles(
        style = SpanStyle(
            color = MiuixTheme.colorScheme.primary,
            textDecoration = TextDecoration.Underline,
        )
    )
    val listener = object : androidx.compose.ui.text.LinkInteractionListener {
        override fun onClick(link: LinkAnnotation) {
            val url = (link as? LinkAnnotation.Url)?.url
            if (url != null) {
                when {
                    url.startsWith("http://") || url.startsWith("https://") -> runCatching { uri.openUri(url) }
                    url.startsWith("#") -> onLink(url)
                    else -> onLink(url)
                }
            }
        }
    }
    val annotated: (String) -> AnnotatedString = { html ->
        AnnotatedString.fromHtml(html, linkStyles = linkStyles, linkInteractionListener = listener)
    }

    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        blocks.forEach { block ->
            when (block) {
                is Block.Heading -> Text(
                    text = annotated(block.html),
                    fontSize = when (block.level) {
                        1 -> 24.sp
                        2 -> 19.sp
                        3 -> 16.5.sp
                        else -> 15.sp
                    },
                    fontWeight = FontWeight.Bold,
                    lineHeight = when (block.level) {
                        1 -> 32.sp
                        2 -> 28.sp
                        else -> 24.sp
                    },
                    modifier = Modifier.padding(top = if (block.level <= 2) 6.dp else 2.dp),
                )
                is Block.Para -> SelectionContainer {
                    Text(text = annotated(block.html), fontSize = 15.sp, lineHeight = 25.sp)
                }
                is Block.Bullets -> SelectionContainer {
                    Text(text = annotated(block.html), fontSize = 15.sp, lineHeight = 25.sp)
                }
                is Block.TableBlock -> Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .background(MiuixTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(12.dp))
                        .padding(10.dp)
                ) {
                    Text(text = annotated(block.html), fontSize = 13.sp, lineHeight = 22.sp)
                }
                is Block.Admonition -> AdmonitionCard(block, annotated)
                is Block.Code -> CodeCard(block.text)
                is Block.Picture -> PictureCard(block.src, block.alt)
                Block.Divider -> Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(1.dp)
                        .background(MiuixTheme.colorScheme.dividerLine)
                )
            }
        }
    }
}

@Composable
private fun AdmonitionCard(block: Block.Admonition, annotated: (String) -> AnnotatedString) {
    val bg = when (block.kind) {
        "warn" -> MiuixTheme.colorScheme.errorContainer
        else -> MiuixTheme.colorScheme.tertiaryContainer
    }
    val fg = when (block.kind) {
        "warn" -> MiuixTheme.colorScheme.error
        else -> MiuixTheme.colorScheme.primary
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(bg, RoundedCornerShape(16.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (block.title.isNotEmpty()) {
            Text(text = block.title, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = fg)
        }
        Text(text = annotated(block.html), fontSize = 14.sp, lineHeight = 24.sp)
    }
}

@Composable
private fun CodeCard(code: String) {
    val ctx = LocalContext.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(MiuixTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(16.dp))
            .padding(start = 14.dp, end = 8.dp, top = 6.dp, bottom = 12.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = "代码",
                fontSize = 11.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantActions,
                modifier = Modifier.weight(1f),
            )
            top.yukonga.miuix.kmp.basic.TextButton(
                text = "复制",
                onClick = {
                    runCatching {
                        val cm = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE)
                            as android.content.ClipboardManager
                        cm.setPrimaryClip(android.content.ClipData.newPlainText("code", code))
                    }
                },
                minHeight = 32.dp,
                minWidth = 56.dp,
                insideMargin = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
            )
        }
        SelectionContainer {
            Text(
                text = code,
                fontSize = 13.sp,
                lineHeight = 21.sp,
                fontFamily = FontFamily.Monospace,
                color = MiuixTheme.colorScheme.onSurface,
                modifier = Modifier.horizontalScroll(rememberScrollState()),
            )
        }
    }
}

@Composable
private fun PictureCard(src: String, alt: String) {
    val ctx = LocalContext.current
    val bitmap by produceState<ImageBitmap?>(initialValue = null, src) {
        value = withContext(Dispatchers.IO) { loadDocImage(ctx, src) }
    }
    val bmp = bitmap
    if (bmp != null) {
        Image(
            bitmap = bmp,
            contentDescription = alt.ifEmpty { null },
            modifier = Modifier.fillMaxWidth(),
        )
    } else {
        Text(
            text = if (alt.isNotEmpty()) "图片：$alt" else "图片：$src",
            fontSize = 12.sp,
            color = MiuixTheme.colorScheme.onSurfaceVariantActions,
            fontStyle = FontStyle.Italic,
        )
    }
}

/** 文档图片：私有目录 → APK 内置 → 在线兜底 */
private fun loadDocImage(ctx: android.content.Context, src: String): ImageBitmap? {
    if (src.isBlank()) return null
    val data = DocData(ctx)
    val rel = src.substringBefore('?').removePrefix("./")
    val candidates = ArrayList<String>()
    if (rel.startsWith("assets/docimg/")) candidates.add(rel.removePrefix("assets/docimg/"))
    if (rel.startsWith("_images/")) candidates.add(rel.removePrefix("_images/"))
    candidates.add(rel.substringAfterLast('/'))
    for (c in candidates) {
        val bytes = data.readImage(c) ?: data.assetImage(c)
        if (bytes != null) return decode(bytes)
    }
    if (rel.startsWith("http")) {
        val bytes = try {
            val conn = URL(rel).openConnection() as HttpURLConnection
            conn.connectTimeout = 8000
            conn.readTimeout = 12000
            conn.setRequestProperty("User-Agent", RenPyDocApp.UA)
            conn.inputStream.use { it.readBytes() }
        } catch (e: Exception) { null }
        if (bytes != null) return decode(bytes)
    }
    return null
}

private fun decode(bytes: ByteArray): ImageBitmap? = try {
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
} catch (e: Exception) {
    null
}
