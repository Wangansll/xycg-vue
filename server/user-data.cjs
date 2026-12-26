// server/user-data.cjs —— 登录用户的个人数据云同步（整体快照 + 乐观锁版本号）
//
// 路由（由 server/api.cjs 挂载 /api/user-data）：
//   GET    /api/user-data  读取当前登录用户的数据；无记录时 data/revision/updatedAt 为 null/0/null
//   PUT    /api/user-data  body { data, baseRevision? }，整体保存
//   DELETE /api/user-data  删除当前登录用户的数据；返回 { ok: true }
//
// 数据约定（PUT 的 data 必须为 JSON 对象）：
// - 仅允许读写当前登录用户（requireUser 返回的 user.id）自己的记录，用户之间互不可见。
// - 只接受以下字段；其余未列出的字段（含嵌套字段）一律忽略、不落库：
//     profile       { name: string(≤100), klass: string(≤100) }
//     timetable     { list: Course[](≤200), week: 1..30 }
//                   Course = { id(≤64), n(1..80), t(≤40), r(≤60), day 1..7, s 1..5, span 1..5,
//                              w: number[](1..30，最多 30 个), c(≤16) }
//     favorites     { kb?, dish?, opp? }，每类 SavedItem[]（≤200）
//                   SavedItem = { type: 'kb'|'dish'|'opp', id: string(≤128)|number, name: string(≤200), ts: number }
//     history       SavedItem[]（≤100）
//     gpa           任意合法 JSON（限嵌套 32 层 / 200000 个节点）
//     guideProgress 任意合法 JSON（限嵌套 32 层 / 200000 个节点）
// - 整个 data 禁止 __proto__ / constructor / prototype 键；JSON.stringify 后不超过 512KB。
// - 请求体不超过 600KB。
// - baseRevision 为有限数字且云端已有记录、版本不一致时返回 409（带最新云端数据，不覆盖）；
//   云端无记录时创建 revision=1；正常保存 revision+1。不传（或不是数字）baseRevision 时最后写入覆盖。
// - 日志只记录错误 message，不记录用户数据。
const db = require('./mysql-db.cjs')
const auth = require('./auth-mysql.cjs')
const stepup = require('./stepup.cjs')

const ROUTE = '/api/user-data'
const ALLOWED_ROLES = ['user', 'editor', 'admin']
const MAX_BODY_BYTES = 600 * 1024
const MAX_DATA_BYTES = 512 * 1024
const MAX_DEPTH = 32
const MAX_NODES = 200000
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const SAVED_TYPES = ['kb', 'dish', 'opp']
const MAX_COURSES = 200
const MAX_FAVORITES_PER_TYPE = 200
const MAX_HISTORY = 100
const MAX_SAVE_ATTEMPTS = 6

class InputError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'InputError'
    this.status = status
    this.expose = true
  }
}

function errorPayload(message, extra) {
  return Object.assign({ ok: false, error: message, message }, extra || {})
}

function badRequest(message) {
  throw new InputError(400, message)
}

function hasOwn(target, key) {
  return Object.prototype.hasOwnProperty.call(target, key)
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 规范化 pathname：去掉查询串与末尾斜杠。 */
function cleanPath(pathname) {
  let p = String(pathname || '').split('?')[0]
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return p || '/'
}

/** 读取 JSON 请求体；超过 MAX_BODY_BYTES 时拒绝并停止累积（不销毁连接，保证 413 能送达）。 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      fn(value)
    }
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0
        finish(reject, new InputError(413, '请求体太大（上限约 600KB，data 上限 512KB）'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      try {
        finish(resolve, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch (e) {
        finish(reject, new InputError(400, '请求不是 JSON'))
      }
    })
    req.on('error', (error) => finish(reject, error))
    req.on('aborted', () => finish(reject, new InputError(400, '请求已中止')))
  })
}

/* ---------------------------- data 结构校验 ---------------------------- */

function readString(value, label, max, min) {
  if (typeof value !== 'string') badRequest(label + ' 必须是字符串')
  if (value.length < min) badRequest(label + ' 不能为空')
  if (value.length > max) badRequest(label + ' 长度不能超过 ' + max + ' 个字符')
  return value
}

function readInt(value, label, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    badRequest(label + ' 必须是 ' + min + '-' + max + ' 之间的整数')
  }
  return value
}

