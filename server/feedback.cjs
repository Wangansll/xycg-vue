// server/feedback.cjs —— 用户反馈 / 内容纠错的公开提交与后台管理接口
// 公开：POST /api/feedback（匿名或登录均可；同源校验 + 限流）
// 后台（仅 admin）：GET /api/feedback/admin、POST /api/feedback/admin/bulk、
//                   PATCH /api/feedback/admin/:id、DELETE /api/feedback/admin/:id
const crypto = require('crypto')
const db = require('./mysql-db.cjs')
const { sendJson, readJson, requireUser, sameOrigin, currentSession } = require('./auth-mysql.cjs')
const rate = require('./guard/ratelimit.cjs')
const { clientIp } = require('./guard/session.cjs')

const KINDS = new Set(['bug', 'content', 'suggestion', 'other'])
const STATUSES = new Set(['open', 'resolved', 'closed'])
const CONTENT_MIN = 5
const CONTENT_MAX = 2000
const CONTACT_MAX = 190
const PAGE_URL_MAX = 500
const NOTE_MAX = 1000
const REPLY_MAX = 1000
const BULK_MAX = 100
const BULK_ACTIONS = new Set(['open', 'resolved', 'closed', 'delete'])
const DEFAULT_LIMIT = 30
const MAX_LIMIT = 100
const MAX_OFFSET = 1000000
const FIELDS =
  'id, user_id, kind, content, contact, page_url, status, admin_note, reply, replied_at, handled_by, created_at, updated_at'

// 反馈提交限流：每个 IP 10 分钟最多 5 条，登录用户额外 10 分钟最多 10 条（令牌桶匀速回补）。
const IP_PER_MIN = 0.5
const IP_BURST = 5
const USER_PER_MIN = 1
const USER_BURST = 10

function fail(res, status, message, extra, headers) {
  sendJson(res, status, { ok: false, error: message, message, ...(extra || {}) }, headers)
}

function methodNotAllowed(res, allow) {
  sendJson(
    res,
    405,
    {
      ok: false,
      error: '不支持的请求方法（只支持 ' + allow + '）',
      message: '不支持的请求方法（只支持 ' + allow + '）',
    },
    { allow },
  )
}

/** 解析整数查询参数；非法值回落到默认值，再夹到 [min, max]。 */
function intParam(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

/** 可选字符串字段：未传/空串 → null；只接受字符串并限制长度。 */
function optionalText(value, max, label) {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, message: label + '格式不正确' }
  const text = value.trim()
  if (!text) return { ok: true, value: null }
  if (text.length > max) return { ok: false, message: label + '不能超过 ' + max + ' 个字符' }
  return { ok: true, value: text }
}

function feedbackItem(row) {
  const text = (value) => (value === null || value === undefined ? null : String(value))
  return {
    id: String(row.id),
    userId: text(row.user_id),
    kind: String(row.kind || 'other'),
    content: String(row.content || ''),
    contact: text(row.contact),
    pageUrl: text(row.page_url),
    status: String(row.status || 'open'),
    adminNote: text(row.admin_note),
    reply: text(row.reply),
    repliedAt: row.replied_at ? db.dateTimeText(row.replied_at) : null,
    handledBy: text(row.handled_by),
    createdAt: db.dateTimeText(row.created_at),
    updatedAt: db.dateTimeText(row.updated_at),
  }
}

/**
 * 可选审计：server/audit-log.cjs 由并行任务提供，缺失或失败都不影响反馈主流程。
 * 只记录操作元数据，不记录反馈正文与联系方式。
 */
function writeAudit(req, admin, action, targetId, detail) {
  try {
    const audit = require('./audit-log.cjs')
    if (!audit || typeof audit.recordAudit !== 'function') return
    Promise.resolve(
      audit.recordAudit(req, {
        actorUserId: admin && admin.id ? String(admin.id) : null,
        actorUsername: admin && admin.username ? String(admin.username) : null,
        action,
        targetType: 'feedback',
        targetId: String(targetId),
        detail: String(detail || '').slice(0, 500),
      }),
    ).catch(() => {})
  } catch (error) {
    // 审计模块尚未就绪时静默跳过
  }
}

