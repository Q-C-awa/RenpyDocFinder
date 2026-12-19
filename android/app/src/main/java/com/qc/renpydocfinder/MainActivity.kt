package com.qc.renpydocfinder

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import top.yukonga.miuix.kmp.basic.BasicComponent
import top.yukonga.miuix.kmp.basic.Button
import top.yukonga.miuix.kmp.basic.Card
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.IconButton
import top.yukonga.miuix.kmp.basic.LinearProgressIndicator
import top.yukonga.miuix.kmp.basic.Scaffold
import top.yukonga.miuix.kmp.basic.SmallTitle
import top.yukonga.miuix.kmp.basic.Switch
import top.yukonga.miuix.kmp.basic.TabRow
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.basic.TextButton
import top.yukonga.miuix.kmp.basic.TextField
import top.yukonga.miuix.kmp.basic.TopAppBar
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import top.yukonga.miuix.kmp.theme.MiuixTheme
import top.yukonga.miuix.kmp.theme.darkColorScheme
import top.yukonga.miuix.kmp.theme.lightColorScheme

private enum class Screen { Home, Search, Doc }

/**
 * 手机版：Jetpack Compose + Miuix（MIUI / HyperOS 原生组件）的纯原生界面。
 * 文档数据与电脑版同一套（data 目录下的 js），搜索用 SearchEngine（电脑版算法的 Kotlin 移植），
 * 正文用 HtmlBlocks 解析后以原生组件渲染，没有任何网页。
 */
class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        RenPyDocApp.init(applicationContext)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        run {
            window.statusBarColor = android.graphics.Color.TRANSPARENT
            window.navigationBarColor = android.graphics.Color.TRANSPARENT
        }
        setContent {
            val app = remember { AppState(this) }
            val dark = app.dark
            MiuixTheme(colors = if (dark) darkColorScheme() else lightColorScheme()) {
                LaunchedEffect(Unit) { app.start() }
                LaunchedEffect(dark) { applySystemBars(dark) }
                AppScreen(app)
            }
        }
    }

    private fun applySystemBars(dark: Boolean) {
        try {
            WindowInsetsControllerCompat(window, window.decorView).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        } catch (e: Exception) { /* ignore */ }
    }
}

