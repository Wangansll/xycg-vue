// server/notifications.cjs —— 内容订阅偏好、站内通知中心与通知投递 helper
// 路由（由 api.cjs 挂载 /api/subscriptions 与 /api/notifications）：
//   GET  /api/subscriptions/me          当前用户订阅与已验证邮箱（需登录）
//   PUT  /api/subscriptions/me          更新订阅开关（需登录）
//   POST /api/subscriptions/unsubscribe 邮件内退订链接（公开，凭随机 token）
//   GET  /api/notifications             站内通知列表（需登录，仅本人）
//   POST /api/notifications/:id/read    单条标为已读（需登录，仅本人）
//   POST /api/notifications/read-all    全部标为已读（需登录）
// 业务 helper（异步、永不向调用方 throw、日志不输出邮箱/正文/密钥）：
//   notifyNewsPublished / notifyFeedbackUpdate / notifyCommentModeration / notifyCommentReply
// 通知邮件优先写入 server/email-outbox.cjs 的持久化队列（可重试）；outbox 不可用/入队失败时回退为直接 sendMail。
const crypto = require('crypto')
const db = require('./mysql-db.cjs')
const verifySend = require('./verify-send.cjs')
const { sendJson, readJson, requireUser, sameOrigin } = require('./auth-mysql.cjs')
const rate = require('./guard/ratelimit.cjs')
const { clientIp } = require('./guard/session.cjs')

const ANY_ROLE = ['admin', 'editor', 'user']
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50
const MAX_OFFSET = 100000
const DEFAULT_BASE_URL = 'https://xycg.online'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SUBSCRIPTION_FIELDS = [
  ['newsInApp', 'news_in_app'],
  ['newsEmail', 'news_email'],
  ['feedbackEmail', 'feedback_email'],
]

// ---------- 通用响应工具 ----------

function fail(res, status, message, extra, headers) {
  sendJson(res, status, { ok: false, error: message, message, ...(extra || {}) }, headers)
}

function methodNotAllowed(res, allow) {
  fail(
    res,
    405,
    '不支持的请求方法（只支持 ' + allow + '）',
    {},
    { allow },
  )
}

