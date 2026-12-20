/* 网页调用的 Electron 接口 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('renpyDocUpdate', {
  check: function () { return ipcRenderer.invoke('rpd:update-check') },
  syncDocs: function (payload) { return ipcRenderer.invoke('rpd:sync-docs', payload) },
  openExternal: function (url) { return ipcRenderer.invoke('rpd:open-external', url) },
  /* 返回的函数用于取消进度监听。 */
  onProgress: function (cb) {
    if (typeof cb !== 'function') return function () {}
    var handler = function (event, data) {
      try { cb(data && typeof data.pct === 'number' ? data.pct : 0, (data && data.label) || '') } catch (e) { /* ignore */ }
    }
    ipcRenderer.on('rpd:sync-progress', handler)
    return function () { ipcRenderer.removeListener('rpd:sync-progress', handler) }
  }
})