@Composable
private fun AppScreen(app: AppState) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val colors = MiuixTheme.colorScheme

    var screen by remember { mutableStateOf(Screen.Home) }
    var drawer by remember { mutableStateOf(false) }
    var settings by remember { mutableStateOf(false) }
    var showUpdate by remember { mutableStateOf(false) }
    var collapsed by remember { mutableStateOf(setOf<String>()) }
    val host = remember { UpdateHost(ctx) }
    val listState = rememberLazyListState()
    val searchField = rememberTextFieldState(app.query)

    /* 页面数据加载完成后：如果 URL/状态里要求过跳到某页，这里统一由点击动作触发 */

    BackHandler(enabled = screen != Screen.Home || drawer || settings || showUpdate) {
        when {
            showUpdate -> { if (!app.updateBusy) showUpdate = false }
            settings -> settings = false
            drawer -> drawer = false
            screen == Screen.Doc -> {
                app.closePage()
                screen = if (app.query.isNotBlank() && app.outcome != null) Screen.Search else Screen.Home
            }
            screen == Screen.Search -> { screen = Screen.Home; app.closePage() }
        }
    }

    /* 更新进度桥：JS 侧的 Android.updateProgress / updateDone 回调到主线程 */
    LaunchedEffect(host) {
        host.bind(
            onProgress = { pct, label -> app.updatePct = pct; app.updateStage = label },
            onDone = { ok, msg ->
                if (ok) {
                    scope.launch { app.finishUpdate(); showUpdate = false; app.toast = "文档已更新" }
                } else {
                    app.failUpdate(if (msg.isBlank()) "更新失败" else msg)
                }
            },
        )
    }

    fun openSlug(slug: String) {
        scope.launch {
            app.openPage(slug)
            screen = Screen.Doc
            drawer = false
            listState.scrollToItem(0)
        }
    }

    Scaffold(
        containerColor = colors.surface,
        topBar = {
            TopAppBar(
                expandable = false,
                title = when (screen) {
                    Screen.Home -> "Ren'Py 文档查询"
                    Screen.Search -> "搜索"
                    Screen.Doc -> app.current?.title ?: "文档"
                },
                subtitle = if (screen == Screen.Home) app.docInfoLine() else "",
                navigationIcon = {
                    IconButton(onClick = {
                        when (screen) {
                            Screen.Home -> drawer = !drawer
                            Screen.Search -> { screen = Screen.Home; app.closePage() }
                            Screen.Doc -> {
                                app.closePage()
                                screen = if (app.query.isNotBlank() && app.outcome != null) Screen.Search else Screen.Home
                            }
                        }
                    }) {
                        Icon(
                            imageVector = if (screen == Screen.Home) AppIcons.Menu else AppIcons.Back,
                            contentDescription = if (screen == Screen.Home) "目录" else "返回",
                        )
                    }
                },
                actions = {
                    IconButton(onClick = { app.toggleTheme() }) {
                        Icon(
                            imageVector = if (app.dark) AppIcons.Sun else AppIcons.Moon,
                            contentDescription = "切换深浅色",
                        )
                    }
                    if (screen == Screen.Home) {
                        IconButton(onClick = { settings = true }) {
                            Icon(imageVector = AppIcons.Refresh, contentDescription = "设置与更新")
                        }
                    }
                },
            )
        },
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            when {
                app.loading -> LoadingPane(app.stage)
                app.error != null -> ErrorPane(app.error ?: "") { scope.launch { app.loadLanguage(app.lang, first = true) } }
                screen == Screen.Home -> HomePane(
                    app = app,
                    collapsed = collapsed,
                    onToggleGroup = { cap ->
                        collapsed = if (collapsed.contains(cap)) collapsed - cap else collapsed + cap
                    },
                    onOpenSlug = { slug -> openSlug(slug) },
                    onSearch = { screen = Screen.Search },
                    onOpenSettings = { settings = true },
                    onLang = { l ->
                        scope.launch {
                            app.switchLang(l)
                            app.loadLanguage(l)
                            if (app.query.isNotBlank()) app.runSearch(app.query)
                        }
                    },
                )
                screen == Screen.Search -> SearchPane(
                    app = app,
                    field = searchField,
                    onOpenSlug = { slug -> openSlug(slug) },
                    onLang = { l -> scope.launch { app.switchLang(l); app.loadLanguage(l) ; app.runSearch(app.query) } },
                )
                else -> DocPane(app = app, listState = listState, onOpenSlug = { slug -> openSlug(slug) })
            }

            /* 搜索框的输入监听（放在这里保证只在搜索页有） */
            if (screen == Screen.Search) {
                LaunchedEffect(searchField) {
                    snapshotFlow { searchField.text.toString() }.collectLatest { q ->
                        delay(220)
                        app.runSearch(q)
                    }
                }
            }
        }
    }

    /* 侧边目录抽屉 */
    AnimatedVisibility(visible = drawer, enter = fadeIn(), exit = fadeOut()) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.35f))
                .clickable(onClick = { drawer = false })
        )
    }
    AnimatedVisibility(
        visible = drawer,
        enter = slideInHorizontally(initialOffsetX = { -it }),
        exit = slideOutHorizontally(targetOffsetX = { -it }),
    ) {
        Box(
            modifier = Modifier
                .width(300.dp)
                .fillMaxHeight()
                .background(colors.surface)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                )
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                Text(
                    text = "文档目录",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 42.dp, bottom = 8.dp),
                )
                TabRow(
                    tabs = listOf(app.meta?.zhLabel ?: "中文翻译", app.meta?.enLabel ?: "英文原版"),
                    selectedTabIndex = if (app.lang == "en") 1 else 0,
                    onTabSelected = { i ->
                        val l = if (i == 1) "en" else "zh"
                        if (l != app.lang) {
                            scope.launch {
                                searchField.edit { replace(0, length, "") }
                                app.switchLang(l)
                                app.loadLanguage(l)
                            }
                        }
                    },
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
                NavList(app = app, collapsed = collapsed, onToggleGroup = { cap ->
                    collapsed = if (collapsed.contains(cap)) collapsed - cap else collapsed + cap
                }, onOpenSlug = { slug -> openSlug(slug) })
            }
        }
    }

    /* 设置 / 更新对话框 */
    if (settings) {
        SettingsDialog(
            app = app,
            onClose = { settings = false },
            onCheck = { scope.launch { app.checkUpdate(); showUpdate = true; settings = false } },
            onSync = {
                settings = false
                showUpdate = true
                startSync(app, host)
            },
            onLang = { l ->
                scope.launch {
                    app.switchLang(l)
                    app.loadLanguage(l)
                }
            },
            onResetBundled = {
                scope.launch {
                    val ok = RenPyDocApp.store.resetToBundled(appVersionStamp(ctx).toString())
                    app.toast = if (ok) "已恢复 APK 内置文档" else "恢复失败"
                    if (ok) app.finishUpdate()
                }
            },
        )
    }

    if (showUpdate) {
        UpdateDialog(
            app = app,
            onClose = { if (!app.updateBusy) showUpdate = false },
            onSync = { startSync(app, host) },
            canSync = app.updateInfo != null || app.updateRunning,
        )
    }

    /* 提示条 */
    val toastText = app.toast
    if (toastText != null) {
        LaunchedEffect(toastText) {
            delay(2400)
            app.toast = null
        }
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
            Text(
                text = toastText,
                color = colors.onPrimary,
                fontSize = 14.sp,
                modifier = Modifier
                    .padding(bottom = 90.dp)
                    .background(colors.primary, RoundedCornerShape(999.dp))
                    .padding(horizontal = 18.dp, vertical = 10.dp),
            )
        }
    }
}

