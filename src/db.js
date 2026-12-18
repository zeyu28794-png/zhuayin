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
  file_path   TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_sticker_live ON sticker(deleted_at, created_at DESC);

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

const LIST_SQL = `SELECT s.id, s.pet_id, s.photo_path, s.text, s.template, s.expression, s.tags,
                         s.file_path, s.created_at, s.updated_at,
                         COALESCE(p.name, NULLIF(s.pet_name_override, '')) AS pet_name
                    FROM sticker s
                    LEFT JOIN pet p ON p.id = s.pet_id
                   WHERE s.deleted_at IS NULL`

function listStickers(query = {}) {
  const keyword = String(query.keyword || '').trim()
  const petId = query.petId ? Number(query.petId) : null
  let sql = LIST_SQL
  const params = []
  if (keyword) {
    sql += ` AND (s.text LIKE ? OR IFNULL(s.tags, '') LIKE ? OR IFNULL(s.expression, '') LIKE ?)`
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`)
  }
  if (petId) {
    sql += ' AND s.pet_id = ?'
    params.push(petId)
  }
  sql += ' ORDER BY s.created_at DESC, s.id DESC'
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
  const filePath = String(payload.file_path || '').trim()
  if (!filePath) throw new Error('表情包图片没有生成成功，请重试')
  const petId = payload.pet_id ? Number(payload.pet_id) : null
  if (petId) {
    const exists = db.prepare('SELECT id FROM pet WHERE id = ?').get(petId)
    if (!exists) throw new Error('所选宠物档案不存在，请刷新后重新选择')
  }
  const stamp = now()
  const info = db
    .prepare(
      `INSERT INTO sticker (pet_id, pet_name_override, photo_path, text, template, expression, tags, file_path, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .run(petId, petName, String(payload.photo_path || '') || null, text, template, expression, tags, filePath, stamp, stamp)
  return getSticker(Number(info.lastInsertRowid))
}

function updateSticker(id, payload = {}) {
  const current = getSticker(id)
  const text = String(payload.text == null ? current.text : payload.text).trim().slice(0, 40)
  const template = String(payload.template || current.template)
  const expression = String(payload.expression == null ? current.expression || '' : payload.expression).trim() || null
  const tags = String(payload.tags == null ? current.tags || '' : payload.tags).trim() || null
  const filePath = String(payload.file_path || current.file_path)
  db.prepare(
    `UPDATE sticker SET text = ?, template = ?, expression = ?, tags = ?, file_path = ?, updated_at = ? WHERE id = ?`
  ).run(text, template, expression, tags, filePath, now(), current.id)
  return getSticker(current.id)
}

function deleteSticker(id) {
  const current = getSticker(id)
  db.prepare('UPDATE sticker SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), current.id)
  return { id: current.id }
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
  logAiCall,
  recentAiLogs
}
