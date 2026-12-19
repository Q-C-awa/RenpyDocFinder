/* 应用内文档更新（隐藏 WebView 里执行，用户看不到界面）
 * 做法和电脑版的 build/update_docs.mjs + build/build.mjs 一致：
 *   下载文档源 → 用 core.js 解析 → 生成 data/*.js（meta + 索引分块 + 正文分块）
 *   → 通过 Bridge 写入 App 私有目录（files/docs/current/）。
 * 界面是纯原生 Compose，所以这里只负责“把数据更新好”，完成后通知原生层刷新。 */
(function () {
  'use strict'

  var ZH_RAW = 'https://gitee.com/kurororo666/Renpydoc-ranslate/raw/master/source/'
  var EN_BASE = 'https://www.renpy.org/doc/html/'
  var CHUNK_BYTES = 1400000

  var pending = {}
  var seq = 0

  window.__rpdBridgeResult = function (token, ok, payload) {
    var p = pending[token]
    if (!p) return
    delete pending[token]
    if (ok) p.resolve(payload)
    else p.reject(new Error(payload || '下载失败'))
  }

  function fetchText(url) {
    return new Promise(function (resolve, reject) {
      var token = 'u' + (++seq) + '_' + Date.now()
      pending[token] = { resolve: resolve, reject: reject }
      try {
        Android.fetchText(token, url)
      } catch (e) {
        delete pending[token]
        reject(e)
      }
    })
  }

  function progress(pct, label) {
    try { Android.updateProgress(Math.round(pct), String(label || '')) } catch (e) { /* ignore */ }
  }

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

  function baseName(name) { return String(name).split('/').pop() }

  function buildFiles(texts) {
    var C = window.RPDCore
    var zhSlugs = Object.keys(texts.zh).sort()
    var enSlugs = Object.keys(texts.en).sort()

    var labelMap = {}
    zhSlugs.forEach(function (slug) {
      var raw = texts.zh[slug] || ''
      var re = /^\.\. _([\w-]+):\s*$/gm
      var m
      while ((m = re.exec(raw))) labelMap[m[1]] = slug
    })

    var zhFiles = zhSlugs.map(function (slug) { return { name: slug, len: (texts.zh[slug] || '').length } })

    var zhPages = zhSlugs.map(function (slug) {
      C.setZhLinkContext(labelMap, slug)
      var page = C.parseZh(texts.zh[slug] || '', slug)
      page.source = 'renpy_cn/source/' + slug + '.rst'
      return page
    })
    C.setZhLinkContext(null, '')

    var enPages = enSlugs.map(function (slug) {
      var page = C.parseEn(texts.en[slug] || '', slug)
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
      content: 'window.RPD_META = JSON.parse(' + JSON.stringify(JSON.stringify(metaObj)) + ');' + String.fromCharCode(10)
    })
    return out
  }

  window.rpdSync = function (payloadJson) {
    var payload = {}
    try { payload = JSON.parse(payloadJson || '{}') } catch (e) { payload = {} }
    var zhSlugs = payload.zh || []
    var enSlugs = payload.en || []
    var jobs = []
    zhSlugs.forEach(function (s) { jobs.push({ lang: 'zh', slug: s, url: ZH_RAW + s + '.rst' }) })
    enSlugs.forEach(function (s) { jobs.push({ lang: 'en', slug: s, url: EN_BASE + s + '.html' }) })
    if (!jobs.length) {
      Android.updateDone(false, '没有可下载的文档清单')
      return
    }
    if (!window.RPDCore) {
      Android.updateDone(false, 'core.js 没加载成功')
      return
    }

    progress(2, '连接文档源…')
    var texts = { zh: {}, en: {} }
    var done = 0
    var failed = 0

    runPool(jobs, 4, function (job) {
      return fetchText(job.url).then(function (text) {
        if (!text || text.length < 32) throw new Error('内容为空')
        texts[job.lang][job.slug] = text
        done++
        progress(3 + (done / jobs.length) * 60, '下载文档 ' + done + '/' + jobs.length)
      }).catch(function () {
        failed++
      })
    }).then(function () {
      if (!done) {
        Android.updateDone(false, '下载失败，请检查网络后重试')
        return
      }
      progress(70, '解析文档并重建索引…')
      var files
      try {
        files = buildFiles(texts)
      } catch (e) {
        Android.updateDone(false, '重建索引失败：' + (e && e.message ? e.message : e))
        return
      }
      progress(84, '写入 App 私有目录…')
      if (!Android.beginUpdate()) {
        Android.updateDone(false, '无法写入 App 私有目录')
        return
      }
      for (var i = 0; i < files.length; i++) {
        if (!Android.writeDocFile(files[i].name, files[i].content)) {
          Android.abortUpdate()
          Android.updateDone(false, '写入失败：' + files[i].name)
          return
        }
        progress(84 + ((i + 1) / files.length) * 14, '写入本地数据 ' + (i + 1) + '/' + files.length)
      }
      progress(99, '切换为新文档…')
      if (!Android.commitUpdate()) {
        Android.abortUpdate()
        Android.updateDone(false, '切换文档失败')
        return
      }
      progress(100, '完成')
      Android.updateDone(true, '')
    })
  }
})()