private fun appVersionStamp(ctx: android.content.Context): Long = try {
    val info = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
    if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
} catch (e: Exception) {
    0L
}

private fun startSync(app: AppState, host: UpdateHost) {
    app.beginUpdate()
    host.sync(app.syncPayload())
}

/* ---------------- 首页 ---------------- */

@Composable
private fun HomePane(
    app: AppState,
    collapsed: Set<String>,
    onToggleGroup: (String) -> Unit,
    onOpenSlug: (String) -> Unit,
    onSearch: () -> Unit,
    onOpenSettings: () -> Unit,
    onLang: (String) -> Unit,
) {
    val colors = MiuixTheme.colorScheme
    LazyColumn(modifier = Modifier.fillMaxSize()) {
        item {
            Card(modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
                Text(text = "Ren'Py 文档查询", fontSize = 22.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(4.dp))
                Text(
                    text = app.docInfoLine(),
                    fontSize = 13.sp,
                    color = colors.onSurfaceVariantSummary,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = "数据来源：" + app.dataSourceLabel(),
                    fontSize = 13.sp,
                    color = colors.onSurfaceVariantSummary,
                )
                if (app.diag.isNotBlank()) {
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = app.diag,
                        fontSize = 11.sp,
                        color = colors.onSurfaceVariantActions,
                    )
                }
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(onClick = onSearch, modifier = Modifier.weight(1f)) {
                        Text(text = "搜索文档")
                    }
                    TextButton(text = "设置与更新", onClick = onOpenSettings, modifier = Modifier.weight(1f))
                }
            }
        }
        item {
            TabRow(
                tabs = listOf(app.meta?.zhLabel ?: "中文翻译", app.meta?.enLabel ?: "英文原版"),
                selectedTabIndex = if (app.lang == "en") 1 else 0,
                onTabSelected = { i -> onLang(if (i == 1) "en" else "zh") },
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
        }
        if (app.homeBlocks.isNotEmpty()) {
            item {
                Card(modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
                    DocBlocks(blocks = app.homeBlocks, onLink = { url ->
                        val slug = url.substringBefore('#').removeSuffix(".html")
                        if (url.startsWith("http")) {
                            // 交给系统浏览器
                        } else if (slug.isNotEmpty()) {
                            onOpenSlug(if (slug.startsWith("PAGE:")) slug.removePrefix("PAGE:") else slug)
                        }
                    })
                }
            }
        }
        item { SmallTitle(text = "文档目录", insideMargin = PaddingValues(start = 20.dp, top = 6.dp, bottom = 6.dp)) }
        docNav(app, collapsed, onToggleGroup, onOpenSlug)
    }
}

