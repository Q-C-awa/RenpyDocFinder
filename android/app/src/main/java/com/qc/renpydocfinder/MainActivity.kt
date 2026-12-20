package com.qc.renpydocfinder

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import top.yukonga.miuix.kmp.basic.Button
import top.yukonga.miuix.kmp.basic.InfiniteProgressIndicator
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.basic.TextButton
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import top.yukonga.miuix.kmp.theme.MiuixTheme
import top.yukonga.miuix.kmp.theme.darkColorScheme
import top.yukonga.miuix.kmp.theme.lightColorScheme

/** WebView 显示文档，Compose 负责加载页、崩溃提示和系统栏配色。 */
class MainActivity : ComponentActivity() {

    private lateinit var shell: WebShell

    private var loading by mutableStateOf(true)
    private var darkTheme by mutableStateOf(false)
    private var crashText by mutableStateOf<String?>(null)
    private var stage by mutableStateOf("正在准备文档…")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        /* 系统栏透明，网页根据实际尺寸留出边距。 */
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        run {
            window.statusBarColor = android.graphics.Color.TRANSPARENT
            window.navigationBarColor = android.graphics.Color.TRANSPARENT
        }

        shell = WebShell(
            ctx = this,
            onPageStarted = { loading = true },
            onPageFinished = { loading = false },
            onThemeDark = { dark ->
                darkTheme = dark
                applySystemBarIcons(dark)
            },
            onCrashLog = { text -> crashText = text },
        )
        shell.installCrashHandler()

        /* 将系统栏尺寸传给网页。 */
        ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            shell.pushInsets(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        val crash = shell.takeCrashLog()

        setContent {
            MiuixTheme(
                colors = if (darkTheme) darkColorScheme() else lightColorScheme(),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(MiuixTheme.colorScheme.surface),
                ) {
                    /* 文档页面 */
                    AndroidView(
                        factory = { context -> shell.buildWebView(context) },
                        modifier = Modifier.fillMaxSize(),
                    )

                    /* 加载页 */
                    AnimatedVisibility(
                        visible = loading,
                        enter = fadeIn(tween(220)),
                        exit = fadeOut(tween(260)),
                    ) {
                        LoadingPane(stage)
                    }
                }

                /* 崩溃日志 */
                val crashContent = crashText ?: crash
                if (crashContent != null) {
                    CrashDialog(text = crashContent) { crashText = null }
                }

                /* 网页未处理返回键时才退出应用。 */
                BackHandler {
                    shell.handleBack { handled -> if (!handled) finish() }
                }
            }
        }

        shell.applyWebBackground(false)
        applySystemBarIcons(false)
        shell.start()
    }

    override fun onDestroy() {
        shell.destroy()
        super.onDestroy()
    }

    /** 浅色主题使用深色系统栏图标。 */
    private fun applySystemBarIcons(dark: Boolean) {
        try {
            WindowInsetsControllerCompat(window, window.decorView).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        } catch (e: Exception) { /* ignore */ }
    }
}

/** 文档加载页 */
@Composable
private fun LoadingPane(stage: String) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.surface),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            InfiniteProgressIndicator(
                color = MiuixTheme.colorScheme.primary,
                size = 42.dp,
            )
            Text(
                text = stage,
                fontSize = 14.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                textAlign = TextAlign.Center,
            )
            Text(
                text = "首次启动会把内置文档释放到应用私有目录",
                fontSize = 12.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantActions,
                textAlign = TextAlign.Center,
            )
        }
    }
}

/** 崩溃日志对话框 */
@Composable
private fun CrashDialog(text: String, onClose: () -> Unit) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    OverlayDialog(
        show = true,
        title = "上次运行发生错误",
        summary = "已记录崩溃信息，可复制后反馈",
        onDismissRequest = onClose,
        renderInRootScaffold = false,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp, vertical = 4.dp),
        ) {
            Text(
                text = text.takeLast(1800),
                fontSize = 13.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 240.dp)
                    .verticalScroll(rememberScrollState()),
            )
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 18.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(
                    text = if (copied) "已复制" else "复制",
                    onClick = {
                        try {
                            val cm = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE)
                                as android.content.ClipboardManager
                            cm.setPrimaryClip(
                                android.content.ClipData.newPlainText("crash", text.takeLast(1800))
                            )
                            copied = true
                        } catch (e: Exception) { /* 复制失败不影响关闭 */ }
                    },
                    modifier = Modifier.weight(1f),
                )
                Button(
                    onClick = onClose,
                    modifier = Modifier.weight(1f),
                ) {
                    Text(text = "知道了")
                }
            }
        }
    }
}