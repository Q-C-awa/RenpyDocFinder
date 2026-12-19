/* RenpyDoc 手机版文档更新引擎（在电脑版 app.js 之后执行）
 *
 * 以前的手机版把文档数据打包在 APK 里，更新文档要重新打包；现在改成：
 *   1) 启动时 Kotlin 侧把 APK 内置文档释放到私有目录 /files/docs/current/
 *   2) 网页里的 data/*.js 一律从私有目录读（Kotlin 的 webHandler 负责）
 *   3) 更新时在这里下载最新文档源、用 build/core.js 现场重建索引、
 *      再通过 Bridge 写进私有目录并整体替换，刷新页面即生效
 *
 * 这个文件覆盖 window.renpyDocUpdate.syncDocs，电脑版 app.js 的更新对话框逻辑完全不用改。
 */
(function () {
  'use strict'

  if (typeof Android === 'undefined') return   /* 不是手机壳（比如 PC 版）就不接管 */

  var ZH_RAW = 'https://gitee.com/kurororo666/Renpydoc-ranslate/raw/master/source/'
  var EN_BASE = 'https://www.renpy.org/doc/html/'
  var CHUNK_BYTES = 1400000

  /* ---------------- 桥接：token 化的异步调用 ---------------- */
  var myPending = {}
  var seq = 0
  var origBridgeResult = window.__rpdBridgeResult

  window.__rpdBridgeResult = function (token, ok, payload) {
    var p = myPending[token]
    if (p) {
      delete myPending[token]
      if (ok) p.resolve(payload)
      else p.reject(new Error(payload || '调用失败'))
      return
    }
    if (typeof origBridgeResult === 'function') origBridgeResult(token, ok, payload)
  }

  function fetchText(url) {
    return new Promise(function (resolve, reject) {
      var token = 'f' + (++seq) + '_' + Date.now()
      myPending[token] = { resolve: resolve, reject: reject }
      try { Android.fetchText(token, url) } catch (e) {
        delete myPending[token]
        reject(e)
      }
    })
  }

  function progress(pct, label) {
    if (typeof window.__rpdProgress === 'function') {
      try { window.__rpdProgress(pct, label) } catch (e) { /* ignore */ }
    }
  }

  /* ---------------- core.js 按需加载 ---------------- */
  var coreLoading = null
  function ensureCore() {
    if (window.RPDCore) return Promise.resolve(window.RPDCore)
    if (coreLoading) return coreLoading
    coreLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script')
      s.src = 'core.js'
      s.onload = function () {
        if (window.RPDCore) resolve(window.RPDCore)
        else reject(new Error('core.js 未导出 RPDCore'))
      }
      s.onerror = function () { coreLoading = null; reject(new Error('core.js 加载失败')) }
      document.head.appendChild(s)
    })
    return coreLoading
  }

  /* ---------------- 小工具 ---------------- */
  function runPool(items, limit, fn) {
    var index = 0
    var workers = []
    function worker() {
      if (index >= items.length) return Promise.resolve()
      var item = items[index++]
      return Promise.resolve(fn(item)).catch(function () {}).then(worker)
    }
    for (var i = 0; i < Math.min(limit, items.length); i++) workers.push(worker())
    return Promise.all(workers)
  }

  function navSlugs(lang) {
    var out = []
    var meta = window.RPD_META
    if (!meta || !meta.nav || !meta.nav[lang]) return out
    var groups = meta.nav[lang].groups || []
    for (var i = 0; i < groups.length; i++) {
      var items = groups[i].items || []
      for (var j = 0; j < items.length; j++) if (items[j] && items[j].slug) out.push(items[j].slug)
    }
    return out
  }

  function baseName(name) { return String(name).split('/').pop() }

  /* ---------------- 重建数据（对齐 build/build.mjs） ---------------- */
  function buildFiles(texts) {
    var C = window.RPDCore
    var zhSlugs = Object.keys(texts.zh).sort()
    var enSlugs = Object.keys(texts.en).sort()

    /* 中文跨文件 :ref: 需要先收集 label -> 页面 */
    var labelMap = {}
    zhSlugs.forEach(function (slug) {
      var raw = texts.zh[slug] || ''
      var re = /^\.\. _([\w-]+):\s*$/gm
      var m
      while ((m = re.exec(raw))) labelMap[m[1]] = slug
    })

    var zhFiles = zhSlugs.map(function (slug) {
      return { name: slug, len: (texts.zh[slug] || '').length }
    })

    var zhPages = zhSlugs.map(function (slug) {
      var raw = texts.zh[slug] || ''
      C.setZhLinkContext(labelMap, slug)
      var page = C.parseZh(raw, slug)
      page.source = 'renpy_cn/source/' + slug + '.rst'
      return page
    })
    C.setZhLinkContext(null, '')

    var enPages = enSlugs.map(function (slug) {
      var raw = texts.en[slug] || ''
      var page = C.parseEn(raw, slug)
      page.source = 'renpy_en/' + slug + '.html'
      return page
    })
    zhPages.sort(function (a, b) { return a.slug.localeCompare(b.slug) })
    enPages.sort(function (a, b) { return a.slug.localeCompare(b.slug) })

    var enVersion = ''
    var enNav = []
    if (texts.en['index']) {
      enVersion = C.enVersionFromHtml(texts.en['index'])
      enNav = C.parseEnNav(texts.en['index'])
    }
    var zhNav = { groups: [], extras: [] }
    if (texts.zh['index']) {
      try { zhNav = C.parseZhNav(texts.zh['index']) } catch (e) { /* 保持空目录 */ }
    }

    /* 英文 API 词条并入中文索引，中文界面也能直接搜英文名 */
    var enBySlug = {}
    enPages.forEach(function (p) { enBySlug[p.slug] = p })
    zhPages.forEach(function (zp) {
      var ep = enBySlug[zp.slug]
      if (!ep || !ep.terms || !zp.terms) return
      var seen = {}
      zp.terms.forEach(function (t) { seen[String(t.name).toLowerCase()] = 1 })
      ep.terms.forEach(function (et) {
        var key = String(et.name).toLowerCase()
        if (seen[key]) return
        zp.terms.push({ id: et.id, name: et.name, kind: et.kind, alias: true })
        seen[key] = 1
      })
    })

    var zhVersion = C.zhVersionFromFiles(zhFiles)
    var indexZh = C.makeIndexChunks('zh', zhPages, CHUNK_BYTES)
    var indexEn = C.makeIndexChunks('en', enPages, CHUNK_BYTES)
    var pagesZh = C.makePageChunks('zh', zhPages, CHUNK_BYTES)
    var pagesEn = C.makePageChunks('en', enPages, CHUNK_BYTES)

    var metaObj = {
      appVersion: '1.0.0',
      generated: new Date().toISOString(),
      generator: 'RenPyDoc core (android)',
      docZh: {
        label: '中文翻译',
        sourceUrl: 'https://gitee.com/kurororo666/Renpydoc-ranslate',
        sourcePath: 'renpy_cn/source',
        version: zhVersion,
        pages: zhPages.length
      },
      docEn: {
        label: '英文原版',
        sourceUrl: 'https://www.renpy.org/doc/html/',
        sourcePath: 'renpy_en',
        version: enVersion,
        pages: enPages.length
      },
      update: {
        giteeRepo: 'kurororo666/Renpydoc-ranslate',
        giteeBranch: 'master',
        giteeApi: 'https://gitee.com/api/v5/repos/kurororo666/Renpydoc-ranslate/commits?per_page=1',
        enIndexUrl: 'https://www.renpy.org/doc/html/index.html',
        enDocsUrl: 'https://www.renpy.org/doc/html/'
      },
      nav: { zh: zhNav, en: { groups: enNav, extras: [] } },
      chunks: {
        zh: indexZh.map(function (f) { return f.name }),
        en: indexEn.map(function (f) { return f.name })
      },
      pages: {
        zh: pagesZh.map(function (f) { return f.name }),
        en: pagesEn.map(function (f) { return f.name })
      }
    }

    var out = []
    indexZh.concat(indexEn, pagesZh, pagesEn).forEach(function (f) {
      out.push({ name: baseName(f.name), content: f.content })
    })
    out.push({
      name: 'meta.js',
      content: 'window.RPD_META = JSON.parse(' + JSON.stringify(JSON.stringify(metaObj)) + ');\n'
    })
    return { files: out, meta: metaObj }
  }

  /* ---------------- 主流程：下载 -> 重建 -> 写入私有目录 ---------------- */
  var syncing = false
  function sync(payload) {
    if (syncing) return Promise.resolve({ ok: false, message: '已有更新任务在进行中' })
    syncing = true
    return ensureCore().then(function () {
      var zhSlugs = (payload && payload.zh && payload.zh.length) ? payload.zh : navSlugs('zh')
      var enSlugs = (payload && payload.en && payload.en.length) ? payload.en : navSlugs('en')
      var jobs = []
      zhSlugs.forEach(function (slug) { jobs.push({ lang: 'zh', slug: slug, url: ZH_RAW + slug + '.rst' }) })
      enSlugs.forEach(function (slug) { jobs.push({ lang: 'en', slug: slug, url: EN_BASE + slug + '.html' }) })
      if (!jobs.length) throw new Error('没有可下载的文档清单')

      progress(2, '连接文档源…')
      var texts = { zh: {}, en: {} }
      var done = 0
      var failed = 0

      return runPool(jobs, 4, function (job) {
        return fetchText(job.url).then(function (text) {
          if (!text || text.length < 32) throw new Error('内容为空')
          texts[job.lang][job.slug] = text
          done++
          progress(3 + (done / jobs.length) * 60, '下载文档 ' + done + '/' + jobs.length)
        }).catch(function () {
          failed++
          if (done + failed >= jobs.length) progress(3 + (done / jobs.length) * 60, '下载文档 ' + done + '/' + jobs.length)
        })
      }).then(function () {
        if (!done) throw new Error('下载失败，请检查网络后重试')
        progress(70, '解析并重建索引…')
        var built = buildFiles(texts)
        var files = built.files
        progress(84, '写入 App 私有目录…')
        if (!Android.beginUpdate()) throw new Error('无法写入 App 私有目录')
        for (var i = 0; i < files.length; i++) {
          if (!Android.writeDocFile(files[i].name, files[i].content)) {
            Android.abortUpdate()
            throw new Error('写入失败：' + files[i].name)
          }
          progress(84 + ((i + 1) / files.length) * 14, '写入本地数据 ' + (i + 1) + '/' + files.length)
        }
        progress(99, '切换为新文档…')
        if (!Android.commitUpdate()) {
          Android.abortUpdate()
          throw new Error('切换文档失败')
        }
        progress(100, '完成')
        return {
          ok: true,
          reload: true,
          downloaded: done,
          failed: failed,
          zhPages: built.meta.docZh.pages,
          enPages: built.meta.docEn.pages,
          zhVersion: built.meta.docZh.version,
          enVersion: built.meta.docEn.version
        }
      })
    }).catch(function (err) {
      try { Android.abortUpdate() } catch (e) { /* ignore */ }
      return { ok: false, message: String(err && err.message ? err.message : err) }
    }).then(function (res) {
      syncing = false
      return res
    })
  }

  function docsInfo() {
    try { return JSON.parse(Android.docsInfo()) } catch (e) { return {} }
  }

  function reset() {
    var ok = false
    try { ok = Android.resetDocs() } catch (e) { ok = false }
    if (ok) setTimeout(function () { location.reload() }, 200)
    return ok
  }

  window.RPDDocs = { sync: sync, info: docsInfo, reset: reset }

  /* 接管电脑版 app.js 的同步入口：对话框、进度条、刷新逻辑都不用改 */
  if (window.renpyDocUpdate) {
    window.renpyDocUpdate.syncDocs = function (payload) { return sync(payload) }
    window.renpyDocUpdate.docsInfo = docsInfo
    window.renpyDocUpdate.resetDocs = reset
  }
})()