/** 文档目录列表（首页与侧边抽屉共用） */
private fun androidx.compose.foundation.lazy.LazyListScope.docNav(
    app: AppState,
    collapsed: Set<String>,
    onToggleGroup: (String) -> Unit,
    onOpenSlug: (String) -> Unit,
) {
    val groups = app.meta?.nav(app.lang) ?: emptyList()
    groups.forEach { group ->
        item(key = "g:" + group.caption) {
            BasicComponent(
                title = group.caption,
                summary = if (collapsed.contains(group.caption)) group.items.size.toString() + " 项（已折叠）" else "",
                endActions = {
                    Icon(
                        imageVector = if (collapsed.contains(group.caption)) AppIcons.ChevronRight else AppIcons.ExpandMore,
                        contentDescription = null,
                    )
                },
                onClick = { onToggleGroup(group.caption) },
            )
        }
        if (!collapsed.contains(group.caption)) {
            items(group.items, key = { "i:" + group.caption + ":" + it.slug }) { item ->
                val active = app.current?.slug == item.slug
                BasicComponent(
                    title = item.title,
                    titleColor = top.yukonga.miuix.kmp.basic.BasicComponentDefaults.titleColor(
                        color = if (active) MiuixTheme.colorScheme.primary else MiuixTheme.colorScheme.onSurface,
                    ),
                    summary = if (!app.hasPage(item.slug)) "暂无本语言版本" else null,
                    endActions = { Icon(imageVector = AppIcons.ChevronRight, contentDescription = null) },
                    onClick = { onOpenSlug(item.slug) },
                )
            }
        }
    }
}

/* ---------------- 搜索 ---------------- */

@Composable
private fun SearchPane(
    app: AppState,
    field: TextFieldState,
    onOpenSlug: (String) -> Unit,
    onLang: (String) -> Unit,
) {
    val colors = MiuixTheme.colorScheme
    Column(modifier = Modifier.fillMaxSize()) {
        TextField(
            state = field,
            label = "搜索函数 / 变量 / 标签 / 正文",
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
        )
        val out = app.outcome
        val listState = rememberLazyListState()
        LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
            if (out == null) {
                item {
                    Text(
                        text = "输入关键词开始搜索（支持中英文、模糊匹配，多个词用空格）",
                        fontSize = 13.sp,
                        color = colors.onSurfaceVariantSummary,
                        modifier = Modifier.padding(20.dp),
                    )
                }
            } else {
                item {
                    Text(
                        text = "共 " + (out.terms.size + out.pages.size) + " 条结果 · " + out.millis + " ms",
                        fontSize = 13.sp,
                        color = colors.onSurfaceVariantSummary,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
                    )
                }
                if (out.terms.isNotEmpty()) {
                    item { SmallTitle(text = "API 词条", insideMargin = PaddingValues(start = 20.dp, top = 6.dp, bottom = 4.dp)) }
                    items(out.terms.take(60), key = { "t:" + it.entry.pi + ":" + it.entry.term.name }) { hit ->
                        BasicComponent(
                            title = hit.entry.term.name,
                            summary = hit.entry.page.title + " · " + kindLabel(hit.entry.term.kind),
                            endActions = { Icon(imageVector = AppIcons.ChevronRight, contentDescription = null) },
                            onClick = { onOpenSlug(hit.entry.page.slug) },
                        )
                    }
                }
                if (out.pages.isNotEmpty()) {
                    item { SmallTitle(text = "正文", insideMargin = PaddingValues(start = 20.dp, top = 10.dp, bottom = 4.dp)) }
                    items(out.pages.take(60), key = { "p:" + it.page.lang + ":" + it.page.slug }) { hit ->
                        val sec = hit.sections.firstOrNull()
                        val snip = app.snippets[hit.page.slug + "|" + (sec?.section?.id ?: "")]
                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 5.dp),
                            insideMargin = PaddingValues(14.dp),
                        ) {
                            Text(text = hit.page.title, fontSize = 16.sp, fontWeight = FontWeight.Medium)
                            if (sec != null && sec.section.title.isNotBlank()) {
                                Spacer(Modifier.height(2.dp))
                                Text(
                                    text = sec.section.title,
                                    fontSize = 13.sp,
                                    color = colors.primary,
                                )
                            }
                            if (snip != null) {
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    text = highlight(snip.text, snip.spans, colors.primary),
                                    fontSize = 13.5.sp,
                                    lineHeight = 21.sp,
                                    color = colors.onSurfaceVariantSummary,
                                )
                            }
                        }
                    }
                }
                if (out.terms.isEmpty() && out.pages.isEmpty()) {
                    item {
                        Text(
                            text = "没有匹配的条目，换个关键词试试（支持拼音首字母外的模糊匹配：少打几个字母也能找到）",
                            fontSize = 13.sp,
                            color = colors.onSurfaceVariantSummary,
                            modifier = Modifier.padding(20.dp),
                        )
                    }
                }
            }
        }
    }
}