/**
 * 通知并行模块 server/notifications.cjs：懒加载、异步尽力而为。
 * 模块尚未就绪、同步抛错或 Promise 拒绝都不影响反馈主流程，也不阻塞响应。
 * 只传反馈编号与处理结果，由通知模块决定站内通知 / 邮件是否发送。
 */
function dispatchFeedbackNotification(payload) {
  try {
    const notifications = require('./notifications.cjs')
    if (!notifications || typeof notifications.notifyFeedbackUpdate !== 'function') return
    Promise.resolve(notifications.notifyFeedbackUpdate(payload)).catch(() => {})
  } catch (error) {
    // 通知模块缺失或加载失败时静默跳过
  }
}

/** POST /api/feedback —— 公开提交（匿名或登录均可）。 */
async function createFeedback(req, res) {
  if (!sameOrigin(req)) {
    fail(res, 403, '请求来源不被允许')
    return
  }
  if (!db.enabled()) {
    fail(res, 503, '反馈服务暂未配置（需要启用 MySQL 后端）')
    return
  }
  const ip = String(clientIp(req) || 'unknown').slice(0, 64)
  const ipLimit = rate.take('feedback:ip:' + ip, IP_PER_MIN, IP_BURST)
  if (!ipLimit.ok) {
    fail(
      res,
      429,
      '提交过于频繁，请稍后再试',
      { retryAfter: ipLimit.retryAfter },
      { 'retry-after': String(ipLimit.retryAfter) },
    )
    return
  }
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    fail(res, error && error.status ? error.status : 400, (error && error.message) || '请求不是 JSON')
    return
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail(res, 400, '请求内容格式不正确')
    return
  }

  let kind = 'other'
  if (body.kind !== undefined && body.kind !== null && body.kind !== '') {
    if (typeof body.kind !== 'string' || !KINDS.has(body.kind)) {
      fail(res, 400, '反馈类型不合法（只支持 bug / content / suggestion / other）')
      return
    }
    kind = body.kind
  }
  if (typeof body.content !== 'string') {
    fail(res, 400, '请填写反馈内容')
    return
  }
  const content = body.content.trim()
  if (content.length < CONTENT_MIN || content.length > CONTENT_MAX) {
    fail(res, 400, '反馈内容需为 ' + CONTENT_MIN + '-' + CONTENT_MAX + ' 个字符')
    return
  }
  const contact = optionalText(body.contact, CONTACT_MAX, '联系方式')
  if (!contact.ok) {
    fail(res, 400, contact.message)
    return
  }
  const pageUrl = optionalText(body.pageUrl, PAGE_URL_MAX, '页面地址')
  if (!pageUrl.ok) {
    fail(res, 400, pageUrl.message)
    return
  }

  // 登录识别：未登录不阻止提交；会话查询异常按匿名处理，写入时数据库不可用会返回 503。
  let userId = null
  try {
    const session = await currentSession(req)
    if (session && session.user && session.user.id) userId = String(session.user.id)
  } catch (error) {
    userId = null
  }
  if (userId) {
    const userLimit = rate.take('feedback:user:' + userId, USER_PER_MIN, USER_BURST)
    if (!userLimit.ok) {
      fail(
        res,
        429,
        '提交过于频繁，请稍后再试',
        { retryAfter: userLimit.retryAfter },
        { 'retry-after': String(userLimit.retryAfter) },
      )
      return
    }
  }

  const id = 'f-' + Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex')
  const now = db.dbNow()
  try {
    await db.execute(
      `INSERT INTO feedback (id, user_id, kind, content, contact, page_url, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
      [id, userId, kind, content, contact.value, pageUrl.value, now, now],
    )
  } catch (error) {
    console.error('[feedback] create failed:', (error && error.code) || 'database error')
    fail(res, 503, '反馈提交失败，请稍后再试')
    return
  }
  sendJson(res, 201, { ok: true, id })
}

/** GET /api/feedback/admin —— 后台分页列表（仅 admin，requireUser 已校验）。 */
async function listFeedback(req, res, query) {
  const rawStatus = String(query.get('status') || 'all')
    .trim()
    .toLowerCase()
  const status = rawStatus || 'all'
  if (status !== 'all' && !STATUSES.has(status)) {
    fail(res, 400, '状态筛选不合法（只支持 all / open / resolved / closed）')
    return
  }
  const limit = intParam(query.get('limit'), DEFAULT_LIMIT, 1, MAX_LIMIT)
  const offset = intParam(query.get('offset'), 0, 0, MAX_OFFSET)
  const where = status === 'all' ? '' : 'WHERE status = ?'
  const filterParams = status === 'all' ? [] : [status]
  const [countRows, rows] = await Promise.all([
    db.query(`SELECT COUNT(*) AS n FROM feedback ${where}`, filterParams),
    db.query(`SELECT ${FIELDS} FROM feedback ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, [
      ...filterParams,
      limit,
      offset,
    ]),
  ])
  sendJson(res, 200, {
    ok: true,
    items: (Array.isArray(rows) ? rows : []).map(feedbackItem),
    total: Number(countRows && countRows[0] && countRows[0].n) || 0,
    limit,
    offset,
  })
}

