const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')
const { DatabaseSync } = require('node:sqlite')

let db = null

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pet (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  species    TEXT NOT NULL DEFAULT '猫',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pet_name ON pet(name);

CREATE TABLE IF NOT EXISTS sticker (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pet_id      INTEGER REFERENCES pet(id) ON DELETE SET NULL,
  pet_name_override TEXT,
  photo_path  TEXT,
  text        TEXT NOT NULL DEFAULT '',
  template    TEXT NOT NULL DEFAULT 'bottom',
  expression  TEXT,
  tags        TEXT,
  font        TEXT NOT NULL DEFAULT 'default',
  border      TEXT NOT NULL DEFAULT 'none',
  series_id   INTEGER,
  file_path   TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_sticker_live ON sticker(deleted_at, created_at DESC);

CREATE TABLE IF NOT EXISTS series (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  photo_path  TEXT,
  pet_id      INTEGER REFERENCES pet(id) ON DELETE SET NULL,
  pet_name_override TEXT,
  expression  TEXT,
  tags        TEXT,
  count       INTEGER NOT NULL DEFAULT 9,
  style       TEXT NOT NULL DEFAULT 'photo',
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_series_live ON series(deleted_at, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_type  TEXT NOT NULL,
  model      TEXT,
  status     TEXT NOT NULL,
  error      TEXT,
  created_at TEXT NOT NULL
);
`

function now() {
  return new Date().toISOString()
}

function init() {
  const file = path.join(app.getPath('userData'), 'data', 'pawmeme.db')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec(SCHEMA)
  const stickerColumns = db.prepare('PRAGMA table_info(sticker)').all().map((column) => column.name)
  if (!stickerColumns.includes('pet_name_override')) {
    db.exec('ALTER TABLE sticker ADD COLUMN pet_name_override TEXT')
  }
  if (!stickerColumns.includes('font')) {
    db.exec("ALTER TABLE sticker ADD COLUMN font TEXT NOT NULL DEFAULT 'default'")
  }
  if (!stickerColumns.includes('border')) {
    db.exec("ALTER TABLE sticker ADD COLUMN border TEXT NOT NULL DEFAULT 'none'")
  }
  if (!stickerColumns.includes('series_id')) {
    db.exec('ALTER TABLE sticker ADD COLUMN series_id INTEGER')
  }
  // series_id 列在新旧库都已存在后再建索引，避免旧库迁移时因列缺失而失败。
  db.exec('CREATE INDEX IF NOT EXISTS idx_sticker_series ON sticker(series_id, deleted_at)')
  const seriesColumns = db.prepare('PRAGMA table_info(series)').all().map((column) => column.name)
  if (!seriesColumns.includes('style')) {
    db.exec("ALTER TABLE series ADD COLUMN style TEXT NOT NULL DEFAULT 'photo'")
  }
  return file
}

function close() {
  if (db) {
    db.close()
    db = null
  }
}

/* ---------------- 宠物 ---------------- */

function listPets() {
  return db
    .prepare(
      `SELECT p.id, p.name, p.species, p.created_at,
              (SELECT COUNT(*) FROM sticker s WHERE s.pet_id = p.id AND s.deleted_at IS NULL) AS used
         FROM pet p
        ORDER BY p.id`
    )
    .all()
}

function createPet(rawName, rawSpecies) {
  const name = String(rawName == null ? '' : rawName).trim()
  const species = String(rawSpecies == null ? '' : rawSpecies).trim()
  if (!name) throw new Error('宠物名字不能为空')
  if (name.length > 12) throw new Error('宠物名字不要超过 12 个字')
  if (!species) throw new Error('宠物类别不能为空')
  if (species.length > 20) throw new Error('宠物类别不要超过 20 个字')
  const dup = db.prepare('SELECT id FROM pet WHERE name = ?').get(name)
  if (dup) throw new Error(`已经有叫「${name}」的档案了，换个名字吧`)
  const info = db.prepare('INSERT INTO pet (name, species, created_at) VALUES (?, ?, ?)').run(name, species, now())
  return { id: Number(info.lastInsertRowid), name, species }
}

function deletePet(id) {
  const target = db.prepare('SELECT id, name FROM pet WHERE id = ?').get(Number(id))
  if (!target) throw new Error('这个宠物档案不存在，可能已被删除')
  const used = db.prepare('SELECT COUNT(*) AS n FROM sticker WHERE pet_id = ? AND deleted_at IS NULL').get(target.id).n
  if (used > 0) throw new Error(`「${target.name}」名下还有 ${used} 个表情包，先删掉表情包再删除档案`)
  db.prepare('DELETE FROM pet WHERE id = ?').run(target.id)
  return { id: target.id }
}

/* ---------------- 表情包 ---------------- */

const LIST_SQL = `SELECT s.id, s.pet_id, s.pet_name_override, s.photo_path, s.text, s.template, s.expression, s.tags,
                         s.font, s.border, s.series_id, s.file_path, s.created_at, s.updated_at,
                         COALESCE(p.name, NULLIF(s.pet_name_override, '')) AS pet_name
                    FROM sticker s
                    LEFT JOIN pet p ON p.id = s.pet_id
                   WHERE s.deleted_at IS NULL`

function listStickers(query = {}) {
  const keyword = String(query.keyword || '').trim()
  const petId = query.petId ? Number(query.petId) : null
  const emotion = String(query.emotion || '').trim()
  const seriesId = query.seriesId ? Number(query.seriesId) : null
  let sql = LIST_SQL
  const params = []
  if (keyword) {
    sql += ` AND (s.text LIKE ? OR IFNULL(s.tags, '') LIKE ? OR IFNULL(s.expression, '') LIKE ?)`
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`)
  }
  if (emotion) {
    sql += ' AND s.expression = ?'
    params.push(emotion)
  }
  if (seriesId) {
    sql += ' AND s.series_id = ?'
    params.push(seriesId)
  }
  if (petId) {
    const pet = db.prepare('SELECT name FROM pet WHERE id = ?').get(petId)
    if (pet) {
      sql += ' AND (s.pet_id = ? OR (s.pet_id IS NULL AND s.pet_name_override = ?))'
      params.push(petId, pet.name)
    } else {
      sql += ' AND s.pet_id = ?'
      params.push(petId)
    }
  }
  // 库页要「最新在前」；系列内要按生成顺序（第 1 张、第 2 张…），否则一整套会被倒着展示。
  sql += seriesId ? ' ORDER BY s.id ASC' : ' ORDER BY s.created_at DESC, s.id DESC'
  return db.prepare(sql).all(...params)
}

