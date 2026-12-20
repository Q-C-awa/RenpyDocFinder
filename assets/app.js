/* 文档查询 */
(function () {
  'use strict'

  var META = (typeof window !== 'undefined' && window.RPD_META) || null
  var DEFAULT_META = META

  /* 状态 */
  var state = {
    lang: 'zh',
    theme: 'auto',
    data: { zh: null, en: null },
    idx: { zh: null, en: null },
    loadedChunks: { zh: {}, en: {} },
    loading: { zh: false, en: false },
    pagesLoaded: { zh: false, en: false },
    pagesLoading: { zh: null, en: null },
    metaRetry: { zh: false, en: false },   /* meta/分块不同步时只自愈一次，防止死循环 */
    pageMap: { zh: null, en: null },
    query: '',
    filter: 'all',
    results: null,
    selected: -1,
    mode: 'home',            /* home | page | results */
    baseMode: 'home',        /* 页面返回时的落点 */
    stack: [],               /* 页面栈 [{slug,lang,anchor}] */
    current: null,           /* 当前页 {slug,lang} */
    lastTokens: [],
    dataBase: ''
  }

  var store = {
    get: function (k, d) {
      try { var v = localStorage.getItem('rpd.' + k); return v === null ? d : v } catch (e) { return d }
    },
    set: function (k, v) {
      try { localStorage.setItem('rpd.' + k, v) } catch (e) { /* ignore */ }
    }
  }

  /* 工具 */
  function $(sel) { return document.querySelector(sel) }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  }
  function debounce(fn, ms) {
    var t = null
    return function () {
      var args = arguments
      if (t) clearTimeout(t)
      t = setTimeout(function () { fn.apply(null, args) }, ms)
    }
  }
  function iconRef(name) {
    return '<svg><use href="#i-' + name + '"></use></svg>'
  }
  function toast(html, ms) {
    var sb = $('#snackbar')
    sb.innerHTML = html
    sb.classList.add('show')
    clearTimeout(toast._t)
    toast._t = setTimeout(function () { sb.classList.remove('show') }, ms || 3600)
  }
  /* 找不到图标文件时用页面里的 SVG。 */
  function resolveBrandIcon() {
    var img = document.getElementById('brandIcon')
    var fb = document.getElementById('brandIconFallback')
    if (!img) return
    var cands = [
      'assets/ico/window-icon.png',
      'assets/ico/window-icon.gif',
      'assets/ico/window-icon.jpg',
      'assets/ico/window-icon.jpeg',
      'assets/ico/window-icon.ico',
      'assets/ico/window-icon.svg'
    ]
    var i = 0
    function tryNext() {
      if (i >= cands.length) {
        img.style.display = 'none'
        if (fb) fb.style.display = 'block'
        return
      }
      var src = cands[i++]
      var probe = new Image()
      probe.onload = function () {
        img.src = src
        img.style.display = 'block'
        if (fb) fb.style.display = 'none'
      }
      probe.onerror = tryNext
      probe.src = src
    }
    tryNext()
  }

  // 横向缩放会把进度条两端的圆角压扁。
  function paintProgress(element, value) {
    var remaining = 100 - Math.min(100, Math.max(0, value))
    element.style.clipPath = 'inset(0 ' + remaining + '% 0 0 round 999px)'
  }

  var syncInProgress = false
  function setProgress(on, pct) {
    if (syncInProgress) return
    var pb = $('#progressBar')
    if (!on) { pb.classList.remove('on', 'syncing'); return }
    pb.classList.add('on')
    paintProgress(pb.querySelector('.progress-inner'), pct == null ? 8 : pct)
  }

  var CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

  function normalizeWs(s) { return String(s || '').replace(/\s+/g, ' ').trim() }

  function levenshtein(a, b) {
    if (a === b) return 0
    var m = a.length, n = b.length
    if (!m) return n
    if (!n) return m
    var prev = [], cur = []
    var i, j
    for (i = 0; i <= n; i++) prev[i] = i
    for (i = 1; i <= m; i++) {
      cur[0] = i
      for (j = 1; j <= n; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      }
      var tmp = prev; prev = cur; cur = tmp
    }
    return prev[n]
  }

  function trigramsOf(s) {
    var out = []
    for (var i = 0; i + 3 <= s.length; i++) out.push(s.slice(i, i + 3))
    return out
  }

  function subseqPositions(text, needle) {
    var pos = []
    var ti = 0
    for (var i = 0; i < text.length && ti < needle.length; i++) {
      if (text.charAt(i) === needle.charAt(ti)) { pos.push(i); ti++ }
    }
    return ti === needle.length ? pos : null
  }

  function regexEscape(s) { return s.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&') }

  /* DOM */
  var els = {
    topBar: $('#topBar'),
    searchInput: $('#searchInput'),
    searchClear: $('#searchClear'),
    langSeg: $('#langSeg'),
    btnTheme: $('#btnTheme'),
    btnUpdate: $('#btnUpdate'),
    updateBadge: $('#updateBadge'),
    btnMenu: $('#btnMenu'),
    brand: $('#brand'),
    sidebar: $('#sidebar'),
    sidebarNav: $('#sidebarNav'),
    sidebarCount: $('#sidebarCount'),
    scrim: $('#scrim'),
    viewHome: $('#viewHome'),
    viewResults: $('#viewResults'),
    filterChips: $('#filterChips'),
    resultsList: $('#resultsList'),
    resultsCount: $('#resultsCount'),
    emptyState: $('#emptyState'),
    viewPage: $('#viewPage'),
    scroller: $('#main'),
    pageBack: $('#pageBack'),
    pageTitle: $('#pageTitle'),
    pageToc: $('#pageToc'),
    pageBody: $('#pageBody'),
    topSource: $('#topSource'),
    statusEn: $('#statusEn'),
    statusUpdate: $('#statusUpdate')
  }

  /* 主题 */
  function applyTheme(theme) {
    var dark = false
    if (theme === 'dark') dark = true
    else if (theme === 'auto') dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
    state.theme = theme
    store.set('theme', theme)
  }
  var motionPreference = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false }
  function playMotion(node, frames, duration, delay) {
    if (!node || !node.animate || motionPreference.matches) return
    if (node._motion) node._motion.cancel()
    node._motion = node.animate(frames, {
      duration: duration, delay: delay || 0, fill: 'backwards', easing: 'cubic-bezier(.22,1,.36,1)'
    })
  }

  var themeTransition = null
  function toggleTheme() {
    var root = document.documentElement
    var next = state.theme === 'dark' || (state.theme === 'auto' && root.dataset.theme === 'dark') ? 'light' : 'dark'
    // 连续切换主题时，只执行最后一次回调。
    if (themeTransition) themeTransition.skipTransition()
    themeTransition = null
    state.theme = next
    function commit() {
      if (state.theme !== next) return
      root.classList.add('theme-snap')
      applyTheme(next)
      // 先让新配色生效，再恢复控件的过渡动画。
      void getComputedStyle(document.body).backgroundColor
      root.classList.remove('theme-snap')
    }
    function finish() {
      root.classList.remove('theme-reveal')
      root.style.removeProperty('--theme-origin')
      root.style.removeProperty('--theme-button-radius')
      root.style.removeProperty('--theme-radius')
      toast('已切换为' + (next === 'dark' ? '深色' : '浅色') + '主题')
    }
    if (motionPreference.matches || !document.startViewTransition || document.hidden) {
      commit()
      finish()
      return
    }
    var rect = els.btnTheme.getBoundingClientRect()
    var x = rect.left + rect.width / 2
    var y = rect.top + rect.height / 2
    var radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    root.style.setProperty('--theme-origin', x + 'px ' + y + 'px')
    root.style.setProperty('--theme-button-radius', Math.min(rect.width, rect.height) / 2 + 'px')
    root.style.setProperty('--theme-radius', Math.ceil(radius + 1) + 'px')
    root.classList.add('theme-reveal')
    var transition = document.startViewTransition(commit)
    themeTransition = transition
    transition.ready.catch(function () { /* 快速连切或窗口隐藏时快照可能被跳过 */ })
    transition.finished.then(function () {
      if (themeTransition !== transition) return
      themeTransition = null
      finish()
    })
  }

  /* 数据加载 */
  function loadLangData(lang, onProgress) {
    var data = state.data[lang]
    if (data) return Promise.resolve(data)
    if (state.loading[lang]) return state.loading[lang]
    if (!META || !META.chunks || !META.chunks[lang]) {
      return Promise.reject(new Error('no-meta'))
    }
    var list = META.chunks[lang]
    var globalName = 'RPD_' + lang.toUpperCase() + '_CHUNKS'
    window[globalName] = window[globalName] || []
    var done = 0
    var promise = new Promise(function (resolve, reject) {
      var remaining = list.length
      if (!remaining) { finishLoad(); return }
      list.forEach(function (name) {
        var key = name.split('/').pop()
        if (state.loadedChunks[lang][key]) { chunkDone(); return }
        var s = document.createElement('script')
        s.src = resolveDataUrl(name)
        s.onload = function () { state.loadedChunks[lang][key] = true; chunkDone() }
        s.onerror = function () {
          state.loading[lang] = null
          reject(new Error('chunk-load-failed:' + name))
        }
        document.head.appendChild(s)
      })
      function chunkDone() {
        done++
        if (onProgress) onProgress(done / list.length)
        if (done >= list.length) finishLoad()
      }
      function finishLoad() {
        var arr = window[globalName] || []
        var pages = [].concat.apply([], arr)
        /* 只有首页的正文随索引一起加载。 */
        for (var k = 0; k < pages.length; k++) {
          var pg = pages[k]
          pg.html = pg.homeHtml || pg.html || null
          delete pg.homeHtml
        }
        var pmap = Object.create(null)
        for (var m = 0; m < pages.length; m++) pmap[pages[m].slug] = pages[m]
        state.pageMap[lang] = pmap
        state.data[lang] = pages
        state.loading[lang] = null
        resolve(pages)
      }
    })
    state.loading[lang] = promise
    return promise
  }

  /* 内置索引带 data/ 前缀，更新后的路径已包含该目录。 */
  function resolveDataUrl(name) {
    if (!state.dataBase) return name
    return state.dataBase + String(name).replace(/^data\//, '')
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script')
      s.src = src
      s.onload = function () { resolve(null) }
      s.onerror = function () { reject(new Error('load-failed: ' + src)) }
      document.head.appendChild(s)
    })
  }

  /* 切换文档目录 */
  function reloadWithBase(base) {
    return loadScript(base + 'meta.js').then(function () {
      META = window.RPD_META
      META.__base = base
      state.dataBase = base
      state.data = { zh: null, en: null }
      state.idx = { zh: null, en: null }
      state.pageMap = { zh: null, en: null }
      state.loadedChunks = { zh: {}, en: {} }
      state.loading = { zh: false, en: false }
      state.pagesLoaded = { zh: false, en: false }
      state.pagesLoading = { zh: null, en: null }
      state.metaRetry = { zh: false, en: false }
      window.RPD_ZH_CHUNKS = []
      window.RPD_EN_CHUNKS = []
      window.RPD_ZH_PAGES = []
      window.RPD_EN_PAGES = []
      store.set('dataBase', base)
      return loadSyncIndexes().catch(function (err) {
        state.dataBase = ''
        store.set('dataBase', '')
        META = DEFAULT_META
        state.data = { zh: null, en: null }
        state.idx = { zh: null, en: null }
        state.loadedChunks = { zh: {}, en: {} }
        state.loading = { zh: false, en: false }
        window.RPD_ZH_CHUNKS = []
        window.RPD_EN_CHUNKS = []
        return ensureLang(state.lang).then(function () { throw err })
      })
    }).then(function () {
      renderSidebar()
      renderStatus()
      if (state.mode === 'page' && state.current) {
        openPage(state.current.slug, state.current.lang, null, false)
      } else if (state.mode === 'results' && state.query.trim()) {
        state.results = null
        runSearch()
      } else {
        renderHome()
      }
      toast('文档已同步更新完成')
    })
  }

  function allNavSlugs(lang) {
    var out = []
    var nav = (META && META.nav && META.nav[lang]) || {}
    var groups = Array.isArray(nav.groups) ? nav.groups.slice() : []
    var extras = Array.isArray(nav.extras) ? nav.extras : []
    if (extras.length) groups.push({ items: extras })
    groups.forEach(function (g) {
      var items = Array.isArray(g.items) ? g.items : []
      items.forEach(function (it) {
        if (it && it.slug && out.indexOf(it.slug) === -1) out.push(it.slug)
      })
    })
    if (out.indexOf('index') === -1) out.push('index')
    return out
  }

  // 侧栏没有列出所有页面，更新清单以两种语言的索引为准。
  function loadSyncIndexes() {
    return ensureLang('zh').then(function () { return ensureLang('en') })
  }

  function syncDocs() {
    var zhSlugs = (state.data.zh || []).map(function (x) { return x.slug })
    var enSlugs = (state.data.en || []).map(function (x) { return x.slug })
    if (!zhSlugs.length) zhSlugs = allNavSlugs('zh')
    if (!enSlugs.length) enSlugs = allNavSlugs('en')
    var payload = { zh: zhSlugs, en: enSlugs }
    if (window.renpyDocUpdate && typeof window.renpyDocUpdate.syncDocs === 'function') {
      return Promise.resolve(window.renpyDocUpdate.syncDocs(payload))
    }
    if (window.pywebview && window.pywebview.api && typeof window.pywebview.api.sync_docs === 'function') {
      return Promise.resolve(window.pywebview.api.sync_docs(payload))
    }
    return Promise.resolve({
      ok: false,
      reason: 'unsupported',
      message: '当前为浏览器模式，无法自动重建索引。请运行 build/update_docs.mjs 后再执行 node build/build.mjs，或使用桌面版（Electron / pywebview）。'
    })
  }

  /* 首次打开文档时加载正文 */
  function ensurePages(lang) {
    if (state.pagesLoaded[lang]) return Promise.resolve(state.data[lang])
    if (state.pagesLoading[lang]) return state.pagesLoading[lang]
    var list = (META && META.pages && META.pages[lang]) || []
    var globalName = 'RPD_' + lang.toUpperCase() + '_PAGES'
    window[globalName] = window[globalName] || []
    var promise = new Promise(function (resolve, reject) {
      if (!list.length) { merge(); return }
      var remaining = list.length
      list.forEach(function (name) {
        var s = document.createElement('script')
        s.src = resolveDataUrl(name)
        s.onload = function () { if (--remaining <= 0) merge() }
        s.onerror = function () {
          state.pagesLoading[lang] = null
          reject(new Error('pages-load-failed: ' + name))
        }
        document.head.appendChild(s)
      })
      function merge() {
        var arr = window[globalName] || []
        var map = state.pageMap[lang] || {}
        for (var i = 0; i < arr.length; i++) {
          var chunk = arr[i]
          for (var k = 0; k < chunk.length; k++) {
            var item = chunk[k]
            var pg = map[item.slug]
            if (pg) pg.html = item.html
          }
        }
        state.pagesLoaded[lang] = true
        state.pagesLoading[lang] = null
        resolve(state.data[lang])
      }
    })
    state.pagesLoading[lang] = promise
    return promise
  }

  /* 索引与正文版本不一致时，跳过缓存重读 meta.js。 */
  function refreshDataMeta() {
    var url = state.dataBase ? (state.dataBase + 'meta.js?r=' + Date.now()) : ('data/meta.js?r=' + Date.now())
    return loadScript(url).then(function () {
      var fresh = window.RPD_META
      if (fresh && fresh.pages) { META = fresh; return true }
      return false
    }).catch(function () { return false })
  }

  /* 分块加载完仍找不到正文时返回 false，否则打开页面会一直重试。 */
  function ensurePageHtml(page, lang) {
    if (page.html) return Promise.resolve(true)
    if (state.pagesLoaded[lang]) return Promise.resolve(false)
    return ensurePages(lang).then(function () {
      if (page.html) return true
      var metaHasPages = !!(META && META.pages && META.pages[lang])
      if (!metaHasPages && !state.metaRetry[lang]) {
        state.metaRetry[lang] = true
        return refreshDataMeta().then(function (ok) {
          if (!ok) return false
          state.pagesLoaded[lang] = false
          state.pagesLoading[lang] = null
          return ensurePages(lang).then(function () { return !!page.html })
        })
      }
      return false
    })
  }

  function pageHtmlMissing() {
    toast('这一页的正文不在当前索引数据里（索引只更新了一半）。请重新构建索引后再刷新。', 6500)
  }

  /* 空闲时建立搜索索引，提前搜索时直接建立。 */
  function ensureIndex(lang) {
    if (state.idx[lang]) return state.idx[lang]
    return buildIndex(lang)
  }

  var pendingIndex = { zh: null, en: null }
  function buildIndexWhenIdle(lang) {
    var pages = state.data[lang]
    if (!pages || state.idx[lang] || (pendingIndex[lang] && pendingIndex[lang].pages === pages)) return
    var job = pendingIndex[lang] = { pages: pages, cursor: indexPages(lang, pages) }
    function schedule() {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(step, { timeout: 150 })
      else setTimeout(step, 16)
    }
    function step(deadline) {
      if (pendingIndex[lang] !== job) return
      if (state.data[lang] !== pages) { pendingIndex[lang] = null; return }
      var end = performance.now() + 6
      do {
        if (job.cursor.next().done) { pendingIndex[lang] = null; return }
      } while (performance.now() < end && (!deadline || deadline.timeRemaining() > 1))
      schedule()
    }
    schedule()
  }

  function ensureLang(lang) {
    return loadLangData(lang, function (p) { setProgress(true, 10 + p * 80) })
      .then(function () { setProgress(false); return state.data[lang] })
      .catch(function (err) {
        setProgress(false)
        toast('数据加载失败：' + esc(err && err.message ? err.message : err), 6000)
        throw err
      })
  }

  /* 索引构建 */
  function buildIndex(lang) {
    var pages = state.data[lang]
    var job = pendingIndex[lang]
    pendingIndex[lang] = null
    /* 提前搜索时接着上次的位置建索引。 */
    var cursor = job && job.pages === pages ? job.cursor : indexPages(lang, pages)
    var result
    do { result = cursor.next() } while (!result.done)
    return result.value
  }

  function* indexPages(lang, pages) {
    var idx = {
      lang: lang,
      pages: pages,
      bySlug: Object.create(null),
      entries: [],
      terms: [],
      termByName: Object.create(null)
    }
    var pi, si, i, j
    for (pi = 0; pi < pages.length; pi++) {
      var p = pages[pi]
      idx.bySlug[p.slug] = p
      for (si = 0; si < (p.sections || []).length; si++) {
        var sec = p.sections[si]
        var secText = normalizeWs(sec.text || '')
        var fullText = normalizeWs((sec.title || '') + ' ' + secText + ' ' + (p.title || ''))
        var entry = {
          pi: pi, si: si,
          page: p, sec: sec,
          text: fullText,
          title: normalizeWs(sec.title || ''),
          pageTitle: normalizeWs(p.title || ''),
          cjk: '', bis: Object.create(null), words: [], wordSet: Object.create(null)
        }
        var t = fullText.toLowerCase()
        var cjk = ''
        for (i = 0; i < t.length; i++) {
          var ch = t.charAt(i)
          if (CJK_RE.test(ch)) cjk += ch
        }
        entry.cjk = cjk
        for (i = 0; i + 1 < cjk.length; i++) entry.bis[cjk.slice(i, i + 2)] = 1
        var wm = t.match(/[a-z0-9_$]+(?:\.[a-z0-9_$]+)*/g) || []
        for (i = 0; i < wm.length; i++) {
          var w = wm[i]
          if (entry.wordSet[w]) continue
          entry.wordSet[w] = 1
          entry.words.push(w)
          if (w.indexOf('.') === -1) continue
          var parts = w.split('.')
          for (j = 0; j < parts.length; j++) {
            if (parts[j] && parts[j] !== w && !entry.wordSet[parts[j]]) {
              entry.wordSet[parts[j]] = 1
              entry.words.push(parts[j])
            }
          }
        }
        idx.entries.push(entry)
        if ((si + 1) % 8 === 0) yield
      }
      for (i = 0; i < (p.terms || []).length; i++) {
        var tm = p.terms[i]
        var te = { pi: pi, page: p, term: tm, name: String(tm.name || ''), kind: tm.kind || 'api', alias: !!tm.alias }
        idx.terms.push(te)
        var key = te.name.toLowerCase()
        if (!Object.prototype.hasOwnProperty.call(idx.termByName, key)) idx.termByName[key] = te
      }
      yield
    }
    state.idx[lang] = idx
    return idx
  }

  /* 查询解析 */
  function makeToken(raw) {
    var norm = raw.toLowerCase()
    var cjk = CJK_RE.test(norm)
    var isPhrase = /\s/.test(norm.trim())
    var cjkChars = null
    if (cjk) {
      var buf = ''
      for (var i = 0; i < norm.length; i++) {
        var ch = norm.charAt(i)
        if (CJK_RE.test(ch)) buf += ch
      }
      cjkChars = buf
    }
    return { raw: raw, norm: norm, cjk: cjk, isPhrase: isPhrase, cjkChars: cjkChars }
  }

  function tokenizeQuery(q) {
    var tokens = []
    var re = /"([^"]+)"|'([^']+)'|\S+/g
    var m
    while ((m = re.exec(q))) {
      var raw = m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[0])
      if (raw) tokens.push(makeToken(raw))
    }
    return tokens
  }

  /* 匹配打分 */
  function countChar(s, c) {
    var n = 0
    for (var i = 0; i < s.length; i++) if (s.charAt(i) === c) n++
    return n
  }

  function wordRanges(text, word) {
    var ranges = []
    var idx = 0
    var lower = text.toLowerCase()
    var w = word.toLowerCase()
    while (idx < lower.length) {
      var pos = lower.indexOf(w, idx)
      if (pos === -1) break
      ranges.push([pos, pos + w.length])
      idx = pos + 1
    }
    return ranges
  }

  function tokenScoreEntry(entry, token) {
    if (token.isPhrase) {
      var lp = entry.text.toLowerCase().indexOf(token.norm)
      if (lp === -1) return null
      return { score: 90 - Math.min(lp, 60) * 0.25, ranges: [[lp, lp + token.norm.length]] }
    }
    if (token.cjk) {
      var cs = token.cjkChars
      if (!cs) return null
      if (cs.length === 1) {
        var cnt = countChar(entry.cjk, cs)
        if (!cnt) return null
        var p1 = entry.cjk.indexOf(cs)
        return { score: 26 + Math.min(cnt, 5) * 3, ranges: [[p1, p1 + 1]] }
      }
      var exact = entry.cjk.indexOf(cs)
      if (exact !== -1) {
        return { score: 100 - Math.min(exact, 60) * 0.3, ranges: [[exact, exact + cs.length]] }
      }
      var bigrams = []
      var i
      for (i = 0; i + 1 < cs.length; i++) bigrams.push(cs.slice(i, i + 2))
      var hit = 0
      for (i = 0; i < bigrams.length; i++) if (entry.bis[bigrams[i]]) hit++
      var cover = hit / bigrams.length
      var seq = subseqPositions(entry.cjk, cs)
      if (cover === 1 && seq) {
        var gap = seq[seq.length - 1] - seq[0] + 1
        var density = cs.length / gap
        var ranges = seq.map(function (p) { return [p, p + 1] })
        return { score: 52 + density * 28, ranges: ranges }
      }
      if (cover >= 0.5 && seq) {
        var ranges2 = seq.map(function (p) { return [p, p + 1] })
        return { score: 22 + cover * 30, ranges: ranges2 }
      }
      return null
    }
    /* latin */
    var name = token.norm
    if (!name) return null
    if (entry.wordSet[name]) return { score: 100, ranges: wordRanges(entry.text, name) }
    var w, i
    var bestPrefix = null
    for (w = 0; w < entry.words.length; w++) {
      var wd = entry.words[w]
      if (wd.length > name.length && wd.indexOf(name) === 0) {
        if (!bestPrefix || wd.length < bestPrefix.length) bestPrefix = wd
      }
    }
    if (bestPrefix) {
      return { score: 52 + Math.min(name.length / Math.max(bestPrefix.length, 1) * 22, 22), ranges: wordRanges(entry.text, bestPrefix) }
    }
    var bestSub = null
    for (w = 0; w < entry.words.length; w++) {
      var wd2 = entry.words[w]
      if (wd2.length > name.length && wd2.indexOf(name) !== -1) {
        if (!bestSub || wd2.length < bestSub.length) bestSub = wd2
      }
    }
    if (bestSub) return { score: 44, ranges: wordRanges(entry.text, bestSub) }
    /* 只计算候选词的三元组相似度。 */
    var tgrams = trigramsOf(name)
    var bestDice = 0, bestWord = null
    if (tgrams.length) {
      var tset = Object.create(null)
      for (i = 0; i < tgrams.length; i++) tset[tgrams[i]] = 1
      for (w = 0; w < entry.words.length; w++) {
        var wd3 = entry.words[w]
        if (Math.abs(wd3.length - name.length) > 3) continue
        var wtri = trigramsOf(wd3)
        if (!wtri.length) continue
        var common = 0
        var wset = Object.create(null)
        for (i = 0; i < wtri.length; i++) {
          if (!wset[wtri[i]]) { wset[wtri[i]] = 1; if (tset[wtri[i]]) common++ }
        }
        var wl = 0
        for (var k in wset) if (Object.prototype.hasOwnProperty.call(wset, k)) wl++
        var dice = (2 * common) / (tgrams.length + wl)
        if (dice > bestDice) { bestDice = dice; bestWord = wd3 }
      }
    }
    if (bestDice >= 0.55 && bestWord) {
      return { score: 20 + bestDice * 35, ranges: wordRanges(entry.text, bestWord) }
    }
    if (name.length >= 3) {
      var maxD = name.length >= 6 ? 2 : 1
      for (w = 0; w < entry.words.length; w++) {
        var wd4 = entry.words[w]
        if (Math.abs(wd4.length - name.length) <= maxD && levenshtein(wd4, name) <= maxD) {
          return { score: 18, ranges: wordRanges(entry.text, wd4) }
        }
      }
    }
    var parts = name.split(/(?=[A-Z])/)
    if (parts.length > 1) {
      var ok = true
      for (i = 0; i < parts.length; i++) {
        if (entry.text.toLowerCase().indexOf(parts[i].toLowerCase()) === -1) { ok = false; break }
      }
      if (ok) return { score: 40, ranges: [] }
    }
    return null
  }

  function tokenScoreTerm(te, token) {
    if (token.cjk || token.isPhrase) return null
    var n = te.name.toLowerCase()
    var q = token.norm
    if (!n || !q) return null
    if (n === q) return 150
    if (n.indexOf(q) === 0) return 78 + Math.min(q.length / Math.max(n.length, 1) * 22, 22)
    if (n.indexOf(q) !== -1) return 64
    var tgrams = trigramsOf(q)
    var ngrams = Object.create(null)
    var i
    var tri = trigramsOf(n)
    for (i = 0; i < tri.length; i++) ngrams[tri[i]] = 1
    if (tgrams.length && tri.length) {
      var common = 0
      for (i = 0; i < tgrams.length; i++) if (ngrams[tgrams[i]]) common++
      var dice = (2 * common) / (tgrams.length + tri.length)
      if (dice >= 0.6) return 30 + dice * 35
    }
    if (q.length >= 4 && levenshtein(n, q) <= 2) return 28
    return null
  }

  function titleBonus(entry, token) {
    var b = 0
    if (token.cjk && token.cjkChars) {
      var cs = token.cjkChars
      if (entry.title.indexOf(cs) !== -1) b += 20
      if (entry.pageTitle.indexOf(cs) !== -1) b += 32
    } else if (!token.isPhrase) {
      var q = token.norm
      var t1 = entry.title.toLowerCase()
      var t2 = entry.pageTitle.toLowerCase()
      if (t1.indexOf(q) !== -1) b += 20
      if (t2.indexOf(q) !== -1) b += 32
    }
    return b
  }

  function matchGroup(idx, tokens) {
    if (!tokens.length) return null
    var matched = null
    var t
    for (t = 0; t < tokens.length; t++) {
      var token = tokens[t]
      var cur = {}
      for (var e = 0; e < idx.entries.length; e++) {
        var entry = idx.entries[e]
        var r = tokenScoreEntry(entry, token)
        if (r) cur['e' + e] = { entry: entry, score: r.score, ranges: r.ranges }
      }
      if (!Object.keys(cur).length) return null
      if (matched === null) {
        matched = cur
      } else {
        var inter = {}
        for (var k in cur) {
          if (Object.prototype.hasOwnProperty.call(matched, k)) {
            inter[k] = {
              entry: cur[k].entry,
              score: matched[k].score + cur[k].score,
              ranges: matched[k].ranges.concat(cur[k].ranges)
            }
          }
        }
        matched = inter
        if (!Object.keys(matched).length) return null
      }
    }
    var out = []
    for (var k2 in matched) {
      if (!Object.prototype.hasOwnProperty.call(matched, k2)) continue
      var m2 = matched[k2]
      var bonus = 0
      for (t = 0; t < tokens.length; t++) bonus += titleBonus(m2.entry, tokens[t])
      out.push({ entry: m2.entry, score: m2.score + bonus, ranges: m2.ranges })
    }
    out.sort(function (a, b) { return b.score - a.score })
    return out
  }

  /* 搜索入口 */
  function search(q, lang) {
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
    var idx = state.idx[lang]
    if (!idx) return { termResults: [], pageResults: [], ms: 0 }
    q = q.trim()
    if (!q) return { termResults: [], pageResults: [], ms: 0 }

    var groups = q.split('|').map(function (g) { return g.trim() }).filter(Boolean)
    if (!groups.length) return { termResults: [], pageResults: [], ms: 0 }

    var groupTokens = groups.map(tokenizeQuery).filter(function (t) { return t.length })

    var merged = Object.create(null)
    var g
    for (g = 0; g < groupTokens.length; g++) {
      var gr = matchGroup(idx, groupTokens[g])
      if (!gr) continue
      for (var i = 0; i < gr.length; i++) {
        var item = gr[i]
        var id = 'e' + item.entry.pi + '_' + item.entry.si
        var prev = merged[id]
        if (!prev || item.score > prev.score) {
          merged[id] = { entry: item.entry, score: item.score, ranges: item.ranges }
        }
      }
    }

    var entries = []
    for (var k in merged) {
      if (Object.prototype.hasOwnProperty.call(merged, k)) entries.push(merged[k])
    }
    entries.sort(function (a, b) { return b.score - a.score })

    var termResults = []
    if (groupTokens.length === 1 && groupTokens[0].length === 1) {
      var token = groupTokens[0][0]
      var scored = []
      var exactTe = idx.termByName[token.norm]
      if (exactTe) {
        var exactScore = tokenScoreTerm(exactTe, token)
        if (exactScore) scored.push({ te: exactTe, score: exactScore })
      }
      for (var ti = 0; ti < idx.terms.length; ti++) {
        var te = idx.terms[ti]
        if (te.name.toLowerCase() === token.norm) continue
        var s = tokenScoreTerm(te, token)
        if (s) scored.push({ te: te, score: s })
      }
      scored.sort(function (a, b) { return b.score - a.score })
      scored = scored.slice(0, 40)
      for (i = 0; i < scored.length; i++) {
        termResults.push({ te: scored[i].te, score: scored[i].score, kind: scored[i].te.kind, alias: scored[i].te.alias })
      }
    }

    var pageMap = Object.create(null)
    for (i = 0; i < entries.length; i++) {
      var e = entries[i]
      var pi = e.entry.pi
      var rec = pageMap[pi]
      if (!rec) rec = pageMap[pi] = { page: e.entry.page, secs: [] }
      if (rec.secs.length < 3) {
        rec.secs.push({ sec: e.entry.sec, score: e.score, ranges: e.ranges })
      }
    }
    var pageResults = []
    for (var pk in pageMap) {
      if (!Object.prototype.hasOwnProperty.call(pageMap, pk)) continue
      var pr = pageMap[pk]
      pr.best = pr.secs[0] ? pr.secs[0].score : 0
      pageResults.push(pr)
    }
    pageResults.sort(function (a, b) { return b.best - a.best })
    pageResults = pageResults.slice(0, 70)

    var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
    return { termResults: termResults, pageResults: pageResults, ms: Math.max(1, Math.round(t1 - t0)) }
  }

  /* 代码高亮（Ren'Py / Python）与复制 */
  var PY_KW = 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' ')
  var RENPY_KW = ('define default init python early hide screen label menu return call jump if elif else while for in with at transform image style translate say window nvl centered extend voice scene show play queue stop pause pass and or not is from import as def class break continue try except finally raise global nonlocal lambda yield assert del on action contains use transclude block time true false textbutton imagebutton text key timer bar vbar hbox vbox grid fixed frame window viewport side drag draggable droppable drag_group imagemap hotspot hotbar ground insensitive mousearea null input button add has modal tag zorder variant predict roll_forward sensitive event music sound audio replaced replace behind onlayer layer end while').split(' ')
  var PY_BUILTIN = 'abs all any bin bool bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip self cls None True False'.split(' ')
  var RENPY_BUILTIN = ('renpy config store persistent gui Character DynamicCharacter Say Transform Sprite Movie ATL dissolve fade pixellate move ease easein easeout easeinleft easeinright easeintop easeinbottom easeoutleft easeoutright easeouttop easeoutbottom moveinleft moveinright moveintop moveinbottom moveoutleft moveoutright moveouttop moveoutbottom zoomin zoomout zoominout vpunch hpunch blinds squares wipeleft wiperight wipeup wipedown slideleft slideright slideup slidedown slideawayleft slideawayright slideawayup slideawaydown pushleft pushright pushup pushdown irisin irisout ImageDissolve AlphaDissolve CropMove PushMove ComposeTransition MultipleTransition DictTransitions notify screenshot quit restart fullscreen end_game error say input jump_out_of_context call_in_new_context invoke_in_new_context smoothstep linear None True False true false').split(' ')
  var RENPY_PROP = ('pos xpos ypos anchor xanchor yanchor align xalign yalign offset xoffset yoffset size xsize ysize area width height color text_color background padding margin spacing first_indent line_spacing xfill yfill fit xfit yfit min_width min_height xminimum yminimum xmaximum ymaximum minimum layout subtitle bold italic underline strikethrough font kerning size_group text_align layout_native line_overlap_split xcenter ycenter zoom rotate alpha additive nearest matrixcolor shader crop corner_radii foreground idle hover insensitive selected insensitive_child action activate_sound alternate style_text style_prefix focus_mask keyboard_focus tooltip scope at on if horizontal vertical xpadding ypadding first_spacing box_layout box_wrap box_wrap_spacing order_reverse child children adjust_spacing antialias black_color cursor debug drop_shadow hover_background hyperlink_functions idle_color insensitive_background justify language line_leading newline_indent outlines parent rest_indent ruby_style selected_color selected_background slow_abortable slow_cps slow_cps_multiplier text_y_fudge angle around crop_relative delay events rotate_pad subpixel tile xanchor xoffset warper start end who_color what_color cps ctc ctc_pause ctc_position who_prefix who_suffix what_prefix what_suffix window_background window_left_padding window_right_padding window_top_padding window_bottom_padding window_xpos window_ypos window_xanchor window_yanchor window_xalign window_yalign window_xfill window_yfill window_xsize window_ysize window_xminimum window_yminimum window_xmaximum window_ymaximum range value adjustment changed hovered unhovered fadein fadeout loop noloop').split(' ')
  var HL = { ready: false, pyKw: null, rpyKw: null, pyBuiltin: null, rpyBuiltin: null, prop: null, lblPrev: null }
  var LBL_PREV = 'label screen transform style translate with at behind onlayer as music sound audio call jump show scene hide image define default use'.split(' ')
  function hlSets() {
    if (HL.ready) return
    HL.ready = true
    function setOf(list) { var s = Object.create(null); for (var i = 0; i < list.length; i++) s[list[i]] = 1; return s }
    HL.pyKw = setOf(PY_KW)
    HL.rpyKw = setOf(RENPY_KW)
    HL.pyBuiltin = setOf(PY_BUILTIN)
    HL.rpyBuiltin = setOf(RENPY_BUILTIN)
    HL.prop = setOf(RENPY_PROP)
    HL.lblPrev = setOf(LBL_PREV)
  }
  function codeRegex() {
    // 先匹配完整字符串，颜色值里的 # 不是注释。
    return /#[^\n]*|(?:[rRuUbBfF]|[fFbB][rR]|[rR][fFbB])?(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|@[a-zA-Z_]\w*(?:\.\w+)*|\b0(?:[xX][\da-fA-F_]+|[bB][01_]+|[oO][0-7_]+)|(?:\b\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?[jJ]?|[A-Za-z_\u3400-\u9fff][\w\u3400-\u9fff]*|\*\*|\/\/|==|!=|<=|>=|->|:=|<<|>>|[-+*/%<>=!&|^~:@$]|[(){}\[\].,;]/g
  }

  function codeSpan(cls, text) {
    return cls ? '<span class="tok-' + cls + '">' + esc(text) + '</span>' : esc(text)
  }

  function stringSpan(text, python) {
    var formatted = /^[fr]*f[fr]*['"]/i.test(text)
    if (python && !formatted) return codeSpan('str', text)
    // [[ 和 {{ 是转义字符，不参与高亮。
    var re = formatted ? /\{\{|\}\}|\{[^{}\n]+\}/g : /\[\[|\{\{|\[[^\[\]\n]+\]|\{\/?[\w-]*(?:=[^{}\n]*)?\}/g
    var out = '', pos = 0, m
    while ((m = re.exec(text))) {
      var part = m[0]
      if (part === '[[' || part === '{{' || part === '}}') continue
      out += esc(text.slice(pos, m.index))
      out += codeSpan(formatted || part[0] === '[' ? 'interp' : 'tag', part)
      pos = re.lastIndex
    }
    return '<span class="tok-str">' + out + esc(text.slice(pos)) + '</span>'
  }

  function highlightCode(src, lang) {
    hlSets()
    var python = /^(?:py3?|pycon|python3?)$/i.test(lang)
    var re = codeRegex(), m, pos = 0, out = ''
    var lineEnd = -1, pyIndent = -1, isPy = python, previous = ''
    while ((m = re.exec(src))) {
      var token = m[0], ch = token[0], cls = '', start = m.index
      if (start >= lineEnd) {
        var lineStart = src.lastIndexOf('\n', start - 1) + 1
        lineEnd = src.indexOf('\n', start)
        if (lineEnd < 0) lineEnd = src.length
        var line = src.slice(lineStart, lineEnd)
        var indent = /^[ \t]*/.exec(line)[0].replace(/\t/g, '        ').length
        if (indent <= pyIndent && ch !== '#') pyIndent = -1
        isPy = python || pyIndent >= 0 || /^\s*\$/.test(line)
        if (!isPy && /^\s*(?:init(?:\s+[-+]?\d+)?\s+)?python(?:\s+(?:early|hide|in\s+[\w.]+))*\s*:/.test(line)) pyIndent = indent
        previous = ''
      }
      out += esc(src.slice(pos, start))
      if (ch === '#') cls = 'com'
      else if (/^[rRuUbBfF]{0,2}['"]/.test(token)) cls = 'str'
      else if (ch === '@' && token.length > 1) cls = 'dec'
      else if (/^(?:\d|\.\d)/.test(token)) cls = 'num'
      else if (ch === '$') cls = 'kw'
      else if (/^[A-Za-z_\u3400-\u9fff]/.test(token)) {
        var call = /^[ \t]*\(/.test(src.slice(re.lastIndex, re.lastIndex + 32))
        if (previous === 'def') cls = 'fn'
        else if (previous === 'class') cls = 'type'
        else if (previous === '.') cls = call ? 'fn' : 'prop'
        else if (/^(True|False|None|NotImplemented|Ellipsis)$/.test(token)) cls = 'const'
        else if (!isPy && /^(label|screen|transform|jump|use)$/.test(previous)) cls = 'lbl'
        else if (!isPy && HL.lblPrev[previous] && !HL.rpyKw[token] && !HL.rpyBuiltin[token]) cls = 'lbl'
        else if (!isPy && /^(parallel|repeat|choice|easein|easeout|linear|ease|function|block|contains|on|event|time)$/.test(token)) cls = 'atl'
        else if (HL.pyKw[token] || (!isPy && HL.rpyKw[token])) cls = 'kw'
        else if (!isPy && HL.prop[token]) cls = 'prop'
        else if (HL.pyBuiltin[token] || (!isPy && HL.rpyBuiltin[token]) || /^(renpy|config|persistent|store|gui)$/.test(token)) cls = 'builtin'
        else if (call) cls = /^[A-Z]/.test(token) ? 'type' : 'fn'
      } else cls = /^[(){}\[\].,;]$/.test(ch) ? 'punct' : 'op'
      out += cls === 'str' ? stringSpan(token, isPy) : codeSpan(cls, token)
      previous = token
      pos = re.lastIndex
    }
    return out + esc(src.slice(pos))
  }

  function copyText(text, msg) {
    var fallback = function () {
      try {
        var ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.left = '-9999px'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
        toast(msg || '已复制')
      } catch (e2) {
        toast('复制失败，请手动选择复制', 3000)
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(msg || '已复制') }, fallback)
    } else {
      fallback()
    }
  }

  function addCopyButton(pre, lang) {
    /* 复制按钮放在 pre 外面，横向滚动代码时按钮不动。 */
    var wrap = pre.parentNode
    if (!wrap || !wrap.classList || !wrap.classList.contains('code-wrap')) {
      wrap = document.createElement('div')
      wrap.className = 'code-wrap'
      if (pre.parentNode) pre.parentNode.insertBefore(wrap, pre)
      wrap.appendChild(pre)
    }
    if (wrap.querySelector('.code-copy')) return
    if (lang === 'renpy' || lang === 'python') {
      var badge = document.createElement('span')
      badge.className = 'code-lang'
      badge.textContent = lang === 'python' ? 'Python' : "Ren'Py"
      wrap.insertBefore(badge, pre)
    }
    var btn = document.createElement('button')
    btn.className = 'code-copy'
    btn.innerHTML = iconRef('copy')
    btn.title = '复制代码'
    btn.addEventListener('click', function (e) {
      e.stopPropagation()
      copyText(pre.textContent, '代码已复制')
    })
    wrap.appendChild(btn)
  }

  /* 部分 Python 示例没有单独标注语言。 */
  function guessCodeLang(code, declared) {
    declared = (declared || '').toLowerCase()
    if (/^(py|py3|python|python3|pycon)$/.test(declared)) return 'python'
    if (/^(text|none|plain)$/.test(declared)) return 'text'
    if (declared === 'rpy' || /^\s*(?:\$|python\b.*:)/m.test(code)) return 'renpy'
    var hasRenpy = /^[ \t]*(label|screen|define|default|image|transform|style|init|menu|call|jump|show|hide|scene|play|voice|with|at|say|window|nvl)[ \t:($]/m.test(code)
    if (!hasRenpy && /^[ \t]*(async def |def |class |import |from |try:|if __name__|#!.*python|print\(|>>> )/m.test(code)) return 'python'
    return 'renpy'
  }

  /* 文档插图 */
  var remoteImgBudget = 40
  function resolveDocImages(container) {
    var imgs = container.querySelectorAll('img[data-docimg]')
    imgs.forEach(function (img) {
      if (img.getAttribute('data-resolved') === '1') return
      img.setAttribute('data-resolved', '1')
      var key = img.getAttribute('data-docimg') || ''
      var isEn = key.indexOf('en/') === 0
      var rest = key.replace(/^(zh|en)\//, '')
      var base = rest.split('/').pop()
      var noOshs = rest.replace(/^oshs\/game\//, '')
      var cands = []
      if (isEn) {
        cands.push('assets/docimg/en/' + base)
        cands.push('docs_cache/en/' + base)
        cands.push('../renpy_en/_images/' + base)
        cands.push('../renpy_en/_images/' + rest)
        cands.push('assets/docimg/en/' + rest)
        cands.push('https://www.renpy.org/doc/html/_images/' + base)
      } else {
        cands.push('assets/docimg/zh/' + rest)
        cands.push('docs_cache/zh/source/' + rest)
        cands.push('../renpy_cn/source/' + rest)
        cands.push('assets/docimg/zh/' + noOshs)
        cands.push('docs_cache/zh/source/' + noOshs)
        cands.push('../renpy_cn/source/' + noOshs)
        /* 部分中文插图只在英文文档的 _images 里有。 */
        cands.push('assets/docimg/zh/' + base)
        cands.push('docs_cache/en/' + base)
        cands.push('assets/docimg/en/' + base)
        cands.push('../renpy_en/_images/' + base)
        /* 本地没有图片时再查在线资源。 */
        cands.push('https://www.renpy.org/doc/html/_images/' + base)
        cands.push('https://cdn.jsdelivr.net/gh/renpy/renpy@master/gui/game/' + noOshs)
        cands.push('https://raw.githubusercontent.com/renpy/renpy/master/gui/game/' + noOshs)
        cands.push('https://gitee.com/kurororo666/Renpydoc-ranslate/raw/master/source/' + rest)
        cands.push('https://gitee.com/kurororo666/Renpydoc-ranslate/raw/master/' + rest)
      }
      var w = img.getAttribute('data-width')
      if (w) {
        img.style.maxWidth = /^\d+$/.test(w) ? w + 'px' : w
      }
      cands = Array.from(new Set(cands))
      var idx = 0
      function tryNext() {
        if (!img.isConnected) return
        if (idx >= cands.length) {
          var ph = document.createElement('span')
          ph.className = 'doc-img-missing'
          ph.innerHTML = iconRef('description') + '<span>图片未随文档附带：<code>' + esc(rest) +
            '</code>（可联网更新文档后重试）</span>'
          if (img.parentNode) img.parentNode.replaceChild(ph, img)
          return
        }
        var src = cands[idx++]
        if (/^https?:/i.test(src)) {
          if (remoteImgBudget <= 0) { tryNext(); return }
          remoteImgBudget--
        }
        var probe = new Image()
        probe.onload = function () {
          img.src = src
          img.classList.add('doc-img-ok')
          img.tabIndex = 0
          img.setAttribute('role', 'button')
          img.setAttribute('aria-haspopup', 'dialog')
          img.setAttribute('aria-label', '查看大图' + (img.alt ? '：' + img.alt : ''))
        }
        probe.onerror = tryNext
        probe.src = src
      }
      tryNext()
    })
  }

  /* 文档插图和代码块 */
  function applyDocEnhance(container) {
    resolveDocImages(container)
    if (container._codeObserver) container._codeObserver.disconnect()
    var pres = container.querySelectorAll('pre')
    var observer = null
    if (pres.length > 8 && window.IntersectionObserver) {
      observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (item) {
          if (!item.isIntersecting) return
          observer.unobserve(item.target)
          if (item.target.isConnected) colorize(item.target)
        })
      }, { root: els.scroller, rootMargin: '700px 0px' })
    }
    container._codeObserver = observer
    function colorize(pre) {
      var lang = pre.dataset.codeLang
      if (lang !== 'text') pre.innerHTML = highlightCode(pre.textContent, lang)
      pre.dataset.hl = '1'
    }
    /* 先留好按钮和语言标签的位置，滚动到附近时只替换代码。 */
    pres.forEach(function (pre) {
      if (pre.dataset.hl === '1') return
      var lang = guessCodeLang(pre.textContent, pre.getAttribute('data-lang') || 'renpy')
      pre.dataset.codeLang = lang
      addCopyButton(pre, lang)
      if (observer) observer.observe(pre)
      else colorize(pre)
    })
    var codes = container.querySelectorAll('code')
    codes.forEach(function (c) {
      if (c.closest('pre, .result-card, a[href]') || c.querySelector('a[href]')) return
      c.classList.add('copyable')
      c.title = '点击复制'
    })
  }

  /* 高亮与摘要 */
  function collectRanges(text, tokens) {
    var ranges = []
    for (var t = 0; t < tokens.length; t++) {
      var token = tokens[t]
      if (token.cjk && token.cjkChars) {
        var cs = token.cjkChars
        if (cs.length === 1) {
          var idx0 = 0
          while (idx0 < text.length) {
            var p = text.indexOf(cs, idx0)
            if (p === -1) break
            ranges.push([p, p + 1])
            idx0 = p + 1
          }
        } else if (text.indexOf(cs) !== -1) {
          var idx2 = 0
          while (idx2 < text.length) {
            var p2 = text.indexOf(cs, idx2)
            if (p2 === -1) break
            ranges.push([p2, p2 + cs.length])
            idx2 = p2 + 1
          }
        } else {
          var seq = subseqPositions(text, cs)
          if (seq) {
            for (var s2 = 0; s2 < seq.length; s2++) ranges.push([seq[s2], seq[s2] + 1])
          }
        }
      } else if (!token.isPhrase) {
        var re = null
        try { re = new RegExp('\\b' + regexEscape(token.norm) + '\\b', 'gi') } catch (e) { re = null }
        var m, found = false
        if (re) {
          while ((m = re.exec(text))) { ranges.push([m.index, m.index + m[0].length]); found = true }
        }
        if (!found && token.norm) {
          var idx3 = 0
          var lower = text.toLowerCase()
          var q3 = token.norm.toLowerCase()
          while (idx3 < text.length) {
            var p3 = lower.indexOf(q3, idx3)
            if (p3 === -1) break
            ranges.push([p3, p3 + q3.length])
            idx3 = p3 + 1
          }
        }
      } else if (token.isPhrase) {
        var idx4 = 0
        var lower4 = text.toLowerCase()
        var q4 = token.norm.toLowerCase()
        while (idx4 < text.length) {
          var p4 = lower4.indexOf(q4, idx4)
          if (p4 === -1) break
          ranges.push([p4, p4 + q4.length])
          idx4 = p4 + 1
        }
      }
    }
    ranges.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1] })
    var merged = []
    for (var i = 0; i < ranges.length; i++) {
      var r = ranges[i]
      var lastM = merged[merged.length - 1]
      if (lastM && r[0] <= lastM[1] + 1) {
        if (r[1] > lastM[1]) lastM[1] = r[1]
      } else {
        merged.push([r[0], r[1]])
      }
    }
    return merged
  }

  function highlight(text, tokens) {
    var ranges = collectRanges(text, tokens)
    if (!ranges.length) return esc(text)
    var out = ''
    var pos = 0
    for (var i = 0; i < ranges.length; i++) {
      var r = ranges[i]
      if (r[0] < pos) continue
      out += esc(text.slice(pos, r[0])) + '<mark>' + esc(text.slice(r[0], r[1])) + '</mark>'
      pos = r[1]
    }
    out += esc(text.slice(pos))
    return out
  }

  function makeSnippet(text, tokens) {
    text = normalizeWs(text)
    var ranges = collectRanges(text, tokens)
    if (!ranges.length) {
      return esc(text.slice(0, 150)) + (text.length > 150 ? '…' : '')
    }
    var r0 = ranges[0]
    var start = Math.max(0, r0[0] - 34)
    var end = Math.min(text.length, Math.max(r0[1] + 80, start + 60))
    if (start > 0) {
      var sp = text.indexOf(' ', start)
      if (sp !== -1 && sp < r0[0]) start = sp + 1
    }
    if (end < text.length) {
      var sp2 = text.lastIndexOf(' ', end)
      if (sp2 !== -1 && sp2 > r0[1]) end = sp2
    }
    var win = text.slice(start, end)
    return (start > 0 ? '…' : '') + highlight(win, tokens) + (end < text.length ? '…' : '')
  }

  /* 结果渲染 */
  var KIND_LABEL = {
    function: '函数', class: '类', method: '方法', attribute: '属性', property: '属性',
    var: '变量', data: '数据', define: '定义', default: '默认值',
    label: '标签', exception: '异常', enum: '枚举', api: 'API',
    'transform-property': '变换特性', 'style-property': '样式特性', 'screen-property': '界面特性',
    'text-tag': '文本标签', envvar: '环境变量', option: '选项', describe: '说明'
  }
  var FILTERS = [
    { id: 'all', label: '全部' },
    { id: 'api', label: 'API 条目' },
    { id: 'var', label: '变量' },
    { id: 'label', label: '标签' },
    { id: 'text', label: '正文' }
  ]

  function groupOfKind(kind) {
    if (!kind) return 'api'
    if (kind === 'var' || kind === 'data' || kind === 'define' || kind === 'default' || kind === 'envvar' || kind === 'option') return 'var'
    if (kind === 'label') return 'label'
    if (kind === 'api' || kind === 'function' || kind === 'class' || kind === 'method' || kind === 'attribute' ||
        kind === 'property' || kind === 'exception' || kind === 'enum' ||
        kind === 'transform-property' || kind === 'style-property' || kind === 'screen-property' ||
        kind === 'text-tag' || kind === 'describe') return 'api'
    return 'text'
  }

  function renderFilterChips() {
    var html = ''
    for (var i = 0; i < FILTERS.length; i++) {
      var f = FILTERS[i]
      var active = state.filter === f.id
      html += '<button class="chip' + (active ? ' active' : '') + '" aria-pressed="' + active + '" data-filter="' + f.id + '">' + esc(f.label) + '</button>'
    }
    els.filterChips.innerHTML = html
    var slider = document.createElement('span')
    slider.className = 'filter-slider'
    els.filterChips.appendChild(slider)
    var selected = els.filterChips.querySelector('.active')
    els.filterChips.querySelectorAll('.chip').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b === selected) return
        var old = selected
        old.classList.remove('active')
        old.setAttribute('aria-pressed', 'false')
        selected = b
        b.classList.add('active')
        b.setAttribute('aria-pressed', 'true')
        state.filter = b.getAttribute('data-filter')
        if (state.query) renderResults(state.results, true)
        // 筛选项换行时不移动指示框。
        if (slider._motion) slider._motion.cancel()
        if (old.offsetTop !== b.offsetTop || !b.offsetWidth || motionPreference.matches || !slider.animate) return
        slider.style.left = b.offsetLeft + 'px'
        slider.style.top = b.offsetTop + 'px'
        slider.style.width = b.offsetWidth + 'px'
        slider.style.height = b.offsetHeight + 'px'
        playMotion(slider, [
          { opacity: 1, transform: 'translateX(' + (old.offsetLeft - b.offsetLeft) + 'px) scaleX(' + (old.offsetWidth / b.offsetWidth) + ')' },
          { opacity: 1, transform: 'none' }
        ], 240)
      })
    })
  }

  function showView(name) {
    cancelAnchorScroll()
    stopTocSlide()
    state.mode = name
    els.viewHome.hidden = name !== 'home'
    els.viewResults.hidden = name !== 'results'
    els.viewPage.hidden = name !== 'page'
    var onPage = name === 'page'
    els.topSource.disabled = !onPage
    els.topSource.title = onPage ? '打开当前页在线原文' : '打开当前页在线原文（请先打开一个文档页面）'
    if (els.scroller) els.scroller.scrollTop = 0
    else window.scrollTo(0, 0)
  }

  function renderResults(res, entering) {
    state.results = res || { termResults: [], pageResults: [], ms: 0 }
    var terms = state.results.termResults || []
    var pages = state.results.pageResults || []
    var shownTerms = terms.filter(function (t) {
      if (state.filter === 'all') return true
      return groupOfKind(t.kind) === state.filter
    })
    var shownPages = pages
    if (state.filter === 'api' || state.filter === 'var' || state.filter === 'label') shownPages = []

    var html = ''
    var total = shownTerms.length + shownPages.length

    var i
    for (i = 0; i < shownTerms.length; i++) {
      var tr = shownTerms[i]
      var kindLabel = KIND_LABEL[tr.kind] || 'API'
      var page = tr.te.page
      html += '<div class="result-card" tabindex="0" role="button" data-slug="' + esc(page.slug) + '" data-anchor="' + esc(tr.te.term.id || '') + '">'
      html += '<div class="result-head"><span class="kind-badge k-' + esc(tr.kind) + (tr.alias ? ' k-alias' : '') + '">' + esc(kindLabel) + (tr.alias ? ' · EN' : '') + '</span>'
      html += '<span class="result-title"><code>' + esc(tr.te.name) + '</code></span></div>'
      html += '<div class="result-bread">' + esc(page.title) + ' <span class="sep">›</span> <code>' + esc(tr.te.term.id || tr.te.name) + '</code></div>'
      html += '<div class="result-foot"><span>API 词条命中</span><span class="go">查看定义 ' + iconRef('chevron') + '</span></div>'
      html += '</div>'
    }

    for (i = 0; i < shownPages.length; i++) {
      var pr = shownPages[i]
      for (var s = 0; s < pr.secs.length; s++) {
        var secR = pr.secs[s]
        var snippet = makeSnippet(secR.sec.text || '', state.lastTokens || [])
        html += '<div class="result-card" tabindex="0" role="button" data-slug="' + esc(pr.page.slug) + '" data-anchor="' + esc(secR.sec.id || '') + '">'
        html += '<div class="result-head"><span class="kind-badge k-page">章节</span>'
        html += '<span class="result-title">' + esc(pr.page.title) + '</span></div>'
        html += '<div class="result-bread">' + esc(pr.page.title) + ' <span class="sep">›</span> ' + esc(secR.sec.title || '') + '</div>'
        html += '<div class="result-snippet">' + snippet + '</div>'
        html += '<div class="result-foot"><span>相关度 ' + Math.round(Math.min(99, secR.score)) + '</span><span class="go">查看 ' + iconRef('chevron') + '</span></div>'
        html += '</div>'
      }
    }

    els.resultsList.innerHTML = html
    // 连续输入时不重复播放结果动画。
    if (entering) {
      var cards = els.resultsList.children
      for (var j = 0; j < Math.min(cards.length, 5); j++) {
        playMotion(cards[j], [{ opacity: .35, translate: '0 8px' }, { opacity: 1, translate: '0 0' }], 245, j * 22)
      }
    }
    els.resultsCount.textContent = '共 ' + total + ' 条结果 · ' + (state.results.ms || 0) + ' ms · ' + (state.lang === 'zh' ? '中文' : 'EN') + ' 索引'
    els.emptyState.hidden = total > 0
    state.selected = total > 0 ? 0 : -1
    applySelection()

    els.resultsList.querySelectorAll('.result-card').forEach(function (card) {
      card.addEventListener('click', function () {
        var slug = card.getAttribute('data-slug')
        var anchor = card.getAttribute('data-anchor')
        if (slug) openPage(slug, state.lang, anchor, true)
      })
      card.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          var slug2 = card.getAttribute('data-slug')
          var anchor2 = card.getAttribute('data-anchor')
          if (slug2) openPage(slug2, state.lang, anchor2, true)
        }
      })
    })
  }

  function applySelection() {
    var cards = els.resultsList.querySelectorAll('.result-card')
    cards.forEach(function (c, i) {
      c.classList.toggle('selected', i === state.selected)
    })
    if (state.selected >= 0 && cards[state.selected]) {
      var card = cards[state.selected]
      if (card.scrollIntoView) card.scrollIntoView({ block: 'nearest' })
    }
  }

  function moveSelection(delta) {
    var cards = els.resultsList.querySelectorAll('.result-card')
    if (!cards.length) return
    state.selected = Math.max(0, Math.min(cards.length - 1, state.selected + delta))
    applySelection()
  }

  function openSelected() {
    var cards = els.resultsList.querySelectorAll('.result-card')
    var card = cards[state.selected] || cards[0]
    if (card) {
      var slug = card.getAttribute('data-slug')
      var anchor = card.getAttribute('data-anchor')
      if (slug) openPage(slug, state.lang, anchor, true)
    }
  }

  function runSearch() {
    var q = els.searchInput.value
    state.query = q
    els.searchClear.hidden = !q
    if (!q.trim()) {
      state.results = null
      goHome()
      return
    }
    if (!state.idx[state.lang]) {
      if (!state.data[state.lang]) {
        ensureLang(state.lang).then(function () {
          if (els.searchInput.value.trim()) runSearch()
        }).catch(function () {})
        return
      }
      ensureIndex(state.lang)
      if (!state.idx[state.lang]) return
    }
    var tokens = tokenizeQuery(q)
    state.lastTokens = tokens
    var res = search(q, state.lang)
    state.baseMode = 'results'
    var entering = state.mode !== 'results'
    showView('results')
    renderResults(res, entering)
  }

  /* 页面打开与导航 */
  function pageOf(lang, slug) {
    var idx = state.idx[lang]
    if (idx) return idx.bySlug[slug] ? idx.bySlug[slug] : null
    /* 搜索索引还没建好时直接查页面。 */
    var map = state.pageMap[lang]
    return map && map[slug] ? map[slug] : null
  }

  function openPage(slug, lang, anchor, push) {
    if (!state.data[lang]) {
      ensureLang(lang).then(function () { openPage(slug, lang, anchor, push) }).catch(function () {})
      return
    }
    var page = pageOf(lang, slug)
    if (!page) {
      var other = lang === 'zh' ? 'en' : 'zh'
      if (!state.data[other]) {
        ensureLang(other).then(function () { openPage(slug, lang, anchor, push) }).catch(function () {})
        return
      }
      var page2 = pageOf(other, slug)
      if (page2) {
        toast('该页没有' + (other === 'en' ? '中文' : '英文') + '版本，已为你打开' + (other === 'en' ? '英文原文' : '中文译本'), 3600)
        ensureLang(other).then(function () {
          openPage(slug, other, anchor, push)
        }).catch(function () {})
        return
      }
      toast('未找到页面：' + esc(slug), 3200)
      return
    }
    if (!page.html) {
      setProgress(true, 30)
      ensurePageHtml(page, lang).then(function (ok) {
        setProgress(false)
        if (ok) openPage(slug, lang, anchor, push)
        else pageHtmlMissing()
      }).catch(function (err) {
        setProgress(false)
        toast('正文加载失败：' + esc(err && err.message ? err.message : err), 5000)
      })
      return
    }
    if (push) {
      if (state.current) state.stack.push({ slug: state.current.slug, lang: state.current.lang, anchor: state.current.anchor || null })
      state.baseMode = state.mode === 'results' ? 'results' : state.baseMode
    }
    state.current = { slug: slug, lang: lang, anchor: anchor || null }
    renderPage(page, lang, anchor)
    highlightSidebarActive(slug)
    closeSidebarMobile()
  }

  // 切换语言时以章节栏下沿为准，记录当前阅读位置。
  function readingMarks() {
    var sc = els.scroller
    var origin = sc.getBoundingClientRect().top + stickyOffset() - sc.scrollTop
    var marks = new Map()
    els.pageBody.querySelectorAll('dt[id], h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]').forEach(function (el) {
      // 英文变量和属性的锚点比中文多一个类型前缀。
      var id = el.tagName === 'DT' ? el.id.replace(/^(?:var|style-property|transform-property)-/, '') : el.id
      var key = (el.tagName === 'DT' ? 'term:' : 'section:') + id
      if (id && !marks.has(key)) marks.set(key, el.getBoundingClientRect().top - origin)
    })
    return marks
  }
  function captureReading() {
    var sc = els.scroller
    return { top: sc.scrollTop, end: sc.scrollHeight - sc.clientHeight, marks: readingMarks() }
  }
  function restoreReading(saved) {
    var sc = els.scroller
    if (!saved.top || !saved.end) return
    var end = sc.scrollHeight - sc.clientHeight
    if (saved.top >= saved.end - 1) { sc.scrollTop = end; return }
    var marks = readingMarks()
    var left = 0, right = saved.end, start = 0, finish = end
    // 按相邻的同名词条换算位置，没有同名词条时按整页进度换算。
    saved.marks.forEach(function (pos, id) {
      if (!marks.has(id)) return
      var dest = marks.get(id)
      if (pos <= saved.top + 1 && pos > left && pos < saved.end) {
        left = pos
        start = dest
      } else if (pos > saved.top + 1 && pos < right) {
        right = pos
        finish = dest
      }
    })
    if (finish < start) { right = saved.end; finish = end }
    sc.scrollTop = start + Math.max(0, saved.top - left) / (right - left) * (finish - start)
    updateActiveToc(true)
  }

  function renderPage(page, lang, anchor, reading) {
    if (!page.html) {
      setProgress(true, 30)
      ensurePageHtml(page, lang).then(function (ok) {
        setProgress(false)
        if (ok) renderPage(page, lang, anchor)
        else pageHtmlMissing()
      }).catch(function (err) {
        setProgress(false)
        toast('正文加载失败：' + esc(err && err.message ? err.message : err), 5000)
      })
      return
    }
    showView('page')
    els.pageTitle.innerHTML = '<span class="lang-tag">' + esc(lang === 'zh' ? '中文' : 'EN') + '</span>' + esc(page.title)
    els.pageBack.style.visibility = (state.stack.length || state.baseMode === 'results') ? 'visible' : 'hidden'

    var tocHtml = ''
    var secs = (page.sections || []).slice(0, 42)
    for (var i = 0; i < secs.length; i++) {
      var s = secs[i]
      if (s.id) tocHtml += '<button class="toc-chip" data-anchor="' + esc(s.id) + '" title="' + esc(s.title || '') + '">' + esc(s.title || s.id) + '</button>'
    }
    els.pageToc.innerHTML = tocHtml

    var navHtml = buildPageNav(lang, page.slug)
    els.pageBody.innerHTML = '<div class="doc-body">' + page.html + '</div>' + navHtml
    applyDocEnhance(els.pageBody)
    activeToc = null
    tocTargets = []
    els.pageToc.querySelectorAll('.toc-chip').forEach(function (chip) {
      var id = chip.getAttribute('data-anchor')
      var heading = document.getElementById(id)
      if (!heading || !els.pageBody.contains(heading)) heading = els.pageBody.querySelector('[id="' + cssEscapeAttr(id) + '"]')
      if (heading) tocTargets.push({ chip: chip, heading: heading })
    })
    playMotion(els.pageTitle, [{ opacity: .4, translate: '8px 0' }, { opacity: 1, translate: '0 0' }], 220)
    if (els.pageBody._motion) els.pageBody._motion.cancel()
    els.pageToc.scrollLeft = 0
    if (reading) restoreReading(reading)
    else if (!anchor) playMotion(els.pageBody, [{ opacity: .5, translate: '0 8px' }, { opacity: 1, translate: '0 0' }], 280)
    requestAnimationFrame(function () { updateActiveToc() })
    els.pageBody.querySelectorAll('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        openPage(b.getAttribute('data-nav-slug'), lang, null, true)
      })
    })
    window.scrollTo({ top: 0 })
    if (anchor) {
      anchorDelay = setTimeout(function () { scrollToAnchor(anchor) }, 60)
    }
  }

  /* 上一页和下一页 */
  function navFlatList(lang) {
    var out = []
    var nav = META && META.nav ? META.nav[lang] : null
    var groups = (nav && nav.groups ? nav.groups : []).concat()
    var extras = (nav && nav.extras ? nav.extras : []).concat()
    if (extras.length) groups.push({ caption: 'extras', items: extras })
    for (var g = 0; g < groups.length; g++) {
      var items = groups[g].items || []
      for (var i = 0; i < items.length; i++) out.push(items[i].slug)
    }
    return out
  }

  function buildPageNav(lang, slug) {
    var flat = navFlatList(lang)
    var idx = flat.indexOf(slug)
    if (idx === -1) return ''
    var prev = idx > 0 ? flat[idx - 1] : null
    var next = idx < flat.length - 1 ? flat[idx + 1] : null
    if (!prev && !next) return ''
    var html = '<div class="page-nav">'
    if (prev) {
      html += '<button class="nav-btn" data-nav-slug="' + esc(prev) + '">'
      html += '<span class="nav-arrow">‹</span><span class="nav-label">上一页</span>'
      html += '<span class="nav-title">' + esc(pageTitleFor(lang, prev)) + '</span></button>'
    } else {
      html += '<span class="nav-spacer"></span>'
    }
    if (next) {
      html += '<button class="nav-btn next" data-nav-slug="' + esc(next) + '">'
      html += '<span class="nav-title">' + esc(pageTitleFor(lang, next)) + '</span>'
      html += '<span class="nav-label">下一页</span><span class="nav-arrow">›</span></button>'
    }
    html += '</div>'
    return html
  }

  function goHome() {
    state.baseMode = 'home'
    state.current = null
    state.stack = []
    showView('home')
    highlightSidebarActive(null)
    renderHome()
  }

  /* 首页 */

  var HOME = {
    author: 'QC',
    avatar: 'https://i2.hdslb.com/bfs/face/eeaf2141ed7b9a8b8d95802462d4266cfde25a90.jpg',
    profile: 'https://space.bilibili.com/582755147',
    repo: 'https://github.com/Q-C-awa/RenpyDocFinder',
    readme: 'https://github.com/Q-C-awa/RenpyDocFinder/blob/main/README.zh-CN.md',
    zhRepo: 'https://gitee.com/kurororo666/Renpydoc-ranslate',
    enDocs: 'https://www.renpy.org/doc/html/'
  }

  /* 首页 README 的 Markdown 解析 */
  function splitMdRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (s) { return s.trim() })
  }

  function mdInline(text) {
    var codes = []
    var s = String(text).replace(/`([^`]+)`/g, function (m, c) {
      codes.push(c)
      return '\u0001' + (codes.length - 1) + '\u0001'
    })
    s = esc(s)
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, t, u) {
      return '<a href="' + u + '">' + t + '</a>'
    })
    s = s.replace(/\u0001(\d+)\u0001/g, function (m, i) {
      return '<code>' + esc(codes[+i]) + '</code>'
    })
    return s
  }

  function mdToHtml(md) {
    var lines = String(md || '').replace(/\r\n?/g, '\n').split('\n')
    var out = []
    var list = null
    var i = 0
    function closeList() {
      if (list) { out.push('</' + list + '>'); list = null }
    }
    while (i < lines.length) {
      var line = lines[i]
      if (/^\s*```/.test(line)) {
        closeList()
        var code = []
        i++
        while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++ }
        i++
        out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>')
        continue
      }
      if (!line.trim()) { closeList(); i++; continue }
      var h = line.match(/^(#{1,6})\s+(.*)$/)
      if (h) {
        closeList()
        var lv = h[1].length
        out.push('<h' + lv + '>' + mdInline(h[2]) + '</h' + lv + '>')
        i++
        continue
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { closeList(); out.push('<hr>'); i++; continue }
      /* 缩进四个空格的代码块 */
      if (/^ {4}\S/.test(line)) {
        closeList()
        var icode = []
        while (i < lines.length && (/^ {4}/.test(lines[i]) || !lines[i].trim())) {
          icode.push(lines[i].replace(/^ {4}/, ''))
          i++
        }
        while (icode.length && !icode[icode.length - 1].trim()) icode.pop()
        out.push('<pre><code>' + esc(icode.join('\n')) + '</code></pre>')
        continue
      }
      if (/^\s*>\s?/.test(line)) {
        closeList()
        var quote = []
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { quote.push(lines[i].replace(/^\s*>\s?/, '')); i++ }
        out.push('<blockquote>' + mdToHtml(quote.join('\n')) + '</blockquote>')
        continue
      }
      if (line.indexOf('|') >= 0 && i + 1 < lines.length && /^\s*\|?[\s:\-|]+\|/.test(lines[i + 1])) {
        closeList()
        var head = splitMdRow(line)
        i += 2
        var rows = []
        while (i < lines.length && lines[i].indexOf('|') >= 0 && lines[i].trim()) { rows.push(splitMdRow(lines[i])); i++ }
        var table = '<div class="readme-table"><table><thead><tr>'
        for (var a = 0; a < head.length; a++) table += '<th>' + mdInline(head[a]) + '</th>'
        table += '</tr></thead><tbody>'
        for (var r = 0; r < rows.length; r++) {
          table += '<tr>'
          for (var c = 0; c < rows[r].length; c++) table += '<td>' + mdInline(rows[r][c]) + '</td>'
          table += '</tr>'
        }
        out.push(table + '</tbody></table></div>')
        continue
      }
      var li = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/)
      if (li) {
        var kind = /\d/.test(li[2]) ? 'ol' : 'ul'
        if (list !== kind) { closeList(); list = kind; out.push('<' + kind + '>') }
        out.push('<li>' + mdInline(li[3]) + '</li>')
        i++
        continue
      }
      closeList()
      var para = [line]
      i++
      while (i < lines.length && lines[i].trim() &&
        !/^(#{1,6}\s|```|\s*>\s?|\s*([-*+]|\d+\.)\s)/.test(lines[i])) { para.push(lines[i]); i++ }
      out.push('<p>' + mdInline(para.join(' ')) + '</p>')
    }
    closeList()
    return out.join('\n')
  }

  function homeHeroHtml() {
    var zhPages = (META && META.docZh && META.docZh.pages) || 0
    var enPages = (META && META.docEn && META.docEn.pages) || 0
    var enVer = (META && META.docEn && META.docEn.version) || ''
    var h = '<section class="home-hero">'
    h += '<a class="hero-avatar-wrap" href="' + HOME.profile + '" title="作者 ' + HOME.author + ' · B站主页">'
    h += '<img class="hero-avatar" src="' + HOME.avatar + '" alt="' + HOME.author + '" referrerpolicy="no-referrer" onerror="this.style.display=&quot;none&quot;">'
    h += '<span class="hero-avatar-fallback">' + HOME.author + '</span>'
    h += '</a>'
    h += '<div class="hero-main">'
    h += '<h1 class="hero-title">Ren\'Py 文档查询</h1>'
    h += '<p class="hero-sub">离线中英文 Ren\'Py 文档 · 字符级模糊搜索</p>'
    h += '<div class="hero-chips">'
    h += '<span class="hero-chip">作者 <b>' + HOME.author + '</b></span>'
    if (zhPages) h += '<span class="hero-chip">中文 <b>' + zhPages + '</b> 页</span>'
    if (enPages) h += '<span class="hero-chip">英文 <b>' + enPages + '</b> 页' + (enVer ? ' · v' + esc(enVer) : '') + '</span>'
    h += '</div>'
    h += '<div class="hero-links">'
    h += '<a class="hero-link primary" href="' + HOME.repo + '">' + iconRef('menu-book') + '<span>GitHub 仓库</span></a>'
    h += '<a class="hero-link" href="' + HOME.readme + '"><span>README 原文</span></a>'
    h += '<a class="hero-link" href="' + HOME.zhRepo + '"><span>中文文档来源</span></a>'
    h += '<a class="hero-link" href="' + HOME.enDocs + '"><span>英文官方文档</span></a>'
    h += '</div></div>'
    h += '<div class="hero-actions">'
    h += '<button class="hero-btn primary" data-home-act="search">' + iconRef('search') + '<span>搜索文档</span></button>'
    h += '<button class="hero-btn" data-home-act="update">' + iconRef('refresh') + '<span>检查更新</span></button>'
    h += '</div></section>'
    return h
  }

  function homeReadmeHtml() {
    var data = window.RPD_README || null
    if (!data) return '<div class="readme-empty">正在载入 README…</div>'
    var md = (state.lang === 'zh' ? data.zh : data.en) || data.zh || data.en || ''
    if (!md) return '<div class="readme-empty">这个语言暂时没有 README。</div>'
    return mdToHtml(md)
  }

  var homeSource = null
  function renderHome(retried) {
    var page = pageOf(state.lang, 'index')
    if (!page && META.home && META.home[state.lang]) page = { html: META.home[state.lang] }
    if (page && page.html && homeSource === META && els.viewHome.dataset.lang === state.lang) return
    homeSource = null
    if (!page) {
      if (retried) {
        els.viewHome.innerHTML = '<div class="doc-body"><p>首页数据缺失（index 页面不存在），请重新构建索引。</p></div>'
        return
      }
      els.viewHome.innerHTML = '<div class="doc-body"><p>正在加载…</p></div>'
      ensureLang(state.lang).then(function () { renderHome(true) }).catch(function () {})
      return
    }
    if (!page.html && !state.pagesLoaded[state.lang]) {
      els.viewHome.innerHTML = '<div class="doc-body"><p>正在加载…</p></div>'
      ensurePages(state.lang).then(function () { renderHome(true) }).catch(function () {})
      return
    }
    var html = '<div class="home-wrap">'
    html += homeHeroHtml()
    html += '<section class="home-card"><div class="home-card-head"><span class="home-card-title">文档索引</span>'
    html += '<span class="home-card-hint">点击条目直接跳转</span></div>'
    html += '<div class="doc-body">' + page.html + '</div></section>'
    html += '<section class="home-card"><div class="home-card-head"><span class="home-card-title">README 预览</span>'
    html += '<button class="home-card-more" data-home-act="readme-toggle">展开全部</button></div>'
    html += '<div class="readme-body clamped" id="homeReadme">' + homeReadmeHtml() + '</div></section>'
    html += '</div>'
    els.viewHome.innerHTML = html
    homeSource = META
    els.viewHome.dataset.lang = state.lang
    applyDocEnhance(els.viewHome)
    /* README 加载后只刷新预览，不重绘首页。 */
    if (!window.RPD_README) {
      /* 索引更新后不再使用旧的 README 缓存。 */
      var readmeUrl = resolveDataUrl('data/readme.js') + '?v=' + encodeURIComponent((META && META.generated) || '1')
      loadScript(readmeUrl).then(function () {
        var box = els.viewHome.querySelector('#homeReadme')
        if (box) box.innerHTML = homeReadmeHtml()
      }).catch(function () { /* 没有 readme.js 就保留提示文案 */ })
    }
  }

  function pageBack() {
    if (state.stack.length) {
      var prev = state.stack.pop()
      var page = pageOf(prev.lang, prev.slug)
      if (page) {
        state.current = { slug: prev.slug, lang: prev.lang, anchor: prev.anchor || null }
        renderPage(page, prev.lang, prev.anchor || null)
        highlightSidebarActive(prev.slug)
        return
      }
    }
    if (state.baseMode === 'results' && state.query.trim()) {
      showView('results')
      return
    }
    goHome()
  }

  function cssEscapeAttr(s) {
    return String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  }

  /* 定位时给页标题和章节栏留出高度。 */
  function stickyOffset() {
    var h = 0
    var head = document.querySelector('.page-head')
    if (head && head.offsetHeight && state.mode === 'page') h += head.offsetHeight
    var toc = document.querySelector('.page-toc')
    if (toc && toc.offsetHeight && state.mode === 'page') h += toc.offsetHeight
    return h + 16
  }

  var tocJumpActive = false
  var anchorFrame = 0, anchorDelay = 0
  function cancelAnchorScroll() {
    clearTimeout(anchorDelay)
    cancelAnimationFrame(anchorFrame)
    tocJumpActive = false
  }

  /* 滚动结束后执行回调。 */
  function smoothScrollTo(top, done) {
    cancelAnchorScroll()
    var finish = function () { tocJumpActive = false; done() }
    tocJumpActive = true
    var sc = els.scroller
    var reduce = motionPreference.matches
    if (!sc) {
      try { window.scrollTo({ top: top, behavior: reduce ? 'auto' : 'smooth' }) } catch (e) { window.scrollTo(0, top) }
      anchorDelay = setTimeout(finish, reduce ? 0 : 300)
      return
    }
    var start = sc.scrollTop
    var dist = top - start
    if (reduce || Math.abs(dist) < 2) {
      sc.scrollTop = top
      finish()
      return
    }
    var duration = Math.min(460, 210 + Math.sqrt(Math.abs(dist)) * 4)
    var t0 = (window.performance && performance.now) ? performance.now() : Date.now()
    function step(now) {
      var p = Math.min(1, (now - t0) / duration)
      var eased = 1 - Math.pow(1 - p, 3)
      sc.scrollTop = start + dist * eased
      if (p < 1) anchorFrame = requestAnimationFrame(step)
      else { sc.scrollTop = top; finish() }
    }
    anchorFrame = requestAnimationFrame(step)
  }

  /* 标题只高亮文字，其他内容高亮整个元素。 */
  function flashElement(target) {
    if (!target) return
    var isHeading = /^H[1-6]$/.test(target.tagName || '')
    if (!isHeading) {
      target.classList.remove('flash-anchor')
      void target.offsetWidth
      target.classList.add('flash-anchor')
      return
    }
    /* 重复定位时沿用原来的 span。 */
    var existing = target.querySelector(':scope > .flash-inline')
    if (existing) {
      existing.classList.remove('flash-anchor')
      void existing.offsetWidth
      existing.classList.add('flash-anchor')
      return
    }
    var span = document.createElement('span')
    span.className = 'flash-inline'
    while (target.firstChild) span.appendChild(target.firstChild)
    target.appendChild(span)
    void span.offsetWidth
    span.classList.add('flash-anchor')
    setTimeout(function () {
      if (span.parentNode === target) {
        while (span.firstChild) target.appendChild(span.firstChild)
        if (span.parentNode) span.parentNode.removeChild(span)
      }
    }, 2650)
  }

  /* 当前章节以章节栏下方的第一个可见位置为准。 */
  var tocTargets = [], activeToc = null
  // 保留不足一像素的位移，慢速滚动时再累加。
  var tocSlide = null
  function stopTocSlide() {
    if (tocSlide) cancelAnimationFrame(tocSlide.frame)
    tocSlide = null
  }
  function slideToc(target, byWheel) {
    var bar = els.pageToc
    target = Math.max(0, Math.min(target, bar.scrollWidth - bar.clientWidth))
    if (motionPreference.matches || document.hidden) {
      stopTocSlide()
      bar.scrollLeft = target
      return
    }
    if (tocSlide) {
      tocSlide.target = target
      tocSlide.byWheel = byWheel
      return
    }
    if (bar.scrollLeft === target) return
    var slide = tocSlide = { x: bar.scrollLeft, target: target, byWheel: byWheel, last: performance.now() }
    function step(now) {
      var dt = Math.max(0, now - slide.last)
      slide.last = now
      slide.x += (slide.target - slide.x) * (1 - Math.exp(-dt / (slide.byWheel ? 55 : 70)))
      if (Math.abs(slide.target - slide.x) < .5 || motionPreference.matches) {
        bar.scrollLeft = slide.target
        tocSlide = null
        return
      }
      bar.scrollLeft = slide.x
      slide.frame = requestAnimationFrame(step)
    }
    slide.frame = requestAnimationFrame(step)
  }

  function selectToc(chip) {
    if (chip === activeToc) return
    if (activeToc) activeToc.classList.remove('active')
    activeToc = chip
    if (!chip) return
    chip.classList.add('active')
    var bar = els.pageToc
    var left = chip.offsetLeft - bar.scrollLeft
    if (left < 12 || left + chip.offsetWidth > bar.clientWidth - 12) {
      slideToc(chip.offsetLeft + (chip.offsetWidth - bar.clientWidth) / 2, false)
    }
  }

  function updateActiveToc(force) {
    if (state.mode !== 'page' || !tocTargets.length || (tocJumpActive && !force)) return
    var sc = els.scroller
    var limit = (sc ? sc.getBoundingClientRect().top : 0) + stickyOffset() + 8
    var best = tocTargets[0].chip
    for (var i = 0; i < tocTargets.length; i++) {
      if (tocTargets[i].heading.getBoundingClientRect().top > limit) break
      best = tocTargets[i].chip
    }
    if (sc && sc.scrollHeight > sc.clientHeight && sc.scrollHeight - sc.scrollTop - sc.clientHeight <= 4) {
      best = tocTargets[tocTargets.length - 1].chip
    }
    selectToc(best)
  }

  function scrollToAnchor(anchor) {
    if (!anchor) return
    var body = state.mode === 'home' ? els.viewHome : els.pageBody
    var el2 = body.querySelector('[id="' + cssEscapeAttr(anchor) + '"]')
    if (el2) {
      var scroller = els.scroller
      var base = scroller ? scroller.getBoundingClientRect().top : 0
      var current = scroller ? scroller.scrollTop : (window.scrollY || window.pageYOffset || 0)
      var top = current + (el2.getBoundingClientRect().top - base) - stickyOffset()
      top = Math.max(0, Math.round(top))
      var target = el2.closest('dt, h1, h2, h3, h4, h5, h6') || el2
      /* 滚动结束后再高亮。 */
      smoothScrollTo(top, function () {
        flashElement(target)
        updateActiveToc(true)
        clearTimeout(scrollToAnchor._t)
        scrollToAnchor._t = setTimeout(function () {
          body.querySelectorAll('.flash-anchor').forEach(function (n) { n.classList.remove('flash-anchor') })
        }, 2700)
      })
    } else {
      body.scrollIntoView({ behavior: motionPreference.matches ? 'auto' : 'smooth', block: 'start' })
    }
  }

  function handleDocLink(href) {
    if (!href) return
    if (href.charAt(0) === '#') {
      scrollToAnchor(href.slice(1))
      return
    }
    if (href.indexOf('PAGE:') === 0) {
      var target = href.slice(5)
      var anchor = null
      var tm = target.match(/^(.*)<([^<>]+)>$/)
      if (tm) target = tm[2]
      var hash = target.indexOf('#')
      if (hash !== -1) { anchor = target.slice(hash + 1); target = target.slice(0, hash) }
      openPage(target, state.current ? state.current.lang : state.lang, anchor, true)
      return
    }
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
      openExternal(href)
      return
    }
    var m = href.match(/^([^#]*?)(?:#(.*))?$/)
    var slug = (m[1] || '').replace(/\.html$/, '').replace(/^\.\//, '')
    openPage(slug || (state.current ? state.current.slug : 'index'), state.current ? state.current.lang : state.lang, m[2] || null, true)
  }

  function openExternal(url) {
    var handled = false
    try {
      if (window.renpyDocUpdate && typeof window.renpyDocUpdate.openExternal === 'function') {
        window.renpyDocUpdate.openExternal(url)
        handled = true
      } else if (window.pywebview && window.pywebview.api && typeof window.pywebview.api.open_external === 'function') {
        window.pywebview.api.open_external(url)
        handled = true
      }
    } catch (e) { handled = false }
    if (!handled) {
      try { window.open(url, '_blank') } catch (e2) { toast('无法打开链接：' + esc(url), 4000) }
    }
  }

  function pageOpenSource() {
    if (!state.current) return
    var url
    if (state.current.lang === 'zh') {
      url = 'https://gitee.com/kurororo666/Renpydoc-ranslate/raw/master/source/' + state.current.slug + '.rst'
    } else {
      url = 'https://www.renpy.org/doc/html/' + state.current.slug + '.html'
    }
    openExternal(url)
  }

  /* 侧栏目录 */
  var collapsedGroups = {}

  function pageTitleFor(lang, slug) {
    var p = pageOf(lang, slug)
    if (p) return p.title
    var other = lang === 'zh' ? 'en' : 'zh'
    var p2 = pageOf(other, slug)
    return p2 ? p2.title : slug
  }

  function renderSidebar() {
    if (!META || !META.nav) return
    var nav = META.nav[state.lang] || {}
    var groups = Array.isArray(nav.groups) ? nav.groups.slice() : []
    var extras = Array.isArray(nav.extras) ? nav.extras.slice() : []
    if (extras.length) {
      groups.push({ caption: (state.lang === 'zh' ? '\u7d22\u5f15\u4e0e\u6837\u4f8b' : 'Indices'), items: extras, extras: true })
    }
    var filter = ''
    var html = ''
    var totalItems = 0
    var animIndex = 0   /* 仅首屏前十个目录项错开入场 */
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g]
      var items = Array.isArray(group.items) ? group.items : []
      var itemsHtml = ''
      for (var i = 0; i < items.length; i++) {
        var item = items[i]
        var title = (item.title && item.title !== item.slug) ? item.title : pageTitleFor(state.lang, item.slug)
        if (filter && (title + ' ' + item.slug).toLowerCase().indexOf(filter) === -1) continue
        totalItems++
        var inLang = !!pageOf(state.lang, item.slug)
        var fallback = ''
        if (!inLang) {
          var other = state.lang === 'zh' ? 'en' : 'zh'
          if (pageOf(other, item.slug)) fallback = '<span class="n-fallback">' + (state.lang === 'zh' ? 'EN' : '中') + '</span>'
          else fallback = '<span class="n-fallback">—</span>'
        }
        var active = state.current && state.current.slug === item.slug ? ' active' : ''
        var stagger = animIndex++
        var delay = stagger < 10 ? ' style="--i:' + stagger + '"' : ''
        itemsHtml += '<button class="nav-item' + active + '" data-slug="' + esc(item.slug) + '"' + delay + '>'
        itemsHtml += '<span class="n-title">' + esc(title) + '</span>' + fallback
        itemsHtml += '</button>'
      }
      if (!itemsHtml && filter) continue
      var collapsed = collapsedGroups[state.lang + ':' + g] ? ' collapsed' : ''
      html += '<div class="nav-group' + (group.extras ? ' nav-group-extras' : '') + collapsed + '" data-group="' + g + '">'
      html += '<button class="nav-caption">' + iconRef('expand-more') + '<span>' + esc(group.caption) + '</span></button>'
      html += '<div class="nav-items"><div class="nav-items-inner">' + itemsHtml + '</div></div>'
      html += '</div>'
    }
    if (!html) html = '<div class="nav-empty">目录为空</div>'
    els.sidebarNav.innerHTML = html
    els.sidebarCount.textContent = totalItems + ' 项'
  }

  function highlightSidebarActive(slug) {
    els.sidebarNav.querySelectorAll('.nav-item').forEach(function (it) {
      it.classList.toggle('active', slug != null && it.getAttribute('data-slug') === slug)
    })
  }

  var scrimTimer = null
  var narrowLayout = window.matchMedia('(max-width: 920px)')
  var sidebarHidden = store.get('sidebarHidden', '0') === '1'
  function syncSidebar() {
    var mobile = narrowLayout.matches
    var visible = mobile ? els.sidebar.classList.contains('open') : !sidebarHidden
    document.documentElement.classList.toggle('sidebar-hidden', !mobile && sidebarHidden)
    if (!visible && els.sidebar.contains(document.activeElement)) els.btnMenu.focus({ preventScroll: true })
    els.sidebar.toggleAttribute('inert', !visible)
    els.btnMenu.setAttribute('aria-expanded', String(visible))
    var label = visible ? '收起目录' : '展开目录'
    els.btnMenu.setAttribute('aria-label', label)
    els.btnMenu.title = label + ' (Ctrl+B)'
  }
  function toggleSidebar() {
    if (!narrowLayout.matches) {
      sidebarHidden = !sidebarHidden
      store.set('sidebarHidden', sidebarHidden ? '1' : '0')
      syncSidebar()
      return
    }
    if (els.sidebar.classList.contains('open')) return closeSidebarMobile()
    if (scrimTimer) { clearTimeout(scrimTimer); scrimTimer = null }
    els.sidebar.classList.add('open')
    els.scrim.hidden = false
    syncSidebar()
    requestAnimationFrame(function () {
      if (els.sidebar.classList.contains('open')) els.scrim.classList.add('show')
    })
  }
  function closeSidebarMobile() {
    if (!els.sidebar.classList.contains('open')) return
    els.sidebar.classList.remove('open')
    syncSidebar()
    els.scrim.classList.remove('show')
    if (scrimTimer) clearTimeout(scrimTimer)
    scrimTimer = setTimeout(function () { els.scrim.hidden = true; scrimTimer = null }, 220)
  }

  /* 语言切换 */
  function switchPageLanguage(lang) {
    var current = state.current
    var slug = current.slug
    if (current.lang === lang) return
    cancelAnchorScroll()
    function stillHere() {
      return state.mode === 'page' && state.current === current && state.lang === lang
    }
    // 另一种语言的正文加载完再替换当前页面。
    ensureLang(lang).then(function () {
      if (!stillHere()) return
      var page = pageOf(lang, slug)
      if (!page) {
        toast('当前页面暂无' + (lang === 'zh' ? '中文' : '英文') + '版，保留当前阅读位置')
        return
      }
      return ensurePageHtml(page, lang).then(function (ok) {
        if (!stillHere()) return
        if (!ok) { pageHtmlMissing(); return }
        var reading = captureReading()
        state.current = { slug: slug, lang: lang }
        renderPage(page, lang, null, reading)
      })
    }).catch(function (err) {
      if (stillHere()) toast('切换文档失败：' + esc(err && err.message ? err.message : err), 5000)
    })
  }
  function setLang(lang, skipToast) {
    if (state.lang === lang) return
    state.lang = lang
    store.set('lang', lang)
    updateLangSeg()
    renderSidebar()
    if (!state.data[lang]) {
      loadLangData(lang).then(function () {
        if (state.lang === lang) renderSidebar()
        buildIndexWhenIdle(lang)
      }).catch(function () { toast('文档索引加载失败') })
    }
    if (state.mode === 'page' && state.current) {
      switchPageLanguage(lang)
    } else if (state.mode === 'home') {
      renderHome()
    } else if (state.mode === 'results' && state.query.trim()) {
      runSearch()
    }
    renderStatus()
    if (!skipToast) toast('已切换为' + (lang === 'zh' ? '中文翻译文档' : '英文原版文档'))
  }
  function updateLangSeg() {
    els.langSeg.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-lang') === state.lang)
    })
  }

  /* 状态栏 */
  function renderStatus() {
    if (!META) return
    var d = META.generated ? new Date(META.generated) : null
    els.statusEn.textContent = META.docEn.version ? 'Ren’Py ' + META.docEn.version : 'Ren’Py'
    els.statusEn.title = '中文 ' + (META.docZh.pages || 0) + ' 页 · 英文 ' + (META.docEn.pages || 0) + ' 页' +
      (d ? '\n索引生成于 ' + d.toLocaleString() : '')
  }

  /* 更新检测 */
  function checkUpdates(manual) {
    if (!META || els.btnUpdate.classList.contains('spinning')) return
    var status = els.statusUpdate
    status.classList.remove('has-update')
    els.btnUpdate.classList.add('spinning')
    status.title = '正在检查文档更新'
    status.textContent = '检查中…'
    doUpdateCheck()
      .then(function (info) {
        els.btnUpdate.classList.remove('spinning')
        var zhOut = !!(info.zh && info.zh.date && new Date(info.zh.date).getTime() > new Date(META.generated).getTime())
        var enOut = !!(info.en && info.en.version && String(info.en.version) !== String(META.docEn.version))
        store.set('lastCheck', String(Date.now()))
        if (zhOut || enOut) {
          els.updateBadge.hidden = false
          status.classList.add('has-update')
          var parts = []
          if (zhOut) parts.push('中文文档有更新' + (info.zh.sha ? ' (' + String(info.zh.sha).slice(0, 7) + ')' : ''))
          if (enOut) parts.push('英文文档已更新到 v' + info.en.version)
          status.title = parts.join('；') + '，点击查看详情'
          status.textContent = '有更新'
          showUpdateDialog(info)
        } else {
          els.updateBadge.hidden = true
          status.title = '文档已是最新，点击重新检查'
          status.textContent = '已是最新'
        }
      })
      .catch(function (err) {
        els.btnUpdate.classList.remove('spinning')
        els.updateBadge.hidden = true
        status.title = '无法检查更新：' + (err && err.message ? err.message : err)
        status.textContent = '检查失败'
        if (manual) toast('更新检查失败：' + esc(err && err.message ? err.message : err) + '。请确认网络，或使用桌面版（自带后台检查）。', 7000)
      })
  }

  /* 更新进度条 */
  // 进度只跟随实际下载量，收到新进度时从当前位置继续。
  function createSyncMeter(dialog) {
    var box = dialog.querySelector('#dlgProgress')
    var fill = box.querySelector('#dlgFill')
    var track = fill.parentNode
    var label = box.querySelector('#dlgStage')
    var number = box.querySelector('#dlgPct')
    var bar = $('#progressBar')
    var line = bar.querySelector('.progress-inner')
    var current = 0, target = 0, frame = 0, last = 0, shown = -1
    box.hidden = false
    box.classList.remove('done', 'failed')
    label.textContent = '正在连接…'
    bar.classList.add('on', 'syncing')
    paint(0)

    function paint(value) {
      current = value
      paintProgress(fill, value)
      paintProgress(line, value)
      var percent = value === 100 ? 100 : Math.min(99, Math.round(value))
      if (percent === shown) return
      shown = percent
      number.textContent = percent + '%'
      track.setAttribute('aria-valuenow', String(percent))
    }
    function step(now) {
      frame = 0
      // 按帧间隔计算，避免高刷新率下动画过快。
      var dt = Math.max(0, now - last)
      last = now
      var next = target - (target - current) * Math.exp(-dt / (target === 100 ? 36 : 78))
      if (target - next < 0.05 || motionPreference.matches) {
        paint(target)
        if (target === 100) box.classList.add('done')
        return
      }
      paint(next)
      frame = requestAnimationFrame(step)
    }
    function advance(value) {
      target = value
      if (motionPreference.matches || document.hidden) {
        cancelAnimationFrame(frame)
        frame = 0
        paint(target)
        if (target === 100) box.classList.add('done')
      } else if (!frame) {
        last = performance.now()
        frame = requestAnimationFrame(step)
      }
    }
    return {
      update: function (pct, stage) {
        var value = Math.min(99, Number(pct))
        if (!Number.isFinite(value) || value < target) return
        if (stage && label.textContent !== stage) label.textContent = stage
        if (value > target) advance(value)
      },
      complete: function () {
        label.textContent = '同步完成'
        advance(100)
      },
      fail: function () {
        cancelAnimationFrame(frame)
        paint(target)
        label.textContent = '同步失败'
        box.classList.add('failed')
        bar.classList.remove('on', 'syncing')
      }
    }
  }


  /* Electron 和 Android 通过回调更新进度，pywebview 定时查询 sync_progress。 */
  function onSyncProgress(cb) {
    if (window.renpyDocUpdate && typeof window.renpyDocUpdate.onProgress === 'function') {
      var off = window.renpyDocUpdate.onProgress(cb)
      return function () { if (typeof off === 'function') { try { off() } catch (e) { /* ignore */ } } }
    }
    window.__rpdProgressCb = cb
    var timer = null
    var api = window.pywebview && window.pywebview.api
    if (api && typeof api.sync_progress === 'function') {
      timer = setInterval(function () {
        api.sync_progress().then(function (p) {
          if (p && p.running && window.__rpdProgressCb === cb) cb(p.pct, p.stage)
        }).catch(function () { /* ignore */ })
      }, 500)
    }
    return function () {
      if (window.__rpdProgressCb === cb) window.__rpdProgressCb = null
      if (timer) clearInterval(timer)
    }
  }
  window.__rpdProgress = function (pct, stage) {
    if (typeof window.__rpdProgressCb === 'function') {
      try { window.__rpdProgressCb(pct, stage) } catch (e) { /* ignore */ }
    }
  }

  /* 更新对话框 */
  var updateDlg = null
  function hideUpdateDialog() {
    if (!updateDlg) return
    var d = updateDlg
    updateDlg = null
    d.classList.remove('show')
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d) }, 200)
  }
  function showUpdateDialog(info) {
    if (syncInProgress) return
    hideUpdateDialog()
    var zhOut = !!(info.zh && info.zh.date && new Date(info.zh.date).getTime() > new Date(META.generated).getTime())
    var enOut = !!(info.en && info.en.version && String(info.en.version) !== String(META.docEn.version))
    var lines = []
    if (zhOut) lines.push('中文翻译文档：Gitee 仓库有新提交' + (info.zh.sha ? '（' + esc(String(info.zh.sha).slice(0, 7)) + '）' : ''))
    if (enOut) lines.push('英文官方文档：已更新到 v' + esc(info.en.version) + '（本地为 v' + esc(META.docEn.version) + '）')
    var scrim = document.createElement('div')
    scrim.className = 'dlg-scrim'
    var html = '<div class="dialog" role="dialog" aria-modal="true">'
    html += '<div class="dialog-head">' + iconRef('cloud-done') + '<div class="dialog-title">检测到文档更新</div></div>'
    html += '<div class="dialog-text">' + lines.map(function (l) { return '<div>' + l + '</div>' }).join('') 
    html += '<div style="margin-top:10px">是否立即同步更新本地索引？同步会重新下载文档并重建搜索索引，完成后自动刷新。</div></div>'
    html += '<div class="dlg-progress" id="dlgProgress" hidden>' +
      '<div class="dlg-progress-head"><span id="dlgStage">准备中…</span><b id="dlgPct">0%</b></div>' +
      '<div class="dlg-progress-track" role="progressbar" aria-label="文档同步" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="dlg-progress-fill" id="dlgFill"></span></div>' +
      '</div>'
    html += '<div class="dialog-status" id="dlgStatus"></div>'
    html += '<div class="dialog-actions">'
    html += '<button class="dlg-btn" data-act="later">稍后</button>'
    if (info.zh && info.zh.url) html += '<button class="dlg-btn tonal" data-act="commit">查看提交</button>'
    html += '<button class="dlg-btn filled" data-act="sync">立即同步</button>'
    html += '</div></div>'
    scrim.innerHTML = html
    document.body.appendChild(scrim)
    updateDlg = scrim
    requestAnimationFrame(function () { scrim.classList.add('show') })

    var statusEl = scrim.querySelector('#dlgStatus')
    var syncBtn = scrim.querySelector('[data-act="sync"]')
    scrim.querySelector('[data-act="later"]').addEventListener('click', hideUpdateDialog)
    var commitBtn = scrim.querySelector('[data-act="commit"]')
    if (commitBtn) {
      commitBtn.addEventListener('click', function () { openExternal(info.zh.url) })
    }
    syncBtn.addEventListener('click', function () {
      if (syncInProgress) return
      syncInProgress = true
      syncBtn.disabled = true
      syncBtn.textContent = '同步中…'
      statusEl.textContent = '正在下载最新文档并重建索引，请稍候…'
      var meter = createSyncMeter(scrim)
      var listening = true
      var stop = onSyncProgress(function (pct, label) {
        if (listening) meter.update(pct, label)
      })
      function unsubscribe() {
        if (!listening) return
        listening = false
        stop()
      }
      function fail(message) {
        unsubscribe()
        meter.fail()
        syncInProgress = false
        syncBtn.disabled = false
        syncBtn.textContent = '重新同步'
        statusEl.textContent = message || '同步失败，请稍后重试。'
      }
      loadSyncIndexes().then(syncDocs).then(function (res) {
        unsubscribe()
        if (!res || !res.ok) {
          fail(res && res.message)
          if (res && res.reason === 'unsupported') openExternal('https://gitee.com/kurororo666/Renpydoc-ranslate')
          return
        }
        statusEl.textContent = '正在载入最新文档…'
        meter.update(99, '正在载入文档…')
        return (res.dataUrl ? reloadWithBase(res.dataUrl) : Promise.resolve()).then(function () {
          meter.complete()
          statusEl.textContent = '文档已更新'
          syncBtn.textContent = '同步完成'
          setTimeout(function () {
            syncInProgress = false
            setProgress(false)
            if (!res.dataUrl) location.reload()
            else if (updateDlg === scrim) hideUpdateDialog()
          }, 500)
        })
      }).catch(function (err) {
        fail('同步失败：' + (err && err.message ? err.message : err))
      })
    })
    scrim.addEventListener('click', function (e) {
      if (e.target === scrim) hideUpdateDialog()
    })
  }

  function withTimeout(p, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timeout')) }, ms)
      p.then(function (v) { clearTimeout(t); resolve(v) }, function (e) { clearTimeout(t); reject(e) })
    })
  }

  function doUpdateCheck() {
    var p = null
    try {
      if (window.renpyDocUpdate && typeof window.renpyDocUpdate.check === 'function') {
        p = Promise.resolve(window.renpyDocUpdate.check())
      } else if (window.pywebview && window.pywebview.api && typeof window.pywebview.api.check === 'function') {
        p = Promise.resolve(window.pywebview.api.check())
      }
    } catch (e) { p = null }
    if (p) return withTimeout(p, 12000)
    return withTimeout(webCheck(), 9000)
  }

  function webCheck() {
    var zhP = Promise.resolve().then(function () {
      if (typeof fetch !== 'function') throw new Error('no-fetch')
      return fetch(META.update.giteeApi, { cache: 'no-store' })
    }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status)
      return r.json()
    }).then(function (j) {
      var first = j && j.length ? j[0] : null
      if (!first) return { zh: null }
      var date = first.created_at || (first.commit && first.commit.committer && first.commit.committer.date) || ''
      return {
        zh: {
          date: date,
          sha: first.sha || '',
          url: first.html_url || 'https://gitee.com/kurororo666/Renpydoc-ranslate'
        }
      }
    }).catch(function () { return { zh: null } })

    var enP = Promise.resolve().then(function () {
      if (typeof fetch !== 'function') throw new Error('no-fetch')
      return fetch(META.update.enIndexUrl, { cache: 'no-store' })
    }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status)
      return r.text()
    }).then(function (t) {
      var m = t.match(/([\d]+\.[\d]+(?:\.[\d]+)?)\s+Documentation/)
      return { en: { version: m ? m[1] : '' } }
    }).catch(function () { return { en: null } })

    return Promise.all([zhP, enP]).then(function (rs) {
      var zh = rs[0].zh
      var en = rs[1].en
      if (!zh && !en) throw new Error('网络不可用或浏览器跨域限制(file://)')
      return { zh: zh, en: en }
    })
  }

  /* 右键快捷菜单 */
  var ctxMenu = null
  function hideCtxMenu() {
    if (ctxMenu) { ctxMenu.remove(); ctxMenu = null }
  }
  function selectAllDoc(container) {
    try {
      var sel = window.getSelection()
      if (sel && container) {
        var range = document.createRange()
        range.selectNodeContents(container)
        sel.removeAllRanges()
        sel.addRange(range)
      }
    } catch (e) { /* ignore */ }
  }
  function showCtxMenu(x, y, items) {
    hideCtxMenu()
    var menu = document.createElement('div')
    menu.className = 'ctx-menu'
    for (var i = 0; i < items.length; i++) {
      var b = document.createElement('button')
      b.className = 'ctx-item'
      b.innerHTML = iconRef(items[i].icon) + '<span>' + esc(items[i].label) + '</span>'
      ;(function (action) {
        b.addEventListener('click', function () { hideCtxMenu(); action() })
      })(items[i].action)
      menu.appendChild(b)
    }
    document.body.appendChild(menu)
    var mw = menu.offsetWidth || 200
    var mh = menu.offsetHeight || (items.length * 40 + 12)
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - mw - 8)) + 'px'
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - mh - 8)) + 'px'
    ctxMenu = menu
  }
  function onContextMenu(e) {
    var items = []
    var sel = ''
    try { sel = window.getSelection().toString() } catch (err) { sel = '' }
    var pre = e.target.closest ? e.target.closest('pre') : null
    var a = e.target.closest ? e.target.closest('a') : null
    var codeEl = e.target.closest ? e.target.closest('code.copyable, a[href] code') : null
    var docEl = e.target.closest ? e.target.closest('.doc-body') : null
    if (sel) {
      items.push({ label: '复制选中内容', icon: 'copy', action: function () { copyText(sel, '已复制') } })
    }
    if (pre) {
      items.push({ label: '复制整段代码', icon: 'copy', action: function () { copyText(pre.textContent, '代码已复制') } })
    }
    if (codeEl) {
      var t = String(codeEl.textContent || '')
      items.push({ label: '复制 ' + (t.length > 24 ? t.slice(0, 24) + '…' : t), icon: 'copy', action: function () { copyText(t, '已复制') } })
    }
    if (sel || docEl) {
      items.push({ label: '全选正文', icon: 'list', action: function () { selectAllDoc(docEl) } })
    }
    if (a && a.getAttribute('href')) {
      items.push({ label: '打开链接', icon: 'open-new', action: function () { handleDocLink(a.getAttribute('href')) } })
    }
    if (items.length) {
      e.preventDefault()
      showCtxMenu(e.clientX, e.clientY, items)
    } else {
      hideCtxMenu()
    }
  }

  /* 事件绑定 */
  function bindImageViewer() {
    var viewer = $('#imageViewer')
    var stage = viewer.querySelector('.image-stage')
    var picture = stage.querySelector('img')
    var zoom = $('#imageZoom')
    var close = $('#imageClose')
    var source = null, panelMotion = null, zoomMotion = null

    function animatePanel(closing) {
      var style = getComputedStyle(viewer)
      var current = { transform: style.transform, opacity: style.opacity }
      if (panelMotion) panelMotion.cancel()
      panelMotion = null
      viewer.classList.toggle('closing', closing)
      if (motionPreference.matches || !viewer.animate || document.hidden) {
        if (closing) viewer.close()
        return
      }
      // 长图可能只露出一部分，缩放中心取可见区域的中心。
      var from = source.getBoundingClientRect(), box = viewer.getBoundingClientRect()
      var x = (Math.max(0, from.left) + Math.min(innerWidth, from.right)) / 2
      var y = (Math.max(0, from.top) + Math.min(innerHeight, from.bottom)) / 2
      if (!closing) viewer.style.transformOrigin = (x - box.left) + 'px ' + (y - box.top) + 'px'
      var small = { transform: 'scale(.84)', opacity: 0 }
      var motion = panelMotion = viewer.animate(closing ? [current, small] : [small, { transform: 'none', opacity: 1 }], {
        duration: closing ? 170 : 300,
        easing: closing ? 'cubic-bezier(.4,0,1,1)' : 'cubic-bezier(.22,1,.36,1)',
        fill: 'both'
      })
      motion.onfinish = function () {
        if (panelMotion !== motion) return
        panelMotion = null
        if (closing) viewer.close()
        motion.cancel()
      }
    }
    function dismiss() {
      if (viewer.open && !viewer.classList.contains('closing')) animatePanel(true)
    }
    function fit() {
      if (!viewer.open || !picture.naturalWidth) return
      if (zoomMotion) zoomMotion.cancel()
      zoomMotion = null
      var enlarged = viewer.classList.contains('zoomed')
      // 用外框尺寸计算，避免滚动条影响还原比例。
      var padding = parseFloat(getComputedStyle(stage).paddingLeft) * 2
      var width = stage.offsetWidth - padding, height = stage.offsetHeight - padding
      var scale = Math.min(width / picture.naturalWidth, height / picture.naturalHeight)
      if (enlarged) scale = Math.max(1, scale * 2)
      picture.style.width = Math.floor(picture.naturalWidth * scale) + 'px'
      picture.style.height = 'auto'
      stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2
      stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2
    }
    var gesture = null, lastTap = null
    function toggleZoom(point) {
      lastTap = null
      if (!picture.naturalWidth || viewer.classList.contains('closing')) return
      // 连续缩放时从当前显示的大小开始。
      var before = picture.getBoundingClientRect()
      var enlarged = viewer.classList.toggle('zoomed')
      zoom.textContent = enlarged ? '适应窗口' : '放大'
      fit()
      picture.title = enlarged ? '拖动查看，双击还原' : '双击放大'
      if (!before.width) return
      var panelScale = viewer.getBoundingClientRect().width / viewer.offsetWidth
      var after = picture.getBoundingClientRect()
      if (enlarged && point) {
        // 放大后让双击的位置留在指针下。
        var fx = (point.x - before.left) / before.width
        var fy = (point.y - before.top) / before.height
        stage.scrollLeft += (after.left + fx * after.width - point.x) / panelScale
        stage.scrollTop += (after.top + fy * after.height - point.y) / panelScale
        after = picture.getBoundingClientRect()
      }
      if (motionPreference.matches || !picture.animate) return
      var dx = (before.left - after.left) / panelScale
      var dy = (before.top - after.top) / panelScale
      zoomMotion = picture.animate([
        { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + before.width / after.width + ')' },
        { transform: 'none' }
      ], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' })
    }
    function open(img) {
      if (viewer.open) return
      source = img
      var figure = img.closest('figure')
      var caption = figure && figure.querySelector('figcaption')
      $('#imageCaption').textContent = (caption && caption.textContent.trim()) || img.alt || '图片预览'
      picture.title = '双击放大'
      picture.alt = img.alt
      picture.src = img.currentSrc || img.src
      viewer.classList.remove('zoomed')
      zoom.textContent = '放大'
      viewer.classList.remove('closing')
      viewer.showModal()
      if (picture.complete) fit()
      animatePanel(false)
    }
    picture.addEventListener('load', fit)
    window.addEventListener('resize', fit)
    zoom.addEventListener('click', function () { toggleZoom() })

    // 触屏使用原生滚动，鼠标和笔需要捕获指针。
    function resetGesture() {
      gesture = lastTap = null
      picture.classList.remove('dragging')
    }
    picture.addEventListener('pointerdown', function (e) {
      if (!e.isPrimary || e.button !== 0) { resetGesture(); return }
      gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp,
        left: stage.scrollLeft, top: stage.scrollTop, moved: false }
      picture.setPointerCapture(e.pointerId)
    })
    picture.addEventListener('pointermove', function (e) {
      if (!gesture || gesture.id !== e.pointerId) return
      var dx = e.clientX - gesture.x, dy = e.clientY - gesture.y
      if (!gesture.moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 9 : 4)) return
      gesture.moved = true
      lastTap = null
      if (e.pointerType === 'touch' || !viewer.classList.contains('zoomed')) return
      picture.classList.add('dragging')
      stage.scrollLeft = gesture.left - dx
      stage.scrollTop = gesture.top - dy
    })
    picture.addEventListener('pointerup', function (e) {
      if (!gesture || gesture.id !== e.pointerId) return
      var tap = !gesture.moved && e.timeStamp - gesture.time < 350
      gesture = null
      picture.classList.remove('dragging')
      if (!tap) { lastTap = null; return }
      var point = { x: e.clientX, y: e.clientY, time: e.timeStamp, type: e.pointerType }
      if (lastTap && point.type === lastTap.type && point.time - lastTap.time < 350 &&
          Math.hypot(point.x - lastTap.x, point.y - lastTap.y) < (point.type === 'touch' ? 28 : 8)) {
        toggleZoom(point)
      } else lastTap = point
    })
    picture.addEventListener('pointercancel', resetGesture)
    picture.addEventListener('lostpointercapture', function () {
      if (gesture) resetGesture()
    })
    close.addEventListener('click', dismiss)
    viewer.addEventListener('cancel', function (e) {
      e.preventDefault()
      dismiss()
    })
    viewer.addEventListener('click', function (e) {
      if (e.target === viewer || e.target === stage) dismiss()
    })
    viewer.addEventListener('close', function () {
      if (viewer.open) return
      if (zoomMotion) zoomMotion.cancel()
      zoomMotion = null
      resetGesture()
      picture.removeAttribute('src')
      if (source && source.isConnected) source.focus({ preventScroll: true })
      source = null
    })
    viewer.addEventListener('keydown', function (e) { e.stopPropagation() })
    els.scroller.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('img.doc-img-ok')) {
        e.preventDefault()
        e.stopPropagation()
        open(e.target)
      }
    })
    return open
  }

  function bindEvents() {
    var previewImage = bindImageViewer()
    els.sidebarNav.addEventListener('click', function (e) {
      var item = e.target.closest('.nav-item, .nav-caption')
      if (!item) return
      if (item.classList.contains('nav-item')) {
        openPage(item.dataset.slug, state.lang, null, true)
        return
      }
      var group = item.closest('.nav-group')
      collapsedGroups[state.lang + ':' + group.dataset.group] = group.classList.toggle('collapsed')
    })
    els.pageToc.addEventListener('click', function (e) {
      var chip = e.target.closest('.toc-chip')
      if (!chip) return
      selectToc(chip)
      scrollToAnchor(chip.dataset.anchor)
    })
    var debouncedSearch = debounce(runSearch, 60)
    els.searchInput.addEventListener('input', debouncedSearch)
    /* 保留搜索词时，点击搜索框返回结果页。 */
    els.searchInput.addEventListener('focus', function () {
      if (state.query.trim() && state.mode !== 'results') {
        state.baseMode = 'results'
        showView('results')
        if (state.results) renderResults(state.results)
        else runSearch()
      }
    })
    els.searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (state.query.trim() && state.mode === 'results') moveSelection(e.key === 'ArrowDown' ? 1 : -1)
      } else if (e.key === 'Enter') {
        if (state.query.trim() && state.mode === 'results') openSelected()
      } else if (e.key === 'Escape') {
        els.searchInput.value = ''
        els.searchInput.blur()
        runSearch()
      }
    })
    els.searchClear.addEventListener('click', function () {
      els.searchInput.value = ''
      runSearch()
      els.searchInput.focus()
    })

    syncSidebar()
    els.btnMenu.addEventListener('click', toggleSidebar)
    function resetDrawer() {
      clearTimeout(scrimTimer)
      els.sidebar.classList.remove('open')
      els.scrim.classList.remove('show')
      els.scrim.hidden = true
      syncSidebar()
    }
    if (narrowLayout.addEventListener) narrowLayout.addEventListener('change', resetDrawer)
    else narrowLayout.addListener(resetDrawer)
    els.scrim.addEventListener('click', closeSidebarMobile)

    /* 右键快捷菜单 */
    document.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('click', function (e) {
      if (ctxMenu && !(e.target.closest && e.target.closest('.ctx-menu'))) hideCtxMenu()
    })
    window.addEventListener('scroll', hideCtxMenu, true)
    window.addEventListener('blur', hideCtxMenu)

    els.langSeg.addEventListener('click', function (e) {
      var b = e.target.closest('button')
      if (!b) return
      setLang(b.getAttribute('data-lang'))
    })

    els.btnTheme.addEventListener('click', toggleTheme)
    els.btnUpdate.addEventListener('click', function () { checkUpdates(true) })
    els.statusUpdate.addEventListener('click', function () { checkUpdates(true) })

    els.brand.addEventListener('click', function () {
      els.searchInput.value = ''
      state.query = ''
      els.searchClear.hidden = true
      goHome()
      if (els.scroller) els.scroller.scrollTop = 0
    })
    els.brand.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') els.brand.click()
    })

    els.pageBack.addEventListener('click', pageBack)
    els.topSource.addEventListener('click', pageOpenSource)

    /* 文档链接和行内代码 */
    function docClick(e) {
      if (e.target.matches('img.doc-img-ok')) {
        e.preventDefault()
        previewImage(e.target)
        return
      }
      // 索引链接里也有 code，先处理链接再判断是否复制。
      var a = e.target.closest('a[href]')
      if (a) {
        e.preventDefault()
        handleDocLink(a.getAttribute('href'))
        return
      }
      var codeEl = e.target.closest('code.copyable')
      if (codeEl) copyText(codeEl.textContent, '已复制：' + codeEl.textContent)
    }
    els.viewHome.addEventListener('click', docClick)
    /* 首页操作 */
    els.viewHome.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-home-act]') : null
      if (!btn) return
      var act = btn.getAttribute('data-home-act')
      if (act === 'search') {
        try { els.searchInput.focus(); els.searchInput.select() } catch (e2) { /* ignore */ }
      } else if (act === 'update') {
        checkUpdates(true)
      } else if (act === 'readme-toggle') {
        var box = els.viewHome.querySelector('#homeReadme')
        if (!box) return
        var clamped = box.classList.toggle('clamped')
        btn.textContent = clamped ? '展开全部' : '收起预览'
      }
    })
    els.pageBody.addEventListener('click', docClick)

    // 滚轮只控制章节栏，滚到两端也不带动正文。
    els.pageToc.addEventListener('pointerdown', stopTocSlide, { passive: true })
    els.pageToc.addEventListener('wheel', function (e) {
      if (e.ctrlKey || e.metaKey) return
      var bar = els.pageToc
      var delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (!delta) return
      e.preventDefault()
      e.stopPropagation()
      var unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? bar.clientWidth : 1
      // 反向滚动时取消上次没走完的距离。
      var accumulate = tocSlide && tocSlide.byWheel && (tocSlide.target - tocSlide.x) * delta > 0
      slideToc((accumulate ? tocSlide.target : bar.scrollLeft) + delta * unit, true)
    }, { passive: false })

    var tocRaf = 0
    function onScroller() {
      if (tocRaf) return
      tocRaf = requestAnimationFrame(function () {
        tocRaf = 0
        var scroller = els.scroller
        var top = scroller ? scroller.scrollTop : (window.scrollY || 0)
        if (state.mode === 'page') {
          var head = els.viewPage.querySelector('.page-head')
          var limit = (head && head.offsetHeight) || 56
          var box = scroller ? scroller.getBoundingClientRect().top : 0
          var stuck = els.pageToc.getBoundingClientRect().top <= box + limit + 2
          updateActiveToc()
          els.pageToc.classList.toggle('stuck', stuck)
        }
        els.topBar.classList.toggle('scrolled', top > 4)
      })
    }
    if (els.scroller) {
      els.scroller.addEventListener('wheel', cancelAnchorScroll, { passive: true })
      els.scroller.addEventListener('pointerdown', cancelAnchorScroll, { passive: true })
    }
    if (els.scroller) els.scroller.addEventListener('scroll', onScroller, { passive: true })
    window.addEventListener('scroll', onScroller, { passive: true })

    document.addEventListener('keydown', function (e) {
      var tag = e.target && e.target.tagName ? e.target.tagName : ''
      var typing = tag === 'INPUT' || tag === 'TEXTAREA'
      if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && String(e.key).toLowerCase() === 'b') {
        e.preventDefault()
        if (!e.repeat && !e.isComposing && !updateDlg) toggleSidebar()
        return
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        e.preventDefault()
        els.searchInput.focus()
        els.searchInput.select()
        return
      }
      if (e.key === '/' && !typing) {
        e.preventDefault()
        els.searchInput.focus()
        return
      }
      if (e.altKey && String(e.key).toLowerCase() === 'e') {
        e.preventDefault()
        setLang(state.lang === 'zh' ? 'en' : 'zh')
        return
      }
      if (e.altKey && String(e.key).toLowerCase() === 't') {
        e.preventDefault()
        toggleTheme()
        return
      }
      if (e.key === 'Escape') {
        if (updateDlg) { hideUpdateDialog(); return }
        if (ctxMenu) { hideCtxMenu(); return }
        if (els.sidebar.classList.contains('open')) closeSidebarMobile()
        else if (state.mode === 'page' && (state.stack.length || state.baseMode === 'results')) pageBack()
      }
    })

    document.addEventListener('pointerdown', function (e) {
      if (motionPreference.matches || e.button !== 0 || e.isPrimary === false) return
      var target = e.target && e.target.closest ? e.target.closest('.icon-btn, .tonal-btn, .chip, .result-card, .toc-chip, .seg button, .clear-btn, .text-btn, .nav-item, .nav-caption, .status-update, .brand') : null
      if (!target) return
      var rect = target.getBoundingClientRect()
      var d = Math.max(rect.width, rect.height) * 1.2
      var ink = document.createElement('span')
      ink.className = 'ripple-ink'
      ink.style.width = d + 'px'
      ink.style.height = d + 'px'
      ink.style.left = (e.clientX - rect.left - d / 2) + 'px'
      ink.style.top = (e.clientY - rect.top - d / 2) + 'px'
      target.appendChild(ink)
      setTimeout(function () { if (ink.parentNode) ink.parentNode.removeChild(ink) }, 620)
    })
  }

  /* 初始化 */
  function init() {
    var savedLang = store.get('lang', 'zh')
    if (savedLang !== 'zh' && savedLang !== 'en') savedLang = 'zh'
    state.lang = savedLang
    updateLangSeg()
    applyTheme(store.get('theme', 'auto'))
    renderFilterChips()
    renderStatus()
    resolveBrandIcon()
    bindEvents()

    if (!META) {
      toast('元数据加载失败：找不到 data/meta.js。请确认文件完整。', 12000)
      return
    }

    setProgress(true, 6)

    function boot() {
      var initial = state.lang
      if (META.home && META.home[initial] && state.mode === 'home') renderHome()
      return ensureLang(initial).then(function () {
        renderSidebar()
        if (state.mode === 'home') renderHome()
        buildIndexWhenIdle(initial)
        /* 启动时距上次检查超过半小时才自动检查。 */
        var last = parseInt(store.get('lastCheck', '0'), 10)
        var shouldAuto = !last || (Date.now() - last) > 30 * 60 * 1000
        if (shouldAuto) setTimeout(function () { checkUpdates(false) }, 1500)
        /* 空闲时加载另一种语言。 */
        var prefetch = function () {
          var other = initial === 'zh' ? 'en' : 'zh'
          if (state.data[other]) return
          loadLangData(other).then(function () {
            if (state.lang !== other) {
              els.sidebarNav.querySelectorAll('.n-fallback').forEach(function (badge) {
                var slug = badge.parentNode.dataset.slug
                var page = pageOf(other, slug)
                if (!page) return
                badge.textContent = other === 'en' ? 'EN' : '中'
                var title = badge.previousElementSibling
                if (title && title.textContent === slug) title.textContent = page.title
              })
            }
            buildIndexWhenIdle(other)
          }).catch(function () {})
        }
        if (typeof requestIdleCallback === 'function') requestIdleCallback(prefetch, { timeout: 8000 })
        else setTimeout(prefetch, 8000)
      })
    }

    /* 优先读取上次更新的文档，加载失败时使用内置文档。 */
    var savedBase = store.get('dataBase', '')
    var start = Promise.resolve(null)
    if (savedBase) {
      start = loadScript(savedBase + 'meta.js').then(function () {
        META = window.RPD_META
        META.__base = savedBase
        state.dataBase = savedBase
      }).catch(function () { store.set('dataBase', '') })
    }

    function fallbackToBuiltin() {
      state.dataBase = ''
      store.set('dataBase', '')
      META = DEFAULT_META
      META.__base = ''
      state.data = { zh: null, en: null }
      state.idx = { zh: null, en: null }
      state.loadedChunks = { zh: {}, en: {} }
      state.loading = { zh: false, en: false }
      state.pagesLoaded = { zh: false, en: false }
      state.pagesLoading = { zh: null, en: null }
      state.metaRetry = { zh: false, en: false }
      window.RPD_ZH_CHUNKS = []
      window.RPD_EN_CHUNKS = []
      return boot()
    }

    start.then(boot).catch(function (err) {
      if (state.dataBase) {
        return fallbackToBuiltin().catch(function () {
          toast('初始化失败：' + esc(err && err.message ? err.message : err), 12000)
        })
      }
      toast('初始化失败：' + esc(err && err.message ? err.message : err), 12000)
    })
  }

  /* 测试接口 */
  if (typeof window !== 'undefined' && window.__RPD_TEST__) {
    window.__RPD_DEBUG = {
      state: state,
      els: els,
      search: search,
      tokenizeQuery: tokenizeQuery,
      buildIndex: buildIndex,
      renderSidebar: renderSidebar,
      renderHome: renderHome,
      goHome: goHome,
      openPage: openPage,
      runSearch: runSearch,
      highlightCode: highlightCode,
      copyText: copyText,
      inject: function (lang, pages) { state.data[lang] = pages; buildIndex(lang); }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()