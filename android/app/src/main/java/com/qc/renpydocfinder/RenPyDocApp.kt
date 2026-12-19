package com.qc.renpydocfinder

import android.content.Context

/** 全局单例：文档数据 + 偏好设置 */
object RenPyDocApp {
    const val UA = "RenPyDoc-Finder/1.0"

    lateinit var data: DocData
        private set
    lateinit var prefs: Prefs
        private set
    lateinit var store: DocStore
        private set

    fun init(ctx: Context) {
        if (::data.isInitialized) return
        val app = ctx.applicationContext
        data = DocData(app)
        prefs = Prefs(app)
        store = DocStore(app)
    }
}
