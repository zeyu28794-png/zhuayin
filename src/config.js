const fs = require('node:fs')
const path = require('node:path')
const { app, safeStorage } = require('electron')

// 文本模型（写文案）与图像模型（把照片转绘成 Q 版卡通形象）是两个不同的模型：
// 阿里云百炼的 OpenAI 兼容端点里，出图走 /images/generations，模型名是 qwen-image-*。
const DEFAULT_IMAGE_MODEL = 'qwen-image-3.0-pro'
// 出图尺寸是耗时的主要变量之一，白名单防止任意字符串把图像接口打挂。
const IMAGE_SIZES = ['1024x1024', '768x768', '512x512']
const DEFAULT_IMAGE_SIZE = '1024x1024'

let cache = null

function configFile() {
  return path.join(app.getPath('userData'), 'config.json')
}

async function encryptionReady() {
  if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
    return safeStorage.isAsyncEncryptionAvailable()
  }
  return safeStorage.isEncryptionAvailable()
}

async function encryptKey(text) {
  if (typeof safeStorage.encryptStringAsync === 'function' && (await encryptionReady())) {
    return (await safeStorage.encryptStringAsync(text)).toString('base64')
  }
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(text).toString('base64')
  }
  return null
}

async function decryptKey(encoded) {
  const buffer = Buffer.from(encoded, 'base64')
  const normalize = (value) => {
    if (typeof value === 'string') return value
    if (value && typeof value === 'object' && typeof value.result === 'string') return value.result
    return ''
  }
  try {
    if (typeof safeStorage.decryptStringAsync === 'function') {
      return normalize(await safeStorage.decryptStringAsync(buffer))
    }
    return normalize(safeStorage.decryptString(buffer))
  } catch {
    return ''
  }
}

async function read() {
  if (cache) return cache
  let raw = {}
  try {
    raw = JSON.parse(fs.readFileSync(configFile(), 'utf8'))
  } catch {
    raw = {}
  }
  let apiKey = ''
  if (raw.apiKeyEnc) {
    apiKey = await decryptKey(raw.apiKeyEnc)
  } else if (raw.apiKeyPlain) {
    apiKey = raw.apiKeyPlain
  }
  cache = {
    baseUrl: raw.baseUrl || '',
    model: raw.model || '',
    imageModel: raw.imageModel || DEFAULT_IMAGE_MODEL,
    imageSize: IMAGE_SIZES.includes(raw.imageSize) ? raw.imageSize : DEFAULT_IMAGE_SIZE,
    apiKey,
    backgroundPath: raw.backgroundPath || ''
  }
  return cache
}

function normalizeBaseUrl(input) {
  let url = String(input || '').trim()
  if (!url) return ''
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url
  url = url.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '')
  try {
    const parsed = new URL(url)
    const pathname = parsed.pathname.replace(/\/+$/, '')
    if (pathname === '' || pathname === '/' || pathname === '/compatible-mode') {
      parsed.pathname = '/compatible-mode/v1'
      return parsed.toString().replace(/\/$/, '')
    }
    return url
  } catch {
    return url
  }
}

async function save(payload = {}) {
  const current = await read()
  const baseUrl = normalizeBaseUrl(payload.baseUrl == null ? current.baseUrl : payload.baseUrl)
  const model = String(payload.model == null ? current.model : payload.model).trim()
  const imageModel = String(payload.imageModel == null ? current.imageModel : payload.imageModel).trim() || DEFAULT_IMAGE_MODEL
  const incoming = String(payload.apiKey == null ? '' : payload.apiKey).trim()
  const apiKey = incoming || current.apiKey

  const imageSize = IMAGE_SIZES.includes(payload.imageSize) ? payload.imageSize : current.imageSize
  const data = { baseUrl, model, imageModel, imageSize }
  if (current.backgroundPath) data.backgroundPath = current.backgroundPath
  if (apiKey) {
    const encrypted = await encryptKey(apiKey)
    if (encrypted) data.apiKeyEnc = encrypted
    else data.apiKeyPlain = apiKey
  }
  fs.writeFileSync(configFile(), JSON.stringify(data, null, 2), 'utf8')
  cache = null
  return status()
}

async function setBackground(backgroundPath) {
  let raw = {}
  try {
    raw = JSON.parse(fs.readFileSync(configFile(), 'utf8'))
  } catch {
    raw = {}
  }
  const oldPath = raw.backgroundPath || ''
  const nextPath = String(backgroundPath || '').trim()
  if (nextPath) raw.backgroundPath = nextPath
  else delete raw.backgroundPath
  fs.writeFileSync(configFile(), JSON.stringify(raw, null, 2), 'utf8')
  cache = null
  const result = await status()
  result.previousBackgroundPath = oldPath !== nextPath ? oldPath : ''
  return result
}

async function status() {
  const cfg = await read()
  return {
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    imageModel: cfg.imageModel,
    imageSize: cfg.imageSize,
    backgroundPath: cfg.backgroundPath,
    hasKey: Boolean(cfg.apiKey),
    configured: Boolean(cfg.baseUrl && cfg.model && cfg.apiKey),
    // 图像能力与文本能力分开判断：只要地址、Key 和图像模型齐了就能生成 Q 版卡通形象。
    imageConfigured: Boolean(cfg.baseUrl && cfg.imageModel && cfg.apiKey),
    encrypted: await encryptionReady()
  }
}

async function secret() {
  return read()
}

module.exports = { status, save, setBackground, secret, DEFAULT_IMAGE_MODEL, IMAGE_SIZES, DEFAULT_IMAGE_SIZE }