/**
 * 迭代遍历整份 data：拒绝危险键名，限制嵌套层级与节点数。
 * 用显式栈而不是递归，避免深层嵌套把调用栈撑爆。
 */
function assertSafeJson(root) {
  const stack = [{ value: root, depth: 0 }]
  let visited = 0
  while (stack.length) {
    const item = stack.pop()
    const value = item.value
    const depth = item.depth
    visited += 1
    if (visited > MAX_NODES) badRequest('数据条目过多（最多 ' + MAX_NODES + ' 个节点）')
    if (value === null || typeof value === 'string' || typeof value === 'boolean') continue
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) badRequest('数据包含非法数字')
      continue
    }
    if (typeof value !== 'object') badRequest('数据包含不支持的取值')
    if (depth >= MAX_DEPTH) badRequest('数据嵌套层级过深（最多 ' + MAX_DEPTH + ' 层）')
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) stack.push({ value: value[i], depth: depth + 1 })
      continue
    }
    const keys = Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i -= 1) {
      const key = keys[i]
      if (RESERVED_KEYS.has(key)) badRequest('数据包含不允许的字段名：' + key)
      stack.push({ value: value[key], depth: depth + 1 })
    }
  }
}

function sanitizeProfile(value) {
  if (!isPlainObject(value)) badRequest('profile 必须是 JSON 对象')
  const out = {}
  if (hasOwn(value, 'name')) out.name = readString(value.name, 'profile.name', 100, 0)
  if (hasOwn(value, 'klass')) out.klass = readString(value.klass, 'profile.klass', 100, 0)
  return out
}

function sanitizeCourse(value, label) {
  if (!isPlainObject(value)) badRequest(label + ' 必须是对象')
  const out = {}
  if (hasOwn(value, 'id')) out.id = readString(value.id, label + '.id', 64, 1)
  out.n = readString(value.n, label + '.n', 80, 1)
  if (hasOwn(value, 't')) out.t = readString(value.t, label + '.t', 40, 0)
  if (hasOwn(value, 'r')) out.r = readString(value.r, label + '.r', 60, 0)
  if (hasOwn(value, 'day')) out.day = readInt(value.day, label + '.day', 1, 7)
  if (hasOwn(value, 's')) out.s = readInt(value.s, label + '.s', 1, 5)
  if (hasOwn(value, 'span')) out.span = readInt(value.span, label + '.span', 1, 5)
  if (hasOwn(value, 'w')) {
    if (!Array.isArray(value.w)) badRequest(label + '.w 必须是数组')
    if (value.w.length > 30) badRequest(label + '.w 最多包含 30 个周次')
    out.w = value.w.map((week, index) => readInt(week, label + '.w[' + index + ']', 1, 30))
  }
  if (hasOwn(value, 'c')) out.c = readString(value.c, label + '.c', 16, 1)
  if (out.s !== undefined && out.span !== undefined && out.s + out.span - 1 > 5) {
    badRequest(label + ' 的节次超出 1-5 大节')
  }
  return out
}

function sanitizeTimetable(value) {
  if (!isPlainObject(value)) badRequest('timetable 必须是 JSON 对象')
  const out = {}
  if (hasOwn(value, 'list')) {
    if (!Array.isArray(value.list)) badRequest('timetable.list 必须是数组')
    if (value.list.length > MAX_COURSES) badRequest('timetable.list 最多保存 ' + MAX_COURSES + ' 门课程')
    out.list = value.list.map((course, index) => sanitizeCourse(course, 'timetable.list[' + index + ']'))
  }
  if (hasOwn(value, 'week')) out.week = readInt(value.week, 'timetable.week', 1, 30)
  return out
}

function sanitizeSavedItem(value, label) {
  if (!isPlainObject(value)) badRequest(label + ' 必须是对象')
  const out = {}
  if (SAVED_TYPES.indexOf(value.type) < 0) badRequest(label + '.type 只能是 kb、dish 或 opp')
  out.type = value.type
  if (typeof value.id === 'string') out.id = readString(value.id, label + '.id', 128, 1)
  else if (typeof value.id === 'number' && Number.isFinite(value.id)) out.id = value.id
  else badRequest(label + '.id 必须是字符串或数字')
  out.name = readString(value.name, label + '.name', 200, 0)
  if (typeof value.ts !== 'number' || !Number.isFinite(value.ts)) {
    badRequest(label + '.ts 必须是数字时间戳')
  }
  out.ts = value.ts
  return out
}

