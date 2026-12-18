const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { app, BrowserWindow, ipcMain, dialog } = require('electron')
const db = require('./src/db')
const config = require('./src/config')
const ai = require('./src/ai')

let win = null

// Keep source runs, packaged builds, and the desktop shortcut on the same data folder.
app.setName('爪印')

const IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
}
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_BACKGROUND_BYTES = 16 * 1024 * 1024

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 980,
    minHeight: 680,
    title: '爪印',
    backgroundColor: '#F6F4F1',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.once('ready-to-show', () => win.show())
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) }
    } catch (err) {
      console.error(`[ipc] ${channel}:`, err)
      return { ok: false, error: err.message || '操作失败，请重试' }
    }
  })
}

/* ---------------- 本地文件 ---------------- */

function storeDir(name) {
  const dir = path.join(app.getPath('userData'), name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function toDataUrl(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const mime = IMAGE_TYPES[ext]
  if (!mime) throw new Error('不支持的图片格式')
  return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`
}

async function pickPhoto(sourcePath) {
  let src = typeof sourcePath === 'string' ? sourcePath : ''
  if (!src) {
    const res = await dialog.showOpenDialog(win, {
      title: '选一张宠物照片',
      buttonLabel: '就用这张',
      properties: ['openFile'],
      filters: [{ name: '照片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (res.canceled || !res.filePaths.length) return null
    src = res.filePaths[0]
  }

  const ext = path.extname(src).toLowerCase()
  if (!IMAGE_TYPES[ext]) throw new Error('只支持 png、jpg、webp 格式的照片')
  const stat = fs.statSync(src)
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new Error(`照片有 ${(stat.size / 1024 / 1024).toFixed(1)} MB，太大了，请压缩到 8 MB 以内`)
  }

  const target = path.join(storeDir('photos'), `${crypto.randomUUID()}${ext}`)
  fs.copyFileSync(src, target)
  return {
    photoPath: target,
    fileName: path.basename(src),
    size: stat.size,
    dataUrl: toDataUrl(target)
  }
}

async function pickBackground() {
  const res = await dialog.showOpenDialog(win, {
    title: '选择背景图片',
    buttonLabel: '使用这张图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
  })
  if (res.canceled || !res.filePaths.length) return null

  const source = res.filePaths[0]
  const ext = path.extname(source).toLowerCase()
  if (!IMAGE_TYPES[ext]) throw new Error('背景图片仅支持 PNG、JPG、WebP 格式')
  const stat = fs.statSync(source)
  if (stat.size > MAX_BACKGROUND_BYTES) {
    throw new Error('背景图片请控制在 16 MB 以内')
  }

  const target = path.join(storeDir('backgrounds'), `${crypto.randomUUID()}${ext}`)
  fs.copyFileSync(source, target)
  try {
    return await config.setBackground(target)
  } catch (err) {
    fs.rmSync(target, { force: true })
    throw err
  }
}

function readPhoto(photoPath) {
  const root = path.resolve(storeDir('photos'))
  const resolved = path.resolve(String(photoPath || ''))
  const relative = path.relative(root, resolved)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('照片路径不合法')
  }
  if (!fs.existsSync(resolved)) throw new Error('原照片找不到了，可能已被移动或删除')
  return toDataUrl(resolved)
}

function writePng(dataUrl, subdir) {
  const matched = /^data:image\/png;base64,(.+)$/i.exec(String(dataUrl || ''))
  if (!matched) throw new Error('表情包图片没有生成成功，请重试')
  const target = path.join(storeDir(subdir), `${crypto.randomUUID()}.png`)
  fs.writeFileSync(target, Buffer.from(matched[1], 'base64'))
  return target
}

/* ---------------- 业务 ---------------- */

function saveSticker(payload = {}) {
  const filePath = writePng(payload.png, 'stickers')
  try {
    return db.createSticker({ ...payload, file_path: filePath })
  } catch (err) {
    fs.rmSync(filePath, { force: true })
    throw err
  }
}

function updateSticker(id, payload = {}) {
  const current = db.getSticker(id)
  let filePath = current.file_path
  if (payload.png) {
    const next = writePng(payload.png, 'stickers')
    fs.rmSync(current.file_path, { force: true })
    filePath = next
  }
  return db.updateSticker(id, { ...payload, file_path: filePath })
}

async function exportSticker(payload = {}) {
  const matched = /^data:image\/png;base64,(.+)$/i.exec(String(payload.png || ''))
  if (!matched) throw new Error('表情包图片没有生成成功，请重试')
  const suggested = String(payload.fileName || '表情包').replace(/[\\/:*?"<>|]/g, '_')
  const res = await dialog.showSaveDialog(win, {
    title: '导出表情包',
    defaultPath: `${suggested}.png`,
    filters: [{ name: 'PNG 图片', extensions: ['png'] }]
  })
  if (res.canceled || !res.filePath) return null
  fs.writeFileSync(res.filePath, Buffer.from(matched[1], 'base64'))
  return { filePath: res.filePath }
}

function registerIpc() {
  handle('config:get', () => config.status())
  handle('config:save', (payload) => config.save(payload))
  handle('background:pick', () => pickBackground())
  handle('background:reset', () => config.setBackground(''))
  handle('ai:test', () => ai.testConnection())
  handle('ai:analyze', (payload) => ai.analyzePhoto(payload || {}))
  handle('ai:captions', (payload) => ai.moreCaptions(payload || {}))
  handle('ai:edit', (payload) => ai.editByChat(payload || {}))
  handle('ai:logs', () => db.recentAiLogs(6))

  handle('pet:list', () => db.listPets())
  handle('pet:create', (name, species) => db.createPet(name, species))
  handle('pet:remove', (id) => db.deletePet(id))

  handle('photo:pick', (sourcePath) => pickPhoto(sourcePath))
  handle('photo:read', (photoPath) => readPhoto(photoPath))

  handle('sticker:list', (query) => db.listStickers(query || {}))
  handle('sticker:get', (id) => db.getSticker(id))
  handle('sticker:save', (payload) => saveSticker(payload))
  handle('sticker:update', (id, payload) => updateSticker(id, payload))
  handle('sticker:remove', (id) => db.deleteSticker(id))
  handle('sticker:export', (payload) => exportSticker(payload))
}

const hasSingleInstance = app.requestSingleInstanceLock()
if (!hasSingleInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  app.whenReady().then(() => {
    db.init()
    registerIpc()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  db.close()
  if (process.platform !== 'darwin') app.quit()
})
