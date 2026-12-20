/* 手机端布局。在 app.js 之后执行，移动原有控件以保留事件监听。 */
(function () {
  'use strict'

  function relocate() {
    var lang = document.getElementById('langSeg')
    var theme = document.getElementById('btnTheme')
    var update = document.getElementById('btnUpdate')
    if (!lang || !theme || !update) return false

    var host = document.querySelector('.sidebar-foot') ||
      document.querySelector('.sidebar') ||
      document.querySelector('#sidebar')
    if (!host) return false

    var box = document.querySelector('.mobile-actions')
    if (!box) {
      box = document.createElement('div')
      box.className = 'mobile-actions'
    }
    if (box.parentNode !== host) host.insertBefore(box, host.firstChild)
    box.appendChild(lang)
    box.appendChild(theme)
    box.appendChild(update)
    return true
  }

  /* 系统栏图标跟随网页主题。 */
  function syncShellTheme() {
    if (typeof Android === 'undefined' || !Android.shellTheme) return
    var dark = document.documentElement.getAttribute('data-theme') === 'dark'
    try { Android.shellTheme(dark) } catch (e) { /* ignore */ }
  }

  /* 将原章节栏放进顶栏，保留 app.js 对它的引用。 */
  function pinTocBar() {
    var toc = document.getElementById('pageToc')
    var bar = document.querySelector('.top-bar')
    var page = document.getElementById('viewPage')
    if (!toc || !bar) return

    if (toc.parentNode !== bar) bar.appendChild(toc)
    bar.classList.add('has-toc')

    function sync() {
      var show = !!page && !page.hidden && toc.children.length > 0
      toc.style.display = show ? '' : 'none'
    }
    sync()
    try {
      if (page) {
        new MutationObserver(sync).observe(page, { attributes: true, attributeFilter: ['hidden'] })
      }
      new MutationObserver(sync).observe(toc, { childList: true })
    } catch (e) { /* ignore */ }
  }

  /* 只有首页按钮使用全屏水波纹。 */
  function initFullRipple() {
    if (document.querySelector('.full-ripple-layer')) return
    var layer = document.createElement('div')
    layer.className = 'full-ripple-layer'
    document.body.appendChild(layer)

    var SELECTOR = '.brand'

    function spawn(x, y) {
      var vw = window.innerWidth
      var vh = window.innerHeight
      /* 半径取触点到最远屏幕角的距离。 */
      var r = Math.sqrt(Math.pow(Math.max(x, vw - x), 2) + Math.pow(Math.max(y, vh - y), 2))
      var ink = document.createElement('span')
      ink.className = 'full-ripple-ink'
      ink.style.width = (r * 2) + 'px'
      ink.style.height = (r * 2) + 'px'
      ink.style.left = (x - r) + 'px'
      ink.style.top = (y - r) + 'px'
      layer.appendChild(ink)
      setTimeout(function () { if (ink.parentNode) ink.parentNode.removeChild(ink) }, 760)
    }

    document.addEventListener('pointerdown', function (e) {
      var t = e.target && e.target.closest ? e.target.closest(SELECTOR) : null
      if (!t) return
      spawn(e.clientX, e.clientY)
    }, { passive: true })
  }

  function boot() {
    syncShellTheme()
    initFullRipple()
    pinTocBar()
    try {
      new MutationObserver(syncShellTheme).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
      })
    } catch (e) { /* ignore */ }
    if (relocate()) return
    /* 侧栏可能还没渲染。 */
    var tries = 0
    var timer = setInterval(function () {
      tries++
      if (relocate() || tries > 60) clearInterval(timer)
    }, 250)
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()
})()