private fun kindLabel(kind: String): String = when (kind) {
    "function" -> "函数"
    "class" -> "类"
    "method" -> "方法"
    "attribute" -> "属性"
    "property" -> "特性"
    "var" -> "变量"
    "label" -> "标签"
    "define" -> "定义"
    "data" -> "数据"
    "exception" -> "异常"
    "enum" -> "枚举"
    else -> "词条"
}

private fun highlight(text: String, spans: List<SearchEngine.Span>, color: Color): AnnotatedString =
    buildAnnotatedString {
        var pos = 0
        val sorted = spans.sortedBy { it.start }
        for (sp in sorted) {
            val s = sp.start.coerceIn(0, text.length)
            val e = sp.end.coerceIn(0, text.length)
            if (s < pos) continue
            if (s > pos) append(text.substring(pos, s))
            if (e > s) {
                withStyle(SpanStyle(color = color, fontWeight = FontWeight.Bold)) {
                    append(text.substring(s, e))
                }
            }
            pos = e
        }
        if (pos < text.length) append(text.substring(pos))
    }

/* ---------------- 文档页 ---------------- */

@Composable
private fun DocPane(
    app: AppState,
    listState: androidx.compose.foundation.lazy.LazyListState,
    onOpenSlug: (String) -> Unit,
) {
    val colors = MiuixTheme.colorScheme
    val page = app.current
    if (page == null) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text(text = "未选择文档", color = colors.onSurfaceVariantSummary)
        }
        return
    }
    LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
        if (page.sections.isNotEmpty()) {
            item {
                val scope = rememberCoroutineScope()
                TabRow(
                    tabs = page.sections.take(16).map { if (it.title.isBlank()) it.id else it.title },
                    selectedTabIndex = 0,
                    onTabSelected = { i ->
                        val sec = page.sections.getOrNull(i)
                        if (sec != null) {
                            val idx = app.currentBlocks.indexOfFirst { b ->
                                b is Block.Heading && b.html.contains("id=\"" + sec.id + "\"")
                            }
                            if (idx >= 0) scope.launch { listState.animateScrollToItem(idx + 1) }
                        }
                    },
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
        }
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 18.dp, vertical = 4.dp)
            ) {
                if (app.pageLoading) {
                    Text(text = "正在载入正文…", fontSize = 14.sp, color = colors.onSurfaceVariantSummary)
                } else {
                    DocBlocks(blocks = app.currentBlocks, onLink = { url ->
                        if (url.startsWith("#")) {
                            // 页内锚点：暂不处理
                        } else if (url.startsWith("PAGE:")) {
                            onOpenSlug(url.removePrefix("PAGE:").substringBefore('<'))
                        } else if (url.startsWith("http")) {
                            // 外链交给系统浏览器（DocBlocks 里已处理）
                        } else {
                            val slug = url.substringBefore('#').removeSuffix(".html")
                            if (slug.isNotEmpty()) onOpenSlug(slug)
                        }
                    })
                }
                Spacer(Modifier.height(28.dp))
            }
        }
    }
}

/* ---------------- 对话框 ---------------- */