function intParam(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

function validEmail(value) {
  const email = String(value == null ? '' : value).trim()
  return Boolean(email) && email.length <= 190 && EMAIL_RE.test(email)
}

function truncateText(value, max) {
  const text = String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .trim()
  return text.length > max ? text.slice(0, max) : text
}

function baseUrl() {
  const configured = String(process.env.PUBLIC_BASE_URL || '').trim()
  const base = configured || DEFAULT_BASE_URL
  return base.replace(/\/+$/, '') || DEFAULT_BASE_URL
}

function safeErrorCode(error) {
  if (error && typeof error.code === 'string' && error.code) return error.code
  return 'unexpected error'
}

// ---------- 订阅与通知的序列化 ----------

function subscriptionShape(row) {
  return {
    newsInApp: Boolean(row && Number(row.news_in_app) === 1),
    newsEmail: Boolean(row && Number(row.news_email) === 1),
    feedbackEmail: Boolean(row && Number(row.feedback_email) === 1),
    updatedAt: row && row.updated_at ? db.dateTimeText(row.updated_at) : null,
  }
}

function verifiedEmailFromRow(row) {
  if (!row) return null
  if (Number(row.email_verified) !== 1) return null
  const email = String(row.email == null ? '' : row.email).trim()
  return validEmail(email) ? email : null
}

function notificationItem(row) {
  if (!row) return null
  return {
    id: String(row.id),
    kind: String(row.kind || 'system'),
    title: String(row.title || ''),
    body: String(row.body || ''),
    link: row.link == null ? null : String(row.link),
    sourceId: row.source_id == null ? null : String(row.source_id),
    readAt: row.read_at ? db.dateTimeText(row.read_at) : null,
    createdAt: db.dateTimeText(row.created_at),
  }
}

async function subscriptionPayload(userId) {
  const [contactRows, subRows] = await Promise.all([
    db.query('SELECT email, email_verified FROM user_contacts WHERE user_id = ? LIMIT 1', [String(userId)]),
    db.query(
      'SELECT news_in_app, news_email, feedback_email, updated_at FROM subscriptions WHERE user_id = ? LIMIT 1',
      [String(userId)],
    ),
  ])
  const email = verifiedEmailFromRow(contactRows[0])
  return {
    ok: true,
    email: email || null,
    emailVerified: Boolean(email),
    subscription: subscriptionShape(subRows[0] || null),
  }
}

// ---------- 订阅接口 ----------

async function getSubscription(req, res, user) {
  sendJson(res, 200, await subscriptionPayload(user.id))
}

async function putSubscription(req, res, user) {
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
  const updates = {}
  let provided = 0
  for (const [key] of SUBSCRIPTION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) continue
    if (typeof body[key] !== 'boolean') {
      fail(res, 400, key + ' 必须是布尔值（true / false）')
      return
    }
    updates[key] = body[key]
    provided += 1
  }
  if (!provided) {
    fail(res, 400, '请至少提供一个订阅开关（newsInApp / newsEmail / feedbackEmail）')
    return
  }

  const userId = String(user.id)
  const [contactRows, existingRows] = await Promise.all([
    db.query('SELECT email, email_verified FROM user_contacts WHERE user_id = ? LIMIT 1', [userId]),
    db.query(
      'SELECT news_in_app, news_email, feedback_email, updated_at FROM subscriptions WHERE user_id = ? LIMIT 1',
      [userId],
    ),
  ])
  const email = verifiedEmailFromRow(contactRows[0])
  const existing = existingRows[0] || null

  const merged = {
    newsInApp: updates.newsInApp !== undefined ? updates.newsInApp : Boolean(existing && Number(existing.news_in_app) === 1),
    newsEmail: updates.newsEmail !== undefined ? updates.newsEmail : Boolean(existing && Number(existing.news_email) === 1),
    feedbackEmail:
      updates.feedbackEmail !== undefined ? updates.feedbackEmail : Boolean(existing && Number(existing.feedback_email) === 1),
  }
  if ((merged.newsEmail || merged.feedbackEmail) && !email) {
    fail(res, 400, '开启邮件通知前，请先绑定并验证邮箱；未验证邮箱时只能开启站内通知')
    return
  }

  const now = db.dbNow()
  const sets = []
  const params = []
  for (const [key, column] of SUBSCRIPTION_FIELDS) {
    if (updates[key] === undefined) continue
    sets.push(column + ' = ?')
    params.push(updates[key] ? 1 : 0)
  }
  sets.push('updated_at = ?')
  params.push(now)

  async function updateExisting() {
    await db.execute('UPDATE subscriptions SET ' + sets.join(', ') + ' WHERE user_id = ?', [...params, userId])
  }

  if (existing) {
    await updateExisting()
  } else {
    // 新订阅行：生成不可预测的退订 token；并发创建撞唯一键时退化为按字段更新，保留已有 token。
    const token = crypto.randomBytes(24).toString('hex')
    try {
      await db.execute(
        `INSERT INTO subscriptions (user_id, token, news_in_app, news_email, feedback_email, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [userId, token, merged.newsInApp ? 1 : 0, merged.newsEmail ? 1 : 0, merged.feedbackEmail ? 1 : 0, now, now],
      )
    } catch (error) {
      if (!error || (error.code !== 'ER_DUP_ENTRY' && error.errno !== 1062)) throw error
      await updateExisting()
    }
  }
  sendJson(res, 200, await subscriptionPayload(userId))
}

async function unsubscribe(req, res) {
  if (!db.enabled()) {
    fail(res, 503, '订阅服务暂未配置（需要启用 MySQL 后端）')
    return
  }
  if (!sameOrigin(req)) {
    fail(res, 403, '请求来源不被允许')
    return
  }
  const ip = String(clientIp(req) || 'unknown').slice(0, 64)
  const limit = rate.take('unsubscribe:ip:' + ip, 1, 20)
  if (!limit.ok) {
    fail(
      res,
      429,
      '操作过于频繁，请稍后再试',
      { retryAfter: limit.retryAfter },
      { 'retry-after': String(limit.retryAfter) },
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
  const token = typeof body.token === 'string' ? body.token.trim() : ''
  const rawType = body.type === undefined || body.type === null || body.type === '' ? 'all' : body.type
  if (rawType !== 'news' && rawType !== 'feedback' && rawType !== 'all') {
    fail(res, 400, '退订类型不合法（只支持 news / feedback / all）')
    return
  }
  if (!token || token.length > 64 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    fail(res, 404, '退订链接无效或已失效')
    return
  }
  // 无论 token 是否存在都返回同一句提示，避免借接口探测 token 是否有效。
  const rows = await db.query(
    'SELECT user_id, news_in_app, news_email, feedback_email FROM subscriptions WHERE token = ? LIMIT 1',
    [token],
  )
  const row = rows[0]
  if (!row) {
    fail(res, 404, '退订链接无效或已失效')
    return
  }
  let newsEmail = Number(row.news_email) === 1
  let feedbackEmail = Number(row.feedback_email) === 1
  if (rawType === 'news' || rawType === 'all') newsEmail = false
  if (rawType === 'feedback' || rawType === 'all') feedbackEmail = false
  await db.execute('UPDATE subscriptions SET news_email = ?, feedback_email = ?, updated_at = ? WHERE token = ?', [
    newsEmail ? 1 : 0,
    feedbackEmail ? 1 : 0,
    db.dbNow(),
    token,
  ])
  sendJson(res, 200, {
    ok: true,
    subscription: {
      newsInApp: Number(row.news_in_app) === 1,
      newsEmail,
      feedbackEmail,
    },
  })
}

// ---------- 站内通知接口 ----------

async function listNotifications(req, res, user, url) {
  const limit = intParam(url.searchParams.get('limit'), DEFAULT_LIMIT, 1, MAX_LIMIT)
  const offset = intParam(url.searchParams.get('offset'), 0, 0, MAX_OFFSET)
  const userId = String(user.id)
  const [rows, totalRows, unreadRows] = await Promise.all([
    db.query(
      `SELECT id, kind, title, body, link, source_id, read_at, created_at
         FROM notifications
        WHERE user_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ? OFFSET ?`,
      [userId, limit, offset],
    ),
    db.query('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?', [userId]),
    db.query('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [userId]),
  ])
  sendJson(res, 200, {
    ok: true,
    items: (Array.isArray(rows) ? rows : []).map(notificationItem).filter(Boolean),
    total: Number(totalRows && totalRows[0] && totalRows[0].n) || 0,
    unread: Number(unreadRows && unreadRows[0] && unreadRows[0].n) || 0,
    limit,
    offset,
  })
}

async function readNotification(req, res, user, id) {
  if (!/^\d{1,19}$/.test(id)) {
    fail(res, 404, '通知不存在')
    return
  }
  const userId = String(user.id)
  const rows = await db.query(
    `SELECT id, kind, title, body, link, source_id, read_at, created_at
       FROM notifications
      WHERE id = ? AND user_id = ?
      LIMIT 1`,
    [id, userId],
  )
  const row = rows[0]
  if (!row) {
    fail(res, 404, '通知不存在')
    return
  }
  let readAt = row.read_at
  if (!readAt) {
    const now = db.dbNow()
    await db.execute('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL', [
      now,
      id,
      userId,
    ])
    readAt = now
  }
  sendJson(res, 200, { ok: true, item: notificationItem({ ...row, read_at: readAt }) })
}

async function readAllNotifications(req, res, user) {
  const result = await db.execute('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', [
    db.dbNow(),
    String(user.id),
  ])
  sendJson(res, 200, { ok: true, updated: Number(result && result.affectedRows) || 0 })
}

// ---------- 路由入口 ----------

/**
 * 处理 /api/subscriptions/* 与 /api/notifications/*；返回 true 表示已接管。
 * 路由与查询参数以 req.url 为准（api.cjs 传入的 pathname 不含 query）。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} [pathname]
 * @returns {Promise<boolean>}
 */
async function handleNotifications(req, res, pathname) {
  let url
  try {
    url = new URL(req.url || pathname || '/', 'http://localhost')
  } catch (error) {
    fail(res, 400, '请求路径不合法')
    return true
  }
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const isSubscriptions = path === '/api/subscriptions' || path.startsWith('/api/subscriptions/')
  const isNotifications = path === '/api/notifications' || path.startsWith('/api/notifications/')
  if (!isSubscriptions && !isNotifications) return false
  const method = String(req.method || 'GET').toUpperCase()
  try {
    // 公开接口：凭邮件里的随机 token 退订，不需要登录。
    if (path === '/api/subscriptions/unsubscribe') {
      if (method !== 'POST') {
        methodNotAllowed(res, 'POST')
        return true
      }
      await unsubscribe(req, res)
      return true
    }

    // 先匹配路径与方法，再统一鉴权（任何已登录角色都可以管理自己的订阅与通知）。
    let allow = ''
    let run = null
    if (path === '/api/subscriptions/me') {
      allow = 'GET, PUT'
      if (method === 'GET') run = (user) => getSubscription(req, res, user)
      else if (method === 'PUT') run = (user) => putSubscription(req, res, user)
    } else if (path === '/api/notifications') {
      allow = 'GET'
      if (method === 'GET') run = (user) => listNotifications(req, res, user, url)
    } else if (path === '/api/notifications/read-all') {
      allow = 'POST'
      if (method === 'POST') run = (user) => readAllNotifications(req, res, user)
    } else {
      const match = path.match(/^\/api\/notifications\/([^/]+)\/read$/)
      if (match) {
        allow = 'POST'
        if (method === 'POST') {
          let id = ''
          try {
            id = decodeURIComponent(match[1])
          } catch (error) {
            id = ''
          }
          run = (user) => readNotification(req, res, user, id)
        }
      }
    }
    if (!allow) {
      fail(res, 404, isSubscriptions ? '订阅接口不存在' : '通知接口不存在')
      return true
    }
    if (!run) {
      methodNotAllowed(res, allow)
      return true
    }
    const user = await requireUser(req, res, ANY_ROLE)
    if (!user) return true
    await run(user)
    return true
  } catch (error) {
    console.error('[notifications] request failed:', safeErrorCode(error))
    if (!res.headersSent) {
      fail(res, 503, '通知服务暂时不可用，请稍后再试')
    } else {
      try {
        res.end()
      } catch (e) {
        /* ignore */
      }
    }
    return true
  }
}

// ---------- 通知投递 helper ----------
// 约定：永不向调用方 throw；站内通知先落库；邮件在后台尽力发送，失败只记一条不含邮箱/正文/密钥的日志。

// 通知邮件投递：优先写入 email_outbox（持久化、可重试）；outbox 模块缺失 / 入队抛错 / 返回 !ok 时
// 回退为旧行为：后台直接调用 sendMail（一次性尽力发送）。两条路径都不向调用方 throw。

function dispatchMailDirect(to, subject, text) {
  try {
    if (!verifySend || typeof verifySend.sendMail !== 'function') return false
    Promise.resolve()
      .then(() => verifySend.sendMail({ to, subject, text }))
      .catch((error) => {
        console.warn('[notifications] mail delivery failed:', safeErrorCode(error))
      })
    return true
  } catch (error) {
    console.warn('[notifications] mail delivery failed:', safeErrorCode(error))
    return false
  }
}

/** lazy 加载发件箱模块；缺失/加载失败返回 null（由调用方回退直接发信）。 */
function loadEmailOutbox() {
  try {
    const outbox = require('./email-outbox.cjs')
    if (outbox && typeof outbox.enqueueEmail === 'function') return outbox
  } catch (error) {
    console.warn('[notifications] email outbox unavailable:', safeErrorCode(error))
  }
  return null
}

/** 只把安全的错误码写进日志（enqueueEmail 失败时返回的是字符串错误码）。 */
function enqueueErrorCode(result) {
  if (result && typeof result.error === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(result.error)) return result.error
  return safeErrorCode(result && result.error)
}

/** 对邮件主题+正文取短指纹，用于 outbox dedupeKey：同一通知重放内容相同 → 同 key 去重；内容变化 → 新 key。 */
function mailFingerprint(subject, text) {
  return crypto
    .createHash('sha256')
    .update(String(subject || '') + '\n' + String(text || ''))
    .digest('hex')
    .slice(0, 24)
}

/**
 * 通知邮件投递（异步，永不 reject）：优先入队 email_outbox；模块缺失/入队抛错/返回 !ok 时回退直接后台发信。
 * @returns {Promise<{counted: boolean, channel: 'outbox'|'deduped'|'direct'|'none'}>}
 *   counted 表示本次新增一封进入发送通道的邮件（outbox 幂等命中 deduped 时为 false，避免重复计数）。
 */
async function deliverMail(to, subject, text, options) {
  const opts = options && typeof options === 'object' ? options : {}
  try {
    const outbox = loadEmailOutbox()
    if (outbox) {
      const result = await outbox.enqueueEmail({
        to,
        subject,
        text,
        kind: typeof opts.kind === 'string' && opts.kind ? opts.kind.slice(0, 32) : 'notification',
        dedupeKey: opts.dedupeKey == null || opts.dedupeKey === '' ? null : String(opts.dedupeKey),
      })
      if (result && result.ok) {
        return { counted: !result.deduped, channel: result.deduped ? 'deduped' : 'outbox' }
      }
      console.warn('[notifications] email enqueue failed, fallback to direct send:', enqueueErrorCode(result))
    }
  } catch (error) {
    console.warn('[notifications] email enqueue failed, fallback to direct send:', safeErrorCode(error))
  }
  return dispatchMailDirect(to, subject, text)
    ? { counted: true, channel: 'direct' }
    : { counted: false, channel: 'none' }
}

async function upsertNotification({ userId, kind, title, body, link, sourceId }) {
  const now = db.dbNow()
  await db.execute(
    `INSERT INTO notifications (user_id, kind, title, body, link, source_id, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
     ON DUPLICATE KEY UPDATE
       title = VALUES(title),
       body = VALUES(body),
       link = VALUES(link),
       read_at = NULL,
       created_at = VALUES(created_at)`,
    [String(userId), kind, String(title).slice(0, 200), String(body).slice(0, 1000), link || null, sourceId, now],
  )
}

/** 查询某用户是否开启了 feedback_email 且拥有已验证邮箱（返回收件邮箱与退订 token）。 */
async function feedbackMailTarget(userId) {
  const rows = await db.query(
    `SELECT s.feedback_email, s.token, c.email, c.email_verified
       FROM subscriptions s
       LEFT JOIN user_contacts c ON c.user_id = s.user_id
      WHERE s.user_id = ?
      LIMIT 1`,
    [String(userId)],
  )
  const row = rows[0]
  if (!row || Number(row.feedback_email) !== 1 || Number(row.email_verified) !== 1) return null
  const email = validEmail(row.email) ? String(row.email).trim() : ''
  const token = String(row.token == null ? '' : row.token).trim()
  if (!email || !token) return null
  return { email, token }
}

// ----- 新内容发布 -----

function newsMailText({ base, title, summary, newsIdEncoded, token }) {
  const lines = ['你好：', '', '数科云栖校园发布了新内容：', '', title]
  if (summary && summary !== title) lines.push('', summary)
  lines.push(
    '',
    '阅读全文：' + base + '/news/' + newsIdEncoded,
    '',
    '你可以在站内「通知中心」查看通知并管理订阅：' + base + '/notifications',
    '如果不再想收到新内容邮件，可随时退订：' + base + '/unsubscribe?token=' + token + '&type=news',
    '',
    '本邮件由系统自动发送，请勿直接回复。',
  )
  return lines.join('\n')
}

// 仅订阅邮件、未订阅站内通知的用户没有 notifications 行可用于去重：
// 以「该内容是否已有任何站内通知行」（首次投递）加上进程内去重集合避免重复发信。
let newsChain = Promise.resolve()
const emailOnlySent = new Set()

function rememberEmailOnly(key) {
  if (emailOnlySent.size >= 5000) {
    const oldest = emailOnlySent.values().next().value
    if (oldest !== undefined) emailOnlySent.delete(oldest)
  }
  emailOnlySent.add(key)
}

/**
 * 匿名邮件订阅（newsletter.cjs，由并行任务提供）的新内容推送：lazy require、旁路触发、失败只记错误码。
 * 放在登录订阅用户处理完之后调用；匿名订阅的重复入队由 newsletter 的 dedupeKey 负责，不阻塞本轮结果。
 */
function dispatchNewsletterNotify(news) {
  try {
    const newsletter = require('./newsletter.cjs')
    if (!newsletter || typeof newsletter.notifyNewsletterSubscribers !== 'function') return
    Promise.resolve(
      newsletter.notifyNewsletterSubscribers({ id: news.id, title: news.title, summary: news.summary }),
    ).catch((error) => {
      console.warn('[notifications] newsletter notify failed:', safeErrorCode(error))
    })
  } catch (error) {
    // 模块尚未就绪/加载失败：忽略，不影响已登录用户的站内通知与邮件入队。
    console.warn('[notifications] newsletter notify unavailable:', safeErrorCode(error))
  }
}

async function deliverNewsPublished(news) {
  if (!news || typeof news !== 'object' || news.status !== 'published') {
    return { ok: true, skipped: 'not-published' }
  }
  if (!db.enabled()) return { ok: false, skipped: 'db-disabled' }
  const newsId = String(news.id == null ? '' : news.id).trim()
  const rawTitle = truncateText(news.title, 300)
  if (!newsId || !rawTitle) return { ok: false, skipped: 'invalid-news' }

  const sourceId = newsId.slice(0, 100)
  const title = ('新内容：' + rawTitle).slice(0, 200)
  const summary = truncateText(news.summary, 1000)
  const body = (summary || rawTitle).slice(0, 1000)
  const newsIdEncoded = encodeURIComponent(newsId)
  const link = '/news/' + newsIdEncoded

  const previousRows = await db.query(
    "SELECT 1 AS hit FROM notifications WHERE kind = 'news' AND source_id = ? LIMIT 1",
    [sourceId],
  )
  const firstForNews = !(previousRows && previousRows[0])
  const recipients = await db.query(
    `SELECT s.user_id, s.token, s.news_in_app, s.news_email, c.email, c.email_verified
       FROM subscriptions s
       LEFT JOIN user_contacts c ON c.user_id = s.user_id
      WHERE s.news_in_app = 1 OR s.news_email = 1
      ORDER BY s.user_id ASC`,
  )
  const base = baseUrl()
  let inApp = 0
  let emails = 0
  for (const row of Array.isArray(recipients) ? recipients : []) {
    const userId = String(row.user_id == null ? '' : row.user_id)
    if (!userId) continue
    const wantsInApp = Number(row.news_in_app) === 1
    const wantsEmail = Number(row.news_email) === 1
    let inserted = false
    if (wantsInApp) {
      // INSERT IGNORE + 唯一键 (user_id, kind, source_id)：重复发布/编辑不会重置已读状态，也不会重复通知。
      const result = await db.execute(
        `INSERT IGNORE INTO notifications (user_id, kind, title, body, link, source_id, read_at, created_at)
         VALUES (?, 'news', ?, ?, ?, ?, NULL, ?)`,
        [userId, title, body, link, sourceId, db.dbNow()],
      )
      inserted = Boolean(result && Number(result.affectedRows) > 0)
      if (inserted) inApp += 1
    }
    if (!wantsEmail || Number(row.email_verified) !== 1) continue
    const email = validEmail(row.email) ? String(row.email).trim() : ''
    const token = String(row.token == null ? '' : row.token).trim()
    if (!email || !token) continue
    let shouldSend = false
    let emailOnlyKey = ''
    if (wantsInApp) {
      // 开了站内通知的用户：本次 INSERT IGNORE 新插入成功才发邮件（同一内容只发一次）。
      shouldSend = inserted
    } else if (firstForNews) {
      emailOnlyKey = userId + '|' + newsId
      if (!emailOnlySent.has(emailOnlyKey)) shouldSend = true
    }
    if (!shouldSend) continue
    if (emailOnlyKey) rememberEmailOnly(emailOnlyKey)
    const text = newsMailText({ base, title: rawTitle, summary: body, newsIdEncoded, token })
    // dedupeKey 不含收件邮箱：同一新闻对同一用户只入队一次（超长时由 outbox 做 sha256 折叠）。
    const delivery = await deliverMail(email, ('数科云栖校园 · 新内容：' + rawTitle).slice(0, 200), text, {
      kind: 'news',
      dedupeKey: 'news:' + newsId + ':' + userId,
    })
    if (delivery.counted) {
      emails += 1
    } else if (delivery.channel === 'none' && emailOnlyKey) {
      // 入队与直接发送都失败：撤销进程内去重标记，后续重触发还能再试。
      emailOnlySent.delete(emailOnlyKey)
    }
  }
  // 登录订阅用户处理完后，再旁路触发匿名邮件订阅推送（失败不影响上面的结果）。
  dispatchNewsletterNotify(news)
  return { ok: true, inApp, emails }
}

/**
 * 新内容发布通知：仅 status==='published' 时处理。
 * 站内通知只发给开启 news_in_app 的用户（INSERT IGNORE 去重）；邮件只发给 news_email=1 且已验证邮箱的用户。
 * @param {{id: string|number, title: string, summary?: string, status: string}} news
 * @returns {Promise<{ok: boolean, skipped?: string, inApp?: number, emails?: number}>}
 */
function notifyNewsPublished(news) {
  const run = newsChain
    .then(
      () => deliverNewsPublished(news),
      () => deliverNewsPublished(news),
    )
    .catch((error) => {
      console.warn('[notifications] news notify failed:', safeErrorCode(error))
      return { ok: false }
    })
  newsChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

// ----- 反馈回复 / 状态更新 -----

function feedbackStatusText(status) {
  if (status === 'resolved') return '已处理'
  if (status === 'closed') return '已关闭'
  if (status === 'open') return '待处理'
  return '已更新'
}

function feedbackMailText({ base, feedbackId, reply, statusText, token }) {
  const lines = ['你好：', '', '你提交的意见反馈有了新的进展。']
  if (feedbackId) lines.push('', '反馈编号：' + feedbackId)
  if (reply) lines.push('', '回复内容：', reply)
  lines.push('', '当前状态：' + statusText)
  lines.push(
    '',
    '查看通知：' + base + '/notifications',
    '你可以在站内「通知中心」查看通知并管理订阅。',
    '如果不再想收到反馈/评论处理邮件，可随时退订：' +
      base +
      '/unsubscribe?token=' +
      token +
      '&type=feedback',
    '',
    '本邮件由系统自动发送，请勿直接回复。',
  )
  return lines.join('\n')
}

function anonymousReplyText({ base, feedbackId, reply, statusText }) {
  const lines = ['你好：', '', '感谢你提交的意见反馈，运营回复如下：', '', reply]
  if (feedbackId) lines.push('', '反馈编号：' + feedbackId)
  lines.push('', '当前状态：' + statusText)
  lines.push(
    '',
    '本邮件是针对本次反馈的一次性回复，无需登录即可阅读。',
    '如需继续沟通，可再次通过站内「意见反馈」提交：' + base + '/feedback',
    '',
    '本邮件由系统自动发送，请勿直接回复。',
  )
  return lines.join('\n')
}

async function deliverFeedbackUpdate(input) {
  const payload = input && typeof input === 'object' ? input : {}
  if (!db.enabled()) return { ok: false, skipped: 'db-disabled' }
  const feedbackId = truncateText(payload.feedbackId, 100)
  if (!feedbackId) return { ok: false, skipped: 'missing-feedback-id' }
  const userId = payload.userId == null ? '' : String(payload.userId).trim()
  const status = ['open', 'resolved', 'closed'].indexOf(String(payload.status)) >= 0 ? String(payload.status) : ''
  const reply = truncateText(payload.reply, 1000)
  const adminNote = truncateText(payload.adminNote, 1000)
  const statusText = feedbackStatusText(status)
  const title = reply
    ? '你的反馈有新回复'
    : status === 'resolved'
      ? '你的反馈已处理'
      : status === 'closed'
        ? '反馈已关闭'
        : '反馈状态已更新'
  const body = (reply || adminNote || '反馈状态：' + statusText).slice(0, 1000)
  const base = baseUrl()
  let inApp = 0
  let emails = 0

  if (userId) {
    // 站内通知始终创建（不要求订阅开关）；同一反馈再次更新时刷新内容并重新置为未读。
    await upsertNotification({
      userId,
      kind: 'feedback',
      title,
      body,
      link: '/notifications',
      sourceId: feedbackId,
    })
    inApp = 1
  }

  if (userId) {
    // 邮件只在该用户开启 feedback_email 且邮箱已验证时发送。
    const target = await feedbackMailTarget(userId)
    if (target) {
      const subject = '数科云栖校园 · ' + title
      const text = feedbackMailText({ base, feedbackId, reply, statusText, token: target.token })
      const delivery = await deliverMail(target.email, subject, text, {
        kind: 'feedback',
        // 同一反馈 + 同一内容（标题/回复/状态/退订链接的指纹）只入队一次，helper 重试不会重复发信。
        dedupeKey: 'feedback:u:' + feedbackId + ':' + mailFingerprint(subject, text),
      })
      if (delivery.counted) emails += 1
    }
  } else if (reply && validEmail(payload.contact)) {
    // 匿名反馈但留了合法邮箱且管理员写了回复：发送一次性回复邮件（无需 token，无退订链接）。
    const subject = '数科云栖校园 · 你的反馈有新回复'
    const text = anonymousReplyText({ base, feedbackId, reply, statusText })
    const delivery = await deliverMail(String(payload.contact).trim(), subject, text, {
      kind: 'feedback',
      dedupeKey: 'feedback:a:' + feedbackId + ':' + mailFingerprint(subject, text),
    })
    if (delivery.counted) emails += 1
  }
  return { ok: true, inApp, emails }
}

/**
 * 反馈回复 / 状态更新通知。
 * userId 存在时始终写站内通知（同反馈 upsert，重新未读）；邮件还需 feedback_email=1 且邮箱已验证。
 * userId 为空但 contact 是合法邮箱且 reply 非空时，发送一次性匿名回复邮件。
 * @param {{feedbackId: string, userId?: string|null, contact?: string|null, status?: string, reply?: string|null, adminNote?: string|null}} payload
 * @returns {Promise<{ok: boolean, skipped?: string, inApp?: number, emails?: number}>}
 */
function notifyFeedbackUpdate(payload) {
  try {
    return deliverFeedbackUpdate(payload).catch((error) => {
      console.warn('[notifications] feedback notify failed:', safeErrorCode(error))
      return { ok: false }
    })
  } catch (error) {
    console.warn('[notifications] feedback notify failed:', safeErrorCode(error))
    return Promise.resolve({ ok: false })
  }
}

// ----- 评论审核结果 -----

const COMMENT_STATUS_TEXT = { approved: '已通过', rejected: '未通过', pending: '待审核' }

function commentTitle(status) {
  if (status === 'approved') return '你的评论已通过审核'
  if (status === 'rejected') return '你的评论未通过审核'
  return '评论状态已更新'
}

function commentMailText({ base, newsTitle, content, statusText, newsIdEncoded, token }) {
  const lines = ['你好：', '', '你发表在《' + newsTitle + '》下的评论有了新的审核结果。', '', '评论内容：', content]
  lines.push('', '当前状态：' + statusText)
  lines.push(
    '',
    '查看内容：' + base + '/news/' + newsIdEncoded,
    '你可以在站内「通知中心」查看通知并管理订阅。',
    '如果不再想收到反馈/评论处理邮件，可随时退订：' +
      base +
      '/unsubscribe?token=' +
      token +
      '&type=feedback',
    '',
    '本邮件由系统自动发送，请勿直接回复。',
  )
  return lines.join('\n')
}

async function deliverCommentModeration(input) {
  const payload = input && typeof input === 'object' ? input : {}
  if (!db.enabled()) return { ok: false, skipped: 'db-disabled' }
  const userId = payload.userId == null ? '' : String(payload.userId).trim()
  if (!userId) return { ok: true, skipped: 'no-user' }
  const commentId = truncateText(payload.commentId, 100)
  if (!commentId) return { ok: false, skipped: 'missing-comment-id' }
  const rawStatus = String(payload.status == null ? '' : payload.status).trim()
  const status = COMMENT_STATUS_TEXT[rawStatus] ? rawStatus : 'pending'
  const statusText = COMMENT_STATUS_TEXT[status]
  const newsTitle = truncateText(payload.newsTitle, 100) || '内容'
  const content = truncateText(payload.content, 200)
  const newsId = payload.newsId == null ? '' : String(payload.newsId).trim()
  const newsIdEncoded = encodeURIComponent(newsId)
  const title = commentTitle(status)
  const body = ('《' + newsTitle + '》：' + content).slice(0, 1000)
  const link = newsId ? '/news/' + newsIdEncoded : null

  // 站内通知始终创建；同一评论再次审核时 upsert 刷新并重新置为未读。
  await upsertNotification({ userId, kind: 'comment', title, body, link, sourceId: commentId })
  let emails = 0
  const target = await feedbackMailTarget(userId)
  if (target && newsId) {
    const subject = '数科云栖校园 · ' + title
    const text = commentMailText({ base: baseUrl(), newsTitle, content, statusText, newsIdEncoded, token: target.token })
    const delivery = await deliverMail(target.email, subject, text, {
      kind: 'comment',
      // 同一评论 + 同一审核状态 + 同一内容指纹只入队一次；状态或正文变化才会重新入队。
      dedupeKey: 'comment:moderation:' + commentId + ':' + status + ':' + mailFingerprint(subject, text),
    })
    if (delivery.counted) emails += 1
  }
  return { ok: true, inApp: 1, emails }
}

/**
 * 评论审核结果通知：仅 userId 存在时创建站内通知（kind='comment'）。
 * 邮件额外要求 subscriptions.feedback_email=1 且 user_contacts.email_verified=1（退订 type=feedback）。
 * @param {{userId?: string|null, commentId: string, newsId: string, newsTitle?: string, status: string, content?: string}} payload
 * @returns {Promise<{ok: boolean, skipped?: string, inApp?: number, emails?: number}>}
 */
function notifyCommentModeration(payload) {
  try {
    return deliverCommentModeration(payload).catch((error) => {
      console.warn('[notifications] comment notify failed:', safeErrorCode(error))
      return { ok: false }
    })
  } catch (error) {
    console.warn('[notifications] comment notify failed:', safeErrorCode(error))
    return Promise.resolve({ ok: false })
  }
}

// ----- 评论回复通知 -----
// 被回复的父评论属于某个登录用户（toUserId），且回复者不是父评论作者（调用方 news-mysql.cjs 判断）时触发；
// commentId 是本次新增回复的评论 id。source_id 使用 `reply:<commentId>`，与审核通知的 source_id=<commentId> 区分。

function commentReplyMailText({ base, newsTitle, replierName, content, newsIdEncoded, token }) {
  const lines = [
    '你好：',
    '',
    '你在《' + newsTitle + '》下的评论有新回复。',
    '',
    '回复者：' + replierName,
    '',
    '回复内容：',
    content,
  ]
  lines.push(
    '',
    '查看原文：' + base + '/news/' + newsIdEncoded,
    '你可以在站内「通知中心」查看通知并管理订阅。',
    '如果不再想收到反馈/评论处理邮件，可随时退订：' +
      base +
      '/unsubscribe?token=' +
      token +
      '&type=feedback',
    '',
    '本邮件由系统自动发送，请勿直接回复。',
  )
  return lines.join('\n')
}

async function deliverCommentReply(input) {
  const payload = input && typeof input === 'object' ? input : {}
  if (!db.enabled()) return { ok: false, skipped: 'db-disabled' }
  const userId = payload.toUserId == null ? '' : String(payload.toUserId).trim()
  if (!userId) return { ok: true, skipped: 'no-user' }
  const commentId = truncateText(payload.commentId, 100)
  if (!commentId) return { ok: false, skipped: 'missing-comment-id' }
  const newsId = payload.newsId == null ? '' : String(payload.newsId).trim()
  const newsIdEncoded = encodeURIComponent(newsId)
  const newsTitle = truncateText(payload.newsTitle, 100) || '内容'
  const replierName = truncateText(payload.replierName, 64) || '有人'
  const content = truncateText(payload.replyContent, 200)
  const title = '你的评论有新回复'
  const body = ('《' + newsTitle + '》' + replierName + ' 回复了你：' + content).slice(0, 1000)
  const link = newsId ? '/news/' + newsIdEncoded : null

  // 站内通知始终创建（不要求订阅开关）；同一回复再次触发时 upsert 刷新内容并重新置为未读。
  await upsertNotification({
    userId,
    kind: 'comment',
    title,
    body,
    link,
    sourceId: ('reply:' + commentId).slice(0, 100),
  })
  let emails = 0
  const target = await feedbackMailTarget(userId)
  if (target && newsId) {
    const subject = '数科云栖校园 · 你的评论有新回复'
    const text = commentReplyMailText({
      base: baseUrl(),
      newsTitle,
      replierName,
      content,
      newsIdEncoded,
      token: target.token,
    })
    const delivery = await deliverMail(target.email, subject, text, {
      kind: 'comment_reply',
      // 同一条新增回复（commentId）对同一被回复用户只入队一次；重复触发 helper 不会重复发信。
      dedupeKey: 'comment-reply:' + commentId + ':' + userId,
    })
    if (delivery.counted) emails += 1
  }
  return { ok: true, inApp: 1, emails }
}

/**
 * 评论回复通知（被回复者是登录用户时由 news-mysql.cjs 调用；匿名父评论/自回复由调用方跳过）。
 * - toUserId 为空：直接返回 { ok:true, skipped:'no-user' }，不查库、不写通知；
 * - 站内通知始终创建：kind='comment'、title='你的评论有新回复'、
 *   body=`《${newsTitle}》${replierName || '有人'} 回复了你：${replyContent 截断 200}`（≤1000）、
 *   link=`/news/${newsId}`、source_id=`reply:${commentId}`（重复触发 upsert 并重新未读）；
 * - 邮件：仅当该用户 subscriptions.feedback_email=1 且 user_contacts.email_verified=1 时，
 *   主题 `数科云栖校园 · 你的评论有新回复`，正文含新闻标题、回复者、回复内容、原文链接与
 *   `${BASE_URL}/unsubscribe?token=${token}&type=feedback` 退订链接；优先入队 outbox，失败回退直接发信；
 * - 永不向调用方 throw；邮件失败不影响已创建的站内通知。
 * @param {{toUserId?: string|null, commentId: string, newsId: string, newsTitle?: string, replyContent?: string, replierName?: string, parentAuthor?: string}} payload
 * @returns {Promise<{ok: boolean, skipped?: string, inApp?: number, emails?: number}>}
 */
function notifyCommentReply(payload) {
  try {
    return deliverCommentReply(payload).catch((error) => {
      console.warn('[notifications] comment reply notify failed:', safeErrorCode(error))
      return { ok: false }
    })
  } catch (error) {
    console.warn('[notifications] comment reply notify failed:', safeErrorCode(error))
    return Promise.resolve({ ok: false })
  }
}

module.exports = {
  handleNotifications,
  notifyNewsPublished,
  notifyFeedbackUpdate,
  notifyCommentModeration,
  notifyCommentReply,
}