/** PATCH /api/feedback/admin/:id —— 更新状态、内部处理备注与回复用户（至少一项）。 */
async function updateFeedback(req, res, admin, id) {
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    fail(res, error && error.status ? error.status : 400, (error && error.message) || '请求不是 JSON')
    return
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail(res, 400, '请求内容格式不正确')
    return
  }
  const hasStatus = body.status !== undefined
  const hasNote = body.adminNote !== undefined
  const hasReply = body.reply !== undefined
  if (!hasStatus && !hasNote && !hasReply) {
    fail(res, 400, '请提供要更新的状态、处理备注或用户回复')
    return
  }
  let nextStatus = null
  if (hasStatus) {
    if (typeof body.status !== 'string' || !STATUSES.has(body.status)) {
      fail(res, 400, '状态值不合法（只支持 open / resolved / closed）')
      return
    }
    nextStatus = body.status
  }
  let nextNote = null
  if (hasNote) {
    if (body.adminNote === null) {
      nextNote = null
    } else if (typeof body.adminNote !== 'string') {
      fail(res, 400, '处理备注格式不正确')
      return
    } else {
      const note = body.adminNote.trim()
      if (note.length > NOTE_MAX) {
        fail(res, 400, '处理备注不能超过 ' + NOTE_MAX + ' 个字符')
        return
      }
      nextNote = note || null
    }
  }
  let nextReply = null
  if (hasReply) {
    if (body.reply === null) {
      nextReply = null
    } else if (typeof body.reply !== 'string') {
      fail(res, 400, '回复内容格式不正确')
      return
    } else {
      const reply = body.reply.trim()
      if (reply.length > REPLY_MAX) {
        fail(res, 400, '回复内容不能超过 ' + REPLY_MAX + ' 个字符')
        return
      }
      nextReply = reply || null
    }
  }

  const beforeRows = await db.query('SELECT id, status FROM feedback WHERE id = ? LIMIT 1', [id])
  const before = Array.isArray(beforeRows) ? beforeRows[0] : null
  if (!before) {
    fail(res, 404, '反馈不存在或已被删除')
    return
  }
  const now = db.dbNow()
  const sets = []
  const params = []
  if (hasStatus) {
    sets.push('status = ?')
    params.push(nextStatus)
  }
  if (hasNote) {
    sets.push('admin_note = ?')
    params.push(nextNote)
  }
  if (hasReply) {
    // 非空回复写入时刷新 replied_at；清空或空串回复同时清空 replied_at。
    sets.push('reply = ?', 'replied_at = ?')
    params.push(nextReply, nextReply ? now : null)
  }
  sets.push('handled_by = ?', 'updated_at = ?')
  params.push(String(admin.id), now, id)
  await db.execute(`UPDATE feedback SET ${sets.join(', ')} WHERE id = ?`, params)

  const rows = await db.query(`SELECT ${FIELDS} FROM feedback WHERE id = ? LIMIT 1`, [id])
  const row = Array.isArray(rows) ? rows[0] : null
  if (!row) {
    fail(res, 404, '反馈不存在或已被删除')
    return
  }
  const detail = []
  if (hasStatus) detail.push('状态 ' + before.status + ' → ' + nextStatus)
  if (hasNote) detail.push('更新处理备注')
  if (hasReply) detail.push(nextReply ? '更新用户回复' : '清除用户回复')
  writeAudit(req, admin, 'admin.feedback.update', id, detail.join('；'))

  const statusChanged = hasStatus && before.status !== nextStatus
  // 回复用户或状态发生变化才通知；仅更新内部处理备注不通知用户。
  const shouldNotify = (hasReply && Boolean(nextReply)) || statusChanged
  sendJson(res, 200, { ok: true, item: feedbackItem(row) })
  if (shouldNotify) {
    dispatchFeedbackNotification({
      feedbackId: String(row.id),
      userId: row.user_id == null ? null : String(row.user_id),
      contact: row.contact == null ? null : String(row.contact),
      status: String(row.status || nextStatus || 'open'),
      reply: row.reply == null ? null : String(row.reply),
      adminNote: row.admin_note == null ? null : String(row.admin_note),
    })
  }
}