@Composable
private fun SettingsDialog(
    app: AppState,
    onLang: (String) -> Unit,
    onClose: () -> Unit,
    onCheck: () -> Unit,
    onSync: () -> Unit,
    onResetBundled: () -> Unit,
) {
    val colors = MiuixTheme.colorScheme
    OverlayDialog(
        show = true,
        title = "设置与更新",
        summary = app.docInfoLine(),
        onDismissRequest = onClose,
        renderInRootScaffold = false,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 22.dp, vertical = 4.dp),
        ) {
            TabRow(
                tabs = listOf(app.meta?.zhLabel ?: "中文翻译", app.meta?.enLabel ?: "英文原版"),
                selectedTabIndex = if (app.lang == "en") 1 else 0,
                onTabSelected = { i ->
                    val l = if (i == 1) "en" else "zh"
                    if (l != app.lang) onLang(l)
                },
                modifier = Modifier.padding(bottom = 10.dp),
            )
            BasicComponent(
                title = "深色模式",
                summary = "跟随系统或手动切换",
                endActions = {
                    Switch(checked = app.dark, onCheckedChange = { app.toggleTheme() })
                },
            )
            BasicComponent(
                title = "数据来源",
                summary = app.dataSourceLabel() + " · 生成于 " + (app.meta?.generated ?: "—"),
            )
            BasicComponent(
                title = "检查文档更新",
                summary = app.updateCheckError ?: (app.updateInfo?.let { info ->
                    "中文：" + info.zhDate.take(19) + "　英文：v" + info.enVersion
                } ?: "对比 Gitee 中文仓库与 renpy.org 版本"),
                onClick = onCheck,
            )
            BasicComponent(
                title = "立即同步最新文档",
                summary = if (app.updateBusy) app.updateStage else "下载文档源 → 重建索引 → 写入 App 私有目录",
                onClick = onSync,
                enabled = !app.updateBusy,
            )
            if (app.updateBusy) {
                LinearProgressIndicator(
                    progress = { app.updatePct / 100f },
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                )
            }
            BasicComponent(
                title = "恢复 APK 内置文档",
                summary = "丢弃应用内更新过的文档",
                onClick = onResetBundled,
            )
            Text(
                text = "作者 QC · 文档来源：Gitee 中文翻译 / renpy.org 官方英文文档",
                fontSize = 12.sp,
                color = colors.onSurfaceVariantActions,
                modifier = Modifier.padding(top = 12.dp, bottom = 14.dp),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                Button(onClick = onClose) { Text(text = "关闭") }
            }
        }
    }
}

@Composable
private fun UpdateDialog(
    app: AppState,
    onClose: () -> Unit,
    onSync: () -> Unit,
    canSync: Boolean,
) {
    val colors = MiuixTheme.colorScheme
    val info = app.updateInfo
    OverlayDialog(
        show = true,
        title = if (app.updateBusy) "正在更新文档" else "检测到文档更新",
        summary = if (app.updateBusy) app.updateStage else "是否立即同步最新文档？",
        onDismissRequest = onClose,
        renderInRootScaffold = false,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 22.dp, vertical = 4.dp),
        ) {
            if (app.updateBusy) {
                LinearProgressIndicator(
                    progress = { app.updatePct / 100f },
                    modifier = Modifier.padding(vertical = 8.dp),
                )
                Text(
                    text = app.updatePct.toString() + "% · " + app.updateStage,
                    fontSize = 13.sp,
                    color = colors.onSurfaceVariantSummary,
                )
            } else if (info != null) {
                Text(
                    text = "中文翻译：" + (if (info.zhDate.isBlank()) "无更新" else info.zhDate.take(19)) + "\n英文官方：v" + info.enVersion,
                    fontSize = 14.sp,
                    lineHeight = 22.sp,
                )
            } else {
                Text(
                    text = app.updateCheckError ?: "已是最新版本",
                    fontSize = 14.sp,
                    color = colors.onSurfaceVariantSummary,
                )
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 18.dp, bottom = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                TextButton(text = "关闭", onClick = onClose, modifier = Modifier.weight(1f), enabled = !app.updateBusy)
                if (canSync && !app.updateBusy) {
                    Button(onClick = onSync, modifier = Modifier.weight(1f)) { Text(text = "立即同步") }
                }
            }
        }
    }
}

@Composable
private fun LoadingPane(stage: String) {
    val colors = MiuixTheme.colorScheme
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
            top.yukonga.miuix.kmp.basic.InfiniteProgressIndicator(color = colors.primary, size = 40.dp)
            Text(text = stage, fontSize = 14.sp, color = colors.onSurfaceVariantSummary)
        }
    }
}

@Composable
private fun ErrorPane(message: String, onRetry: () -> Unit) {
    val colors = MiuixTheme.colorScheme
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(text = message, fontSize = 14.sp, color = colors.onSurfaceVariantSummary)
            Button(onClick = onRetry) { Text(text = "重试") }
        }
    }
}

@Composable
private fun NavList(
    app: AppState,
    collapsed: Set<String>,
    onToggleGroup: (String) -> Unit,
    onOpenSlug: (String) -> Unit,
) {
    LazyColumn(modifier = Modifier.fillMaxSize()) {
        docNav(app, collapsed, onToggleGroup, onOpenSlug)
    }
}