function sanitizeFavorites(value) {
  if (!isPlainObject(value)) badRequest('favorites 必须是 JSON 对象')
  const out = {}
  SAVED_TYPES.forEach((type) => {
    if (!hasOwn(value, type)) return
    const list = value[type]
    if (!Array.isArray(list)) badRequest('favorites.' + type + ' 必须是数组')
    if (list.length > MAX_FAVORITES_PER_TYPE) {
      badRequest('favorites.' + type + ' 最多保存 ' + MAX_FAVORITES_PER_TYPE + ' 条')
    }
    out[type] = list.map((item, index) => sanitizeSavedItem(item, 'favorites.' + type + '[' + index + ']'))
  })
  return out
}

function sanitizeHistory(value) {
  if (!Array.isArray(value)) badRequest('history 必须是数组')
  if (value.length > MAX_HISTORY) badRequest('history 最多保存 ' + MAX_HISTORY + ' 条')
  return value.map((item, index) => sanitizeSavedItem(item, 'history[' + index + ']'))
}

/** 校验并规整 data：只保留已知字段；未知字段直接丢弃（不落库）。 */
function sanitizeData(input) {
  assertSafeJson(input)
  const out = {}
  if (hasOwn(input, 'profile')) out.profile = sanitizeProfile(input.profile)
  if (hasOwn(input, 'timetable')) out.timetable = sanitizeTimetable(input.timetable)
  if (hasOwn(input, 'favorites')) out.favorites = sanitizeFavorites(input.favorites)
  if (hasOwn(input, 'history')) out.history = sanitizeHistory(input.history)
  if (hasOwn(input, 'gpa')) out.gpa = input.gpa
  if (hasOwn(input, 'guideProgress')) out.guideProgress = input.guideProgress
  return out
}

/* ---------------------------- 数据库读写 ---------------------------- */

/** mysql2 对 JSON 列可能返回对象（MySQL）或字符串（MariaDB），统一转成对象；坏数据返回 null。 */
function parseJsonColumn(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch (e) {
      return null
    }
  }
  if (typeof value === 'object') return value
  return null
}

/** 时间统一输出 'YYYY-MM-DD HH:MM:SS'（UTC）字符串；兼容 Date / 字符串。 */
function timeText(value) {
  if (!value) return null
  if (value instanceof Date) return db.dbNow(value)
  const text = String(value)
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(text)) {
    return text.slice(0, 10) + ' ' + text.slice(11, 19)
  }
  return text
}

function cloudState(row) {
  if (!row) return { data: null, revision: 0, updatedAt: null }
  const parsed = parseJsonColumn(row.data)
  const revision = Number(row.revision)
  return {
    data: row.deleted ? null : isPlainObject(parsed) ? parsed : null,
    revision: Number.isFinite(revision) && revision >= 0 ? Math.floor(revision) : 0,
    updatedAt: timeText(row.updated_at),
    deleted: Boolean(row.deleted),
  }
}

async function readRow(userId) {
  const rows = await db.query(
    'SELECT data, revision, updated_at, deleted FROM user_data WHERE user_id = ? LIMIT 1',
    [userId],
  )
  return rows && rows[0] ? rows[0] : null
}

function isDuplicateError(error) {
  return Boolean(error) && (error.code === 'ER_DUP_ENTRY' || error.errno === 1062)
}

async function insertFirst(userId, dataJson, now) {
  await db.execute(
    'INSERT INTO user_data (user_id, data, revision, created_at, updated_at) VALUES (?, ?, 1, ?, ?)',
    [userId, dataJson, now, now],
  )
}

/**
 * 带 baseRevision 的保存：条件更新 + 冲突判定，全部在单条原子 SQL 上完成（不依赖“读后写”）。
 * 返回 { saved: true, revision, updatedAt } 或 { saved: false, state: {data,revision,updatedAt} }。
 */
