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
    minWidth: 720,
    minHeight: 560,
    title: '爪印',
    icon: path.join(__dirname, 'renderer', 'assets', 'app-icon.png'),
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

  if (!path.isAbsolute(src)) throw new Error('照片路径不合法，请通过「选照片」按钮重新选择')
  const ext = path.extname(src).toLowerCase()
  if (!IMAGE_TYPES[ext]) throw new Error('只支持 png、jpg、webp 格式的照片')
  const stat = fs.statSync(src)
  if (!stat.isFile()) throw new Error('这不是一个图片文件')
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
    const result = await config.setBackground(target)
    removeOldBackground(result.previousBackgroundPath)
    return result
  } catch (err) {
    fs.rmSync(target, { force: true })
    throw err
  }
}

// 只清理本应用自己复制到 backgrounds 目录里的旧副本，绝不触碰目录外的文件。
function removeOldBackground(oldPath) {
  const source = String(oldPath || '').trim()
  if (!source) return
  const root = path.resolve(storeDir('backgrounds'))
  const resolved = path.resolve(source)
  const relative = path.relative(root, resolved)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return
  if (!/\.(png|jpe?g|webp)$/i.test(resolved)) return
  fs.rmSync(resolved, { force: true })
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
  let basePath = null
  try {
    // 若画布底图来自 AI 转绘，把底图也存进 photos，详情重绘 / 微信导出才不会退回真实照片。
    if (payload.baseDataUrl) basePath = writePng(payload.baseDataUrl, 'photos')
    return db.createSticker({
      ...payload,
      photo_path: basePath || payload.photo_path,
      file_path: filePath
    })
  } catch (err) {
    fs.rmSync(filePath, { force: true })
    if (basePath) fs.rmSync(basePath, { force: true })
    throw err
  }
}

function updateSticker(id, payload = {}) {
  const current = db.getSticker(id)
  let filePath = current.file_path
  let pendingNewFile = null
  if (payload.png) {
    pendingNewFile = writePng(payload.png, 'stickers')
    filePath = pendingNewFile
  }
  try {
    const updated = db.updateSticker(id, { ...payload, file_path: filePath })
    // 数据库更新成功后才删除旧图，避免更新失败时丢失原图。
    if (pendingNewFile && current.file_path !== pendingNewFile) {
      fs.rmSync(current.file_path, { force: true })
    }
    return updated
  } catch (err) {
    if (pendingNewFile) fs.rmSync(pendingNewFile, { force: true })
    throw err
  }
}

// 创建一整套系列（真实照片九宫格或 AI 转绘的 Q 版一套）：
// 先把每张成品 PNG 落盘，再事务写入 series + N 条 sticker，最多 12 张。
// 任一环节失败时清理本次写入的文件，避免产生孤儿文件。
function createSeries(payload = {}) {
  const meta = payload.meta || {}
  const items = Array.isArray(payload.items) ? payload.items.slice(0, 12) : []
  if (!items.length) throw new Error('这一套还没有生成成功，请重试')
  const written = []
  try {
    const fileItems = items.map((item) => {
      const filePath = writePng(item && item.png, 'stickers')
      written.push(filePath)
      // 卡通系列的 AI 底图单独落盘到 photos，作为这一张自己的 photo_path。
      // 详情重绘与微信目录导出都读它，才不会退回到真实照片。
      let photoPath = String(meta.photo_path || '')
      if (item && item.baseDataUrl) {
        const basePath = writePng(item.baseDataUrl, 'photos')
        written.push(basePath)
        photoPath = basePath
      }
      return {
        file_path: filePath,
        photo_path: photoPath,
        text: String((item && item.text) || '').slice(0, 40),
        template: String((item && item.template) || 'bottom'),
        font: String((item && item.font) || 'default'),
        border: String((item && item.border) || 'none')
      }
    })
    return db.createSeries(meta, fileItems)
  } catch (err) {
    for (const filePath of written) fs.rmSync(filePath, { force: true })
    throw err
  }
}

function deleteSeries(id) {
  const series = db.getSeries(id)
  // 软删除，不删除图片文件，避免误删用户数据；文件保留但不再被引用。
  return db.deleteSeries(series.id)
}

function safeExportName(input) {
  // 去掉路径分隔符、控制字符与 Windows 保留字符，限制长度，避免尾部空格/点。
  const cleaned = String(input == null ? '' : input)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
  return cleaned || '爪印表情'
}

