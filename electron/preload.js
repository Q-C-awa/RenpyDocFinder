/* RenPyDoc Finder — Electron preload：向页面注入更新检测与同步更新桥 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('renpyDocUpdate', {
  check: function () { return ipcRenderer.invoke('rpd:update-check') },
  syncDocs: function (payload) { return ipcRenderer.invoke('rpd:sync-docs', payload) },
  openExternal: function (url) { return ipcRenderer.invoke('rpd:open-external', url) },
  /* 同步进度订阅：返回取消订阅函数 */
  onProgress: function (cb) {
    if (typeof cb !== 'function') return function () {}
    var handler = function (event, data) {
      try { cb(data && typeof data.pct === 'number' ? data.pct : 0, (data && data.label) || '') } catch (e) { /* ignore */ }
    }
    ipcRenderer.on('rpd:sync-progress', handler)
    return function () { ipcRenderer.removeListener('rpd:sync-progress', handler) }
  }
})
