const { contextBridge, ipcRenderer, webUtils } = require('electron')

async function invoke(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args)
  if (!res || !res.ok) throw new Error((res && res.error) || '操作失败，请重试')
  return res.data
}

contextBridge.exposeInMainWorld('api', {
  getConfig: () => invoke('config:get'),
  saveConfig: (payload) => invoke('config:save', payload),
  pickBackground: () => invoke('background:pick'),
  resetBackground: () => invoke('background:reset'),
  testAi: () => invoke('ai:test'),
  analyzePhoto: (payload) => invoke('ai:analyze', payload),
  moreCaptions: (payload) => invoke('ai:captions', payload),
  editByChat: (payload) => invoke('ai:edit', payload),
  aiLogs: () => invoke('ai:logs'),

  listPets: () => invoke('pet:list'),
  createPet: (name, species) => invoke('pet:create', name, species),
  removePet: (id) => invoke('pet:remove', id),

  pickPhoto: (sourcePath) => invoke('photo:pick', sourcePath),
  readPhoto: (photoPath) => invoke('photo:read', photoPath),

  listStickers: (query) => invoke('sticker:list', query),
  getSticker: (id) => invoke('sticker:get', id),
  saveSticker: (payload) => invoke('sticker:save', payload),
  updateSticker: (id, payload) => invoke('sticker:update', id, payload),
  removeSticker: (id) => invoke('sticker:remove', id),
  exportSticker: (payload) => invoke('sticker:export', payload),
  pathForFile: (file) => webUtils.getPathForFile(file)
})
