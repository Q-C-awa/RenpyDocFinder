package com.qc.renpydocfinder

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** 自带的一套矢量图标（不额外引图标库，24×24 视口，Material 线性图标造型） */
object AppIcons {
    private fun icon(name: String, vararg paths: String): ImageVector {
        val builder = ImageVector.Builder(
            name = name,
            defaultWidth = 24.dp,
            defaultHeight = 24.dp,
            viewportWidth = 24f,
            viewportHeight = 24f,
        )
        paths.forEach { d -> builder.addPath(pathData = addPathNodes(d), fill = SolidColor(Color.Black)) }
        return builder.build()
    }

    val Search: ImageVector by lazy {
        icon(
            "search",
            "M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z",
        )
    }
    val Back: ImageVector by lazy {
        icon("back", "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z")
    }
    val Menu: ImageVector by lazy {
        icon("menu", "M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z")
    }
    val Refresh: ImageVector by lazy {
        icon(
            "refresh",
            "M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-8 8s3.58 8 8 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
        )
    }
    val Copy: ImageVector by lazy {
        icon(
            "copy",
            "M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z",
        )
    }
    /** 月亮：浅色模式下点它切深色 */
    val Moon: ImageVector by lazy {
        icon(
            "moon",
            "M12 3c-4.97 0-9 4.03-9 9s4.03 9 9 9 9-4.03 9-9c0-.46-.04-.92-.1-1.36-.98 1.37-2.58 2.26-4.4 2.26-2.98 0-5.4-2.42-5.4-5.4 0-1.81.89-3.42 2.26-4.4-.44-.06-.9-.1-1.36-.1z",
        )
    }
    /** 太阳：深色模式下点它切浅色 */
    val Sun: ImageVector by lazy {
        icon(
            "sun",
            "M12 8.5L15.5 12 12 15.5 8.5 12z",
            "M11 1h2v4h-2zM11 19h2v4h-2zM1 11h4v2H1zM19 11h4v2h-4z",
            "M4.2 5.6l1.4-1.4 2.8 2.8-1.4 1.4zM15.6 17l1.4-1.4 2.8 2.8-1.4 1.4zM18.4 4.2l1.4 1.4-2.8 2.8-1.4-1.4zM5.6 17l1.4 1.4-2.8 2.8-1.4-1.4z",
        )
    }
    val ChevronRight: ImageVector by lazy {
        icon("chevron", "M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z")
    }
    val ExpandMore: ImageVector by lazy {
        icon("expand", "M16.59 8.59L12 13.17 7.41 8.59 6 10l6 6 6-6z")
    }
    val Close: ImageVector by lazy {
        icon("close", "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z")
    }
    val Doc: ImageVector by lazy {
        icon(
            "doc",
            "M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z",
        )
    }
}