function getSticker(id) {
  const row = db.prepare(`${LIST_SQL} AND s.id = ?`).get(Number(id))
  if (!row) throw new Error('这个表情包不存在，可能已被删除')
  return row
}

function createSticker(payload = {}) {
  const text = String(payload.text == null ? '' : payload.text).trim().slice(0, 40)
  const template = String(payload.template || 'bottom')
  const expression = String(payload.expression || '').trim() || null
  const tags = String(payload.tags || '').trim() || null
  const petName = String(payload.pet_name_override || '').trim().slice(0, 24) || null
  const font = String(payload.font || 'default')
  const border = String(payload.border || 'none')
  const filePath = String(payload.file_path || '').trim()
  if (!filePath) throw new Error('表情包图片没有生成成功，请重试')
  const petId = payload.pet_id ? Number(payload.pet_id) : null
  if (petId) {
    const exists = db.prepare('SELECT id FROM pet WHERE id = ?').get(petId)
    if (!exists) throw new Error('所选宠物档案不存在，请刷新后重新选择')
  }
  const seriesId = payload.series_id ? Number(payload.series_id) : null
  const stamp = now()
  const info = db
    .prepare(
      `INSERT INTO sticker (pet_id, pet_name_override, photo_path, text, template, expression, tags, font, border, series_id, file_path, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .run(petId, petName, String(payload.photo_path || '') || null, text, template, expression, tags, font, border, seriesId, filePath, stamp, stamp)
  return getSticker(Number(info.lastInsertRowid))
}

function updateSticker(id, payload = {}) {
  const current = getSticker(id)
  const text = String(payload.text == null ? current.text : payload.text).trim().slice(0, 40)
  const template = String(payload.template || current.template)
  const expression = String(payload.expression == null ? current.expression || '' : payload.expression).trim() || null
  const tags = String(payload.tags == null ? current.tags || '' : payload.tags).trim() || null
  const font = String(payload.font == null ? current.font || 'default' : payload.font)
  const border = String(payload.border == null ? current.border || 'none' : payload.border)
  const filePath = String(payload.file_path || current.file_path)

  let petId = current.pet_id || null
  let petName = current.pet_name_override || null
  if (Object.prototype.hasOwnProperty.call(payload, 'pet_id') || Object.prototype.hasOwnProperty.call(payload, 'pet_name_override')) {
    petId = payload.pet_id ? Number(payload.pet_id) : null
    petName = String(payload.pet_name_override || '').trim().slice(0, 24) || null
    if (petId) {
      const exists = db.prepare('SELECT id FROM pet WHERE id = ?').get(petId)
      if (!exists) throw new Error('所选宠物档案不存在，请刷新后重新选择')
      petName = null
    }
  }

  db.prepare(
    `UPDATE sticker SET pet_id = ?, pet_name_override = ?, text = ?, template = ?, expression = ?, tags = ?, font = ?, border = ?, file_path = ?, updated_at = ? WHERE id = ?`
  ).run(petId, petName, text, template, expression, tags, font, border, filePath, now(), current.id)
  return getSticker(current.id)
}

function deleteSticker(id) {
  const current = getSticker(id)
  db.prepare('UPDATE sticker SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), current.id)
  return { id: current.id }
}

/* ---------------- 九宫格系列 ---------------- */

const SERIES_SQL = `SELECT sr.id, sr.name, sr.photo_path, sr.pet_id, sr.pet_name_override, sr.expression, sr.tags,
                           sr.count, sr.style, sr.created_at,
                           COALESCE(p.name, NULLIF(sr.pet_name_override, '')) AS pet_name
                      FROM series sr
                      LEFT JOIN pet p ON p.id = sr.pet_id
                     WHERE sr.deleted_at IS NULL`

function listSeries() {
  return db
    .prepare(
      `SELECT sr.id, sr.name, sr.count, sr.style, sr.created_at, sr.expression,
              COALESCE(p.name, NULLIF(sr.pet_name_override, '')) AS pet_name,
              (SELECT s2.file_path FROM sticker s2 WHERE s2.series_id = sr.id AND s2.deleted_at IS NULL ORDER BY s2.id LIMIT 1) AS cover_path,
              (SELECT COUNT(*) FROM sticker s2 WHERE s2.series_id = sr.id AND s2.deleted_at IS NULL) AS live_count
         FROM series sr
         LEFT JOIN pet p ON p.id = sr.pet_id
        WHERE sr.deleted_at IS NULL
        ORDER BY sr.created_at DESC, sr.id DESC`
    )
    .all()
}

function getSeries(id) {
  const row = db.prepare(`${SERIES_SQL} AND sr.id = ?`).get(Number(id))
  if (!row) throw new Error('这个系列不存在，可能已被删除')
  return row
}

// items: [{ file_path, photo_path?, text, template, font, border }]
// style: photo（真实照片九宫格）| cartoon（AI 转绘的 Q 版一套）
// 卡通系列的每张 sticker 用自己的 photo_path 指向 AI 底图，重绘/导出时仍是 Q 版形象。
function createSeries(meta = {}, items = []) {
  const list = Array.isArray(items) ? items.slice(0, 12) : []
  if (!list.length) throw new Error('这一套还没有生成成功，请重试')
  const style = meta.style === 'cartoon' ? 'cartoon' : 'photo'
  const defaultName = style === 'cartoon' ? 'Q 版一套' : '九宫格'
  const name = String(meta.name || defaultName).trim().slice(0, 40) || defaultName
  const petId = meta.pet_id ? Number(meta.pet_id) : null
  if (petId) {
    const exists = db.prepare('SELECT id FROM pet WHERE id = ?').get(petId)
    if (!exists) throw new Error('所选宠物档案不存在，请刷新后重新选择')
  }
  const expression = String(meta.expression || '').trim() || null
  const tags = String(meta.tags || '').trim() || null
  const petName = String(meta.pet_name_override || '').trim().slice(0, 24) || null
  const stamp = now()
  const run = db.prepare(
    `INSERT INTO series (name, photo_path, pet_id, pet_name_override, expression, tags, count, style, created_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  )
  const insertSticker = db.prepare(
    `INSERT INTO sticker (pet_id, pet_name_override, photo_path, text, template, expression, tags, font, border, series_id, file_path, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  )
  db.exec('BEGIN')
  try {
    const info = run.run(name, String(meta.photo_path || '') || null, petId, petId ? null : petName, expression, tags, list.length, style, stamp)
    const seriesId = Number(info.lastInsertRowid)
    for (const item of list) {
      insertSticker.run(
        petId,
        petId ? null : petName,
        String(item.photo_path || meta.photo_path || '') || null,
        String(item.text || '').trim().slice(0, 40),
        String(item.template || 'bottom'),
        expression,
        tags,
        String(item.font || 'default'),
        String(item.border || 'none'),
        seriesId,
        String(item.file_path || '').trim(),
        stamp,
        stamp
      )
    }
    db.exec('COMMIT')
    return getSeries(seriesId)
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* ignore */ }
    throw err
  }
}

function deleteSeries(id) {
  const target = getSeries(Number(id))
  const stamp = now()
  db.exec('BEGIN')
  try {
    db.prepare('UPDATE series SET deleted_at = ? WHERE id = ?').run(stamp, target.id)
    db.prepare('UPDATE sticker SET deleted_at = ?, updated_at = ? WHERE series_id = ? AND deleted_at IS NULL').run(stamp, stamp, target.id)
    db.exec('COMMIT')
    return { id: target.id }
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* ignore */ }
    throw err
  }
}

/* ---------------- AI 调用记录 ---------------- */

function logAiCall(taskType, model, status, error) {
  db.prepare('INSERT INTO ai_log (task_type, model, status, error, created_at) VALUES (?, ?, ?, ?, ?)').run(
    taskType,
    model || null,
    status,
    error || null,
    now()
  )
}

function recentAiLogs(limit = 8) {
  return db.prepare('SELECT task_type, model, status, error, created_at FROM ai_log ORDER BY id DESC LIMIT ?').all(Number(limit))
}

module.exports = {
  init,
  close,
  listPets,
  createPet,
  deletePet,
  listStickers,
  getSticker,
  createSticker,
  updateSticker,
  deleteSticker,
  listSeries,
  getSeries,
  createSeries,
  deleteSeries,
  logAiCall,
  recentAiLogs
}