async function exportSticker(payload = {}) {
  const matched = /^data:image\/png;base64,(.+)$/i.exec(String(payload.png || ''))
  if (!matched) throw new Error('表情包图片没有生成成功，请重试')
  const suggested = safeExportName(payload.fileName)
  const res = await dialog.showSaveDialog(win, {
    title: '导出表情包',
    defaultPath: `${suggested}.png`,
    filters: [{ name: 'PNG 图片', extensions: ['png'] }]
  })
  if (res.canceled || !res.filePath) return null
  let buffer
  try {
    buffer = Buffer.from(matched[1], 'base64')
  } catch {
    throw new Error('表情包图片数据无效，请重新生成后再导出')
  }
  fs.writeFileSync(res.filePath, buffer)
  return { filePath: res.filePath }
}

function decodePng(dataUrl, label) {
  const matched = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ''))
  if (!matched) throw new Error(`${label}没有生成成功，请重试`)
  try {
    return Buffer.from(matched[1].replace(/\s/g, ''), 'base64')
  } catch {
    throw new Error(`${label}数据无效，请重新生成后再导出`)
  }
}

// 微信表情开放平台目录：cover.png(240) + icon.png(50) + 1.png..N.png(240)。
async function exportWechat(payload = {}) {
  const items = Array.isArray(payload.items) ? payload.items.slice(0, 24) : []
  if (!items.length) throw new Error('没有可导出的表情包')
  if (!payload.cover || !payload.icon) throw new Error('封面或图标没有生成成功，请重试')

  const res = await dialog.showOpenDialog(win, {
    title: '选择导出位置（将在此处创建表情包目录）',
    buttonLabel: '导出到这里',
    properties: ['openDirectory', 'createDirectory']
  })
  if (res.canceled || !res.filePaths.length) return null

  const parent = res.filePaths[0]
  if (!path.isAbsolute(parent) || !fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
    throw new Error('导出位置不可用，请换一个文件夹')
  }
  const dirName = safeExportName(payload.folderName)
  const target = path.join(parent, dirName)
  // 防止覆盖已有目录：若同名目录已存在，追加时间戳后缀。
  const finalDir = fs.existsSync(target) ? `${target}-${Date.now()}` : target
  fs.mkdirSync(finalDir, { recursive: true })

  const written = []
  try {
    const cover = decodePng(payload.cover, '封面')
    const icon = decodePng(payload.icon, '图标')
    fs.writeFileSync(path.join(finalDir, 'cover.png'), cover)
    written.push(path.join(finalDir, 'cover.png'))
    fs.writeFileSync(path.join(finalDir, 'icon.png'), icon)
    written.push(path.join(finalDir, 'icon.png'))
    items.forEach((item, index) => {
      const buffer = decodePng(item.png, `第 ${index + 1} 张表情`)
      const name = `${index + 1}.png`
      fs.writeFileSync(path.join(finalDir, name), buffer)
      written.push(path.join(finalDir, name))
    })
    // 附带一份简单说明，方便归档核对。
    fs.writeFileSync(
      path.join(finalDir, '说明.txt'),
      `表情包名称：${dirName}\n表情数量：${items.length}\n封面：cover.png (240×240)\n图标：icon.png (50×50)\n表情：1.png ~ ${items.length}.png (240×240)\n由「爪印」生成\n`,
      'utf8'
    )
    written.push(path.join(finalDir, '说明.txt'))
    return { dir: finalDir, count: items.length }
  } catch (err) {
    // 失败时只清理本次新建目录里我们刚写的文件，不触碰用户已有内容。
    for (const filePath of written) fs.rmSync(filePath, { force: true })
    if (fs.existsSync(finalDir) && finalDir !== target) {
      try { fs.rmdirSync(finalDir) } catch { /* ignore */ }
    }
    throw err
  }
}

function registerIpc() {
  handle('config:get', () => config.status())
  handle('config:save', (payload) => config.save(payload))
  handle('background:pick', () => pickBackground())
  handle('background:reset', async () => {
    const result = await config.setBackground('')
    removeOldBackground(result.previousBackgroundPath)
    return result
  })
  handle('ai:test', () => ai.testConnection())
  handle('ai:analyze', (payload) => ai.analyzePhoto(payload || {}))
  handle('ai:captions', (payload) => ai.moreCaptions(payload || {}))
  handle('ai:edit', (payload) => ai.editByChat(payload || {}))
  handle('ai:logs', () => db.recentAiLogs(6))
  // 图像通道：API Key 只在主进程内取出，渲染层只传照片 dataURL 与固定白名单参数。
  handle('ai:stylize', (payload) => ai.stylizePet(payload || {}))
  handle('ai:cartoon-frame', (payload) => ai.generateCartoonFrame(payload || {}))
  handle('ai:probe-image', () => ai.probeImage())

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

  handle('series:list', () => db.listSeries())
  handle('series:get', (id) => db.getSeries(id))
  handle('series:create', (payload) => createSeries(payload || {}))
  handle('series:remove', (id) => deleteSeries(id))
  handle('export:wechat', (payload) => exportWechat(payload || {}))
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