/**
 * POST /api/feedback/admin/bulk —— 批量更新状态或批量删除（仅 admin，单次最多 100 条）。
 * body: { ids: string[], action: 'open' | 'resolved' | 'closed' | 'delete' }
 * 不存在或已删除的 id 忽略，并在响应里返回 missing 统计。
 */
async function bulkFeedback(req, res, admin) {
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    fail(res, error && error.status ? error.status : 400, (error && error.message) || '请求不是 JSON')
    return
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail(res, 400, '请求内容格式不正确')
    return
  }
  const action = typeof body.action === 'string' ? body.action.trim() : ''
  if (!BULK_ACTIONS.has(action)) {
    fail(res, 400, '批量操作不合法（只支持 open / resolved / closed / delete）')
    return
  }
  if (!Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > BULK_MAX) {
    fail(res, 400, '请选择 1-' + BULK_MAX + ' 条要处理的反馈')
    return
  }
  const ids = []
  const seen = new Set()
  for (const raw of body.ids) {
    if (typeof raw !== 'string') {
      fail(res, 400, '反馈编号格式不正确')
      return
    }
    const value = raw.trim()
    if (!value || value.length > 64) {
      fail(res, 400, '反馈编号格式不正确')
      return
    }
    if (seen.has(value)) continue
    seen.add(value)
    ids.push(value)
  }
  if (!ids.length) {
    fail(res, 400, '请选择 1-' + BULK_MAX + ' 条要处理的反馈')
    return
  }
  const marks = ids.map(() => '?').join(', ')

  if (action === 'delete') {
    const result = await db.execute(`DELETE FROM feedback WHERE id IN (${marks})`, ids)
    const deleted = Math.max(0, Number(result && result.affectedRows) || 0)
    const missing = Math.max(0, ids.length - deleted)
    writeAudit(
      req,
      admin,
      'admin.feedback.bulk-delete',
      'bulk',
      '批量删除反馈：deleted=' + deleted + '，missing=' + missing,
    )
    sendJson(res, 200, { ok: true, action: 'delete', deleted, missing })
    return
  }

  const existingRows = await db.query(`SELECT ${FIELDS} FROM feedback WHERE id IN (${marks})`, ids)
  const existing = Array.isArray(existingRows) ? existingRows : []
  const existingIds = existing.map((row) => String(row.id))
  const missing = Math.max(0, ids.length - existingIds.length)
  if (existingIds.length) {
    const existingMarks = existingIds.map(() => '?').join(', ')
    await db.execute(
      `UPDATE feedback SET status = ?, handled_by = ?, updated_at = ? WHERE id IN (${existingMarks})`,
      [action, String(admin.id), db.dbNow(), ...existingIds],
    )
  }
  const updated = existingIds.length
  writeAudit(
    req,
    admin,
    'admin.feedback.bulk',
    'bulk',
    '批量更新反馈状态：action=' + action + '，updated=' + updated + '，missing=' + missing,
  )
  sendJson(res, 200, { ok: true, action, updated, missing })
  // 仅对状态实际变化、且留下 user_id 或联系方式的反馈通知用户；失败不影响批量结果。
  for (const row of existing) {
    if (String(row.status) === action) continue
    if (!row.user_id && !row.contact) continue
    dispatchFeedbackNotification({
      feedbackId: String(row.id),
      userId: row.user_id == null ? null : String(row.user_id),
      contact: row.contact == null ? null : String(row.contact),
      status: action,
      reply: row.reply == null ? null : String(row.reply),
      adminNote: row.admin_note == null ? null : String(row.admin_note),
    })
  }
}

