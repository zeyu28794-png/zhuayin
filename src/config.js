const fs = require('node:fs')
const path = require('node:path')
const { app, safeStorage } = require('electron')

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
  cache = { baseUrl: raw.baseUrl || '', model: raw.model || '', apiKey, backgroundPath: raw.backgroundPath || '' }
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
  const incoming = String(payload.apiKey == null ? '' : payload.apiKey).trim()
  const apiKey = incoming || current.apiKey

  const data = { baseUrl, model }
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
  const nextPath = String(backgroundPath || '').trim()
  if (nextPath) raw.backgroundPath = nextPath
  else delete raw.backgroundPath
  fs.writeFileSync(configFile(), JSON.stringify(raw, null, 2), 'utf8')
  cache = null
  return status()
}

async function status() {
  const cfg = await read()
  return {
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    backgroundPath: cfg.backgroundPath,
    hasKey: Boolean(cfg.apiKey),
    configured: Boolean(cfg.baseUrl && cfg.model && cfg.apiKey),
    encrypted: await encryptionReady()
  }
}

async function secret() {
  return read()
}

module.exports = { status, save, setBackground, secret }