async function saveWithBase(userId, dataJson, baseRevision) {
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
    const now = db.dbNow()
    const updated = await db.execute(
      'UPDATE user_data SET data = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ? AND deleted = 0',
      [dataJson, now, userId, baseRevision],
    )
    if (updated && Number(updated.affectedRows) === 1) {
      return { saved: true, revision: baseRevision + 1, updatedAt: now }
    }
    const latest = await readRow(userId)
    if (latest) {
      const state = cloudState(latest)
      // 已删除的云端记录保留墓碑版本：任何带 baseRevision 的旧自动写入（包括刚读到删除版本的设备）都只能冲突，
      // 不能把已删除数据复活；只有不带 baseRevision 的显式“立即同步”才允许重新启用并写入。
      if (state.deleted) return { saved: false, state }
      // 刚好有并发写入把版本推到与 baseRevision 相同：再试一次条件更新；否则返回冲突。
      if (state.revision === baseRevision) continue
      return { saved: false, state }
    }
    // 云端无记录：创建 revision = 1。
    try {
      await insertFirst(userId, dataJson, now)
      return { saved: true, revision: 1, updatedAt: now }
    } catch (error) {
      if (!isDuplicateError(error)) throw error
      // 并发创建了同一用户记录：回到循环，由最新版本号决定保存还是 409。
    }
  }
  const latest = await readRow(userId)
  if (latest) return { saved: false, state: cloudState(latest) }
  throw new Error('个人数据保存并发冲突过多，请重试')
}

/**
 * 不带 baseRevision 的保存（最后写入覆盖）：读当前版本 → 条件更新；被并发改写则重读重试。
 * 这样既不会丢版本号自增，也能返回本次写入对应的准确 revision。
 */
async function saveLastWriteWins(userId, dataJson) {
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
    const now = db.dbNow()
    const rows = await db.query('SELECT revision, deleted FROM user_data WHERE user_id = ? LIMIT 1', [userId])
    const row = rows && rows[0]
    if (!row) {
      try {
        await insertFirst(userId, dataJson, now)
        return { revision: 1, updatedAt: now }
      } catch (error) {
        if (!isDuplicateError(error)) throw error
        continue
      }
    }
    const current = Number(row.revision)
    if (!Number.isFinite(current) || current < 0) throw new Error('云端数据版本号异常')
    const updated = await db.execute(
      'UPDATE user_data SET data = ?, deleted = 0, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?',
      [dataJson, now, userId, current],
    )
    if (updated && Number(updated.affectedRows) === 1) {
      return { revision: current + 1, updatedAt: now }
    }
  }
  throw new Error('个人数据保存并发冲突过多，请重试')
}

/* ---------------------------- 各方法处理 ---------------------------- */

async function handleGet(req, res, user) {
  const state = cloudState(await readRow(String(user.id)))
  auth.sendJson(res, 200, {
    ok: true,
    data: state.data,
    revision: state.revision,
    updatedAt: state.updatedAt,
    deleted: state.deleted,
  })
}

async function handlePut(req, res, user) {
  const declared = Number(req.headers && req.headers['content-length'])
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    auth.sendJson(res, 413, errorPayload('请求体太大（上限约 600KB，data 上限 512KB）'), {
      connection: 'close',
    })
    return
  }
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    if (error && error.expose) {
      auth.sendJson(res, error.status || 400, errorPayload(error.message), {
        ...(error.status === 413 ? { connection: 'close' } : {}),
      })
      return
    }
    throw error
  }
  if (!isPlainObject(body)) badRequest('请求体必须是 JSON 对象')
  if (!hasOwn(body, 'data')) badRequest('缺少 data')
  if (!isPlainObject(body.data)) badRequest('data 必须是 JSON 对象')
  const data = sanitizeData(body.data)
  const dataJson = JSON.stringify(data)
  if (Buffer.byteLength(dataJson, 'utf8') > MAX_DATA_BYTES) {
    throw new InputError(413, 'data 序列化后不能超过 512KB')
  }

  const base = body.baseRevision
  const hasBase = typeof base === 'number' && Number.isFinite(base)
  const userId = String(user.id)
  let saved
  let conflict
  if (hasBase) {
    const result = await saveWithBase(userId, dataJson, base)
    if (result.saved) saved = result
    else conflict = result.state
  } else {
    saved = await saveLastWriteWins(userId, dataJson)
  }

  if (saved) {
    auth.sendJson(res, 200, {
      ok: true,
      data,
      revision: saved.revision,
      updatedAt: saved.updatedAt,
    })
    return
  }
  auth.sendJson(res, 409, {
    ok: false,
    code: 'conflict',
    error: '云端数据已更新',
    message: '云端数据已更新',
    data: conflict.data,
    revision: conflict.revision,
    updatedAt: conflict.updatedAt,
  })
}