/** DELETE /api/feedback/admin/:id —— 删除反馈记录。 */
async function deleteFeedback(req, res, admin, id) {
  const result = await db.execute('DELETE FROM feedback WHERE id = ?', [id])
  if (!result || !Number(result.affectedRows)) {
    fail(res, 404, '反馈不存在或已被删除')
    return
  }
  writeAudit(req, admin, 'admin.feedback.delete', id, '删除反馈记录')
  sendJson(res, 200, { ok: true })
}

/**
 * 处理 /api/feedback 及其子路径；返回 true 表示已接管，false 表示不是反馈接口。
 * 路由与查询参数以 req.url 为准（api.cjs 传入的 pathname 可能不含 query）。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} [pathname]
 * @returns {Promise<boolean>}
 */
async function handleFeedback(req, res, pathname) {
  let url
  try {
    url = new URL(req.url || pathname || '/', 'http://localhost')
  } catch (error) {
    fail(res, 400, '请求路径不合法')
    return true
  }
  const path = url.pathname
  if (path !== '/api/feedback' && path !== '/api/feedback/' && !path.startsWith('/api/feedback/')) {
    return false
  }
  const method = String(req.method || 'GET').toUpperCase()
  try {
    if (path === '/api/feedback' || path === '/api/feedback/') {
      if (method !== 'POST') {
        methodNotAllowed(res, 'POST')
        return true
      }
      await createFeedback(req, res)
      return true
    }

    // 未匹配的子路径直接 404（不暴露后台路由是否存在）。
    const isAdminList = path === '/api/feedback/admin'
    const isAdminBulk = path === '/api/feedback/admin/bulk'
    const match = isAdminBulk ? null : path.match(/^\/api\/feedback\/admin\/([^/]+)$/)
    if (!isAdminList && !isAdminBulk && !match) {
      fail(res, 404, '反馈接口不存在')
      return true
    }

    // 以下均为后台管理接口：先鉴权（requireUser 自带同源校验，未登录 401 / 非 admin 403 / 未配置 503）。
    const admin = await requireUser(req, res, ['admin'])
    if (!admin) return true

    // 批量接口必须先于单条 :id 匹配处理，避免把 bulk 当成反馈编号。
    if (isAdminBulk) {
      if (method !== 'POST') {
        methodNotAllowed(res, 'POST')
        return true
      }
      await bulkFeedback(req, res, admin)
      return true
    }

    if (isAdminList) {
      if (method !== 'GET') {
        methodNotAllowed(res, 'GET')
        return true
      }
      await listFeedback(req, res, url.searchParams)
      return true
    }

    let id
    try {
      id = decodeURIComponent(match[1])
    } catch (error) {
      fail(res, 400, '请求路径不合法')
      return true
    }
    if (method === 'PATCH') {
      await updateFeedback(req, res, admin, id)
      return true
    }
    if (method === 'DELETE') {
      await deleteFeedback(req, res, admin, id)
      return true
    }
    methodNotAllowed(res, 'PATCH, DELETE')
    return true
  } catch (error) {
    console.error(
      '[feedback] request failed:',
      (error && error.code) || (error && error.message) || 'unexpected error',
    )
    if (!res.headersSent) {
      fail(res, 503, '反馈服务暂时不可用，请稍后再试')
    } else {
      try {
        res.end()
      } catch (e) {}
    }
    return true
  }
}

module.exports = { handleFeedback }