async function handleDelete(req, res, user) {
  // 保留一行墓碑并递增 revision，让多设备的旧自动写入必然冲突，而不是重新创建已删除的数据。
  // 即使此前从未上传过快照（没有行），也先建立 deleted=1 的墓碑，保证首次上传并发也有删除版本可比较。
  const userId = String(user.id)
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
    const now = db.dbNow()
    const updated = await db.execute(
      'UPDATE user_data SET data = JSON_OBJECT(), deleted = 1, revision = revision + 1, updated_at = ? WHERE user_id = ?',
      [now, userId],
    )
    if (updated && Number(updated.affectedRows) === 1) break
    try {
      await db.execute(
        'INSERT INTO user_data (user_id, data, revision, deleted, created_at, updated_at) VALUES (?, JSON_OBJECT(), 1, 1, ?, ?)',
        [userId, now, now],
      )
      break
    } catch (error) {
      if (!isDuplicateError(error)) throw error
      // 并发插入：回到循环用 UPDATE 递增墓碑版本。
    }
  }
  auth.sendJson(res, 200, { ok: true })
}

/**
 * 处理 /api/user-data（含子路径）；返回 true 表示已接管。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} pathname
 * @returns {Promise<boolean>}
 */
async function handleUserData(req, res, pathname) {
  const path = cleanPath(pathname)
  if (path !== ROUTE && !path.startsWith(ROUTE + '/')) return false
  if (path !== ROUTE) {
    auth.sendJson(res, 404, errorPayload('接口不存在'))
    return true
  }
  const method = String(req.method || '').toUpperCase()
  if (method !== 'GET' && method !== 'PUT' && method !== 'DELETE') {
    auth.sendJson(res, 405, errorPayload('只支持 GET、PUT、DELETE'), { allow: 'GET, PUT, DELETE' })
    return true
  }
  try {
    const user = await auth.requireUser(req, res, ALLOWED_ROLES)
    if (!user) return true
    const expectedUser = String((req.headers && req.headers['x-xycg-user']) || '').trim()
    if (!expectedUser || expectedUser !== String(user.id)) {
      // 同一 Cookie 在其它标签换号/退出后，旧标签的预期身份与当前服务端会话不一致，直接拒绝读写。
      auth.sendJson(res, 409, {
        ok: false,
        code: 'identity_mismatch',
        error: '登录身份已变化，请刷新页面后再同步',
        message: '登录身份已变化，请刷新页面后再同步',
      })
      return true
    }
    if (method === 'DELETE') {
      const ticket = String((req.headers && req.headers['x-stepup-ticket']) || '')
      const verified = stepup.consume(ticket, { userId: String(user.id), sessionHash: auth.sessionHashOf(req) })
      if (!verified) {
        auth.sendJson(res, 403, {
          ok: false,
          code: 'stepup_required',
          error: '删除云端数据前需要先完成本人身份验证',
          message: '删除云端数据前需要先完成本人身份验证',
        })
        return true
      }
    }
    if (method === 'GET') await handleGet(req, res, user)
    else if (method === 'PUT') await handlePut(req, res, user)
    else await handleDelete(req, res, user)
    return true
  } catch (error) {
    if (error && error.expose) {
      if (!res.headersSent) auth.sendJson(res, error.status || 400, errorPayload(error.message))
      else res.end()
      return true
    }
    console.error('[user-data]', error && error.message)
    if (!res.headersSent) auth.sendJson(res, 503, errorPayload('云同步服务暂时不可用，请稍后再试'))
    else res.end()
    return true
  }
}

module.exports = { handleUserData }
