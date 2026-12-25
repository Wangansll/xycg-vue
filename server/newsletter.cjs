// server/newsletter.cjs —— 匿名邮件订阅（double opt-in）、确认 / 退订与新闻邮件推送
// 路由（由 api.cjs 挂载 /api/newsletter 前缀；全部公开，无需登录）：
//   POST /api/newsletter/subscribe    提交邮箱；不存在 / pending / 已退订 → 发送确认邮件；已确认 → 不重复发信，响应一致
//   POST /api/newsletter/confirm      凭确认 token 完成订阅（不自动执行，由用户在确认页点击按钮触发）
//   POST /api/newsletter/unsubscribe  凭退订 token 退订（可重复点击，返回 alreadyUnsubscribed）
// 业务 helper（异步、永不向调用方 throw）：
//   notifyNewsletterSubscribers(news) 新闻发布后向 status='confirmed' 的匿名订阅者推送内容更新邮件
// 约定：日志只输出错误码，不输出邮箱 / token / 正文；SQL 全部参数化。
const crypto = require('crypto')
const db = require('./mysql-db.cjs')
const verifySend = require('./verify-send.cjs')
const { sendJson, readJson, sameOrigin } = require('./auth-mysql.cjs')
const rate = require('./guard/ratelimit.cjs')
const { clientIp } = require('./guard/session.cjs')

const DEFAULT_BASE_URL = 'https://xycg.online'
const EMAIL_MAX = 190
const TOKEN_BYTES = 24
const TOKEN_RE = /^[a-f0-9]{48}$/
const MAX_RECIPIENTS = 2000
const CONFIRM_SUBJECT = '数科云栖校园 · 请确认你的邮件订阅'
const SUBSCRIBE_MESSAGE = '如果该邮箱可订阅，确认邮件已发送，请查收并点击确认链接。'

// 令牌桶参数：perMin = 每分钟补充令牌数，burst = 桶容量。
// 订阅：单 IP 突发 5 次，之后约 1 次 / 2 分钟（≈ 每 10 分钟 5 次）；同邮箱突发 1 次、每分钟补充 1 次（60 秒冷却）。
const SUBSCRIBE_IP_RATE = 0.5
const SUBSCRIBE_IP_BURST = 5
const SUBSCRIBE_EMAIL_RATE = 1
const SUBSCRIBE_EMAIL_BURST = 1
const CONFIRM_IP_RATE = 10
const CONFIRM_IP_BURST = 20
const UNSUBSCRIBE_IP_RATE = 10
const UNSUBSCRIBE_IP_BURST = 20

const ROUTES = {
  '/api/newsletter/subscribe': 'POST',
  '/api/newsletter/confirm': 'POST',
  '/api/newsletter/unsubscribe': 'POST',
}

const RATE_MESSAGES = {
  subscribeIp: '订阅请求过于频繁，请稍后再试',
  subscribeEmail: '该邮箱操作过于频繁，请 60 秒后再试',
  confirmIp: '操作过于频繁，请稍后再试',
  unsubscribeIp: '操作过于频繁，请稍后再试',
}

// ---------- 通用工具 ----------

function fail(res, status, message, extra, headers) {
  sendJson(res, status, { ok: false, error: message, message, ...(extra || {}) }, headers)
}

function methodNotAllowed(res, allow) {
  fail(res, 405, '不支持的请求方法（只支持 ' + allow + '）', { code: 'METHOD_NOT_ALLOWED' }, { allow })
}

function tooMany(res, limit, message) {
  const raw = limit && Number(limit.retryAfter)
  const retryAfter = Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : 60
  fail(res, 429, message, { code: 'RATE_LIMITED', retryAfter }, { 'retry-after': String(retryAfter) })
}

function baseUrl() {
  const configured = String(process.env.PUBLIC_BASE_URL || '').trim()
  const base = configured || DEFAULT_BASE_URL
  return base.replace(/\/+$/, '') || DEFAULT_BASE_URL
}

/** 只用于日志的脱敏错误码：绝不输出 error.message（可能包含 SQL 参数 / 邮箱 / 令牌）。 */
function safeErrorCode(error) {
  if (error && typeof error.code === 'string' && error.code) return error.code.slice(0, 64)
  if (error && typeof error.name === 'string' && error.name) return error.name.slice(0, 64)
  return 'unexpected error'
}

function newToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString('hex')
}

function isDuplicateError(error) {
  return Boolean(error && (error.code === 'ER_DUP_ENTRY' || error.errno === 1062))
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function normalizeEmail(value) {
  return String(value == null ? '' : value).trim().toLowerCase()
}

/**
 * 简单但严格的邮箱校验：≤190、单个 @、域名含点、不含空白 / 控制字符，
 * 本地部分与域名都不能以点开头 / 结尾或包含连续点；返回空串表示合法，否则返回中文原因。
 */
function emailProblem(email) {
  if (!email) return '请输入邮箱地址'
  if (email.length > EMAIL_MAX) return '邮箱地址过长（最多 190 个字符）'
  for (const ch of email) {
    const code = ch.codePointAt(0) || 0
    if (code <= 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f) || /\s/.test(ch)) {
      return '邮箱地址不能包含空白或控制字符'
    }
  }
  const parts = email.split('@')
  if (parts.length !== 2) return '请输入正确的邮箱地址（需要包含且只包含一个 @）'
  const local = parts[0]
  const domain = parts[1]
  if (!local || !domain) return '请输入正确的邮箱地址'
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return '请输入正确的邮箱地址（域名需包含点）'
  }
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return '请输入正确的邮箱地址'
  return ''
}

function validEmail(email) {
  return emailProblem(email) === ''
}

/** 限流键里不放明文邮箱：hash 后再拼 key。 */
function emailRateKey(email) {
  return crypto.createHash('sha256').update(email).digest('hex').slice(0, 24)
}

function readBody(req, res) {
  return readJson(req).then(
    (body) => ({ ok: true, body }),
    (error) => {
      fail(res, error && error.status ? error.status : 400, (error && error.message) || '请求不是 JSON')
      return { ok: false }
    },
  )
}

function badBody(res) {
  fail(res, 400, '请求内容格式不正确')
}

/** 去掉字符串里的 CR / LF / TAB，避免邮件主题头注入。 */
function singleLine(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, max)
}

// ---------- 邮件发送：优先 email-outbox 入队，失败 / 缺失回退 sendMail ----------

/**
 * 惰性加载 email-outbox 的 enqueueEmail：模块可能尚未创建（并行开发 / 旧部署），
 * 任何加载失败都返回 null，由调用方回退 verify-send.sendMail。
 */
function loadEnqueueEmail() {
  try {
    const outbox = require('./email-outbox.cjs')
    if (outbox && typeof outbox.enqueueEmail === 'function') return outbox.enqueueEmail
  } catch (error) {
    if (!error || error.code !== 'MODULE_NOT_FOUND') {
      console.warn('[newsletter] email outbox unavailable:', safeErrorCode(error))
    }
  }
  return null
}

/**
 * 统一邮件出口：优先 enqueueEmail({to,subject,text,kind:'newsletter',dedupeKey})；
 * 入队抛错 / 返回非 ok / 模块缺失时回退 verifySend.sendMail({to,subject,text})。
 * 永不向外抛错；返回 { ok, via: 'outbox' | 'smtp' | 'none' }。日志不包含邮箱 / token / 正文。
 */
async function deliverMail({ to, subject, text, dedupeKey }) {
  const enqueueEmail = loadEnqueueEmail()
  if (enqueueEmail) {
    try {
      const result = await enqueueEmail({
        to,
        subject,
        text,
        kind: 'newsletter',
        dedupeKey: dedupeKey || null,
      })
      if (result && result.ok === true) return { ok: true, via: 'outbox' }
      // email-outbox 失败时返回 { ok:false, error:<错误码> }；只记录形如错误码的短字符串，绝不打印原始报错。
      let candidate = ''
      if (result && typeof result.error === 'string') candidate = result.error
      else if (result && typeof result.code === 'string') candidate = result.code
      const code = /^[A-Za-z0-9_.-]{1,64}$/.test(candidate) ? candidate : 'not-ok'
      console.warn('[newsletter] email outbox rejected:', code)
    } catch (error) {
      console.warn('[newsletter] email outbox enqueue failed:', safeErrorCode(error))
    }
  }
  try {
    await verifySend.sendMail({ to, subject, text })
    return { ok: true, via: 'smtp' }
  } catch (error) {
    console.warn('[newsletter] direct mail failed:', safeErrorCode(error))
    return { ok: false, via: 'none' }
  }
}

function confirmMailText(confirmToken) {
  const link = baseUrl() + '/newsletter/confirm?token=' + confirmToken
  return [
    '你好：',
    '',
    '你正在订阅「数科云栖校园」的内容更新邮件。',
    '',
    '请点击下面的链接确认订阅：',
    link,
    '',
    '必须点击上面的确认链接，订阅才会生效；确认后，有新内容发布时我们会通过邮件通知你。',
    '如果这不是你本人的操作，请忽略本邮件，未确认的邮箱不会收到内容更新邮件。',
    '',
    '本邮件由系统自动发送，请勿直接回复。',
  ].join('\n')
}

function newsMailText({ newsId, title, summary, unsubscribeToken }) {
  const base = baseUrl()
  const lines = ['你好：', '', '数科云栖校园发布了新内容：', '', title]
  if (summary && summary !== title) lines.push('', summary)
  lines.push(
    '',
    '阅读全文：' + base + '/news/' + encodeURIComponent(newsId),
    '',
    '这是一封匿名邮件订阅的内容更新。如果不再想收到新内容邮件，可随时退订：',
    base + '/newsletter/unsubscribe?token=' + unsubscribeToken,
    '',
    '本邮件由系统自动发送，请勿直接回复。',
  )
  return lines.join('\n')
}

// ---------- 订阅写库 ----------

/**
 * 按邮箱推进订阅状态：
 *   - 不存在：INSERT pending（新建 confirm / unsubscribe token）
 *   - pending：轮换 confirm_token（旧确认链接失效），updated_at 刷新
 *   - confirmed：不发确认邮件（返回 send:false）
 *   - unsubscribed：重置为 pending、轮换 confirm_token、清空 confirmed_at / unsubscribed_at
 * unsubscribe_token 始终保留（重新订阅后旧退订链接仍然有效，避免退订入口失效）。
 * 返回 { send: boolean, confirmToken?: string }。
 */
async function upsertSubscription(email, nowText) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const rows = await db.query('SELECT id, status FROM newsletter_subscriptions WHERE email = ? LIMIT 1', [email])
    const row = rows && rows[0]
    if (!row) {
      const confirmToken = newToken()
      const unsubscribeToken = newToken()
      try {
        await db.execute(
          `INSERT INTO newsletter_subscriptions
             (email, status, confirm_token, unsubscribe_token, created_at, confirmed_at, unsubscribed_at, updated_at)
           VALUES (?, 'pending', ?, ?, ?, NULL, NULL, ?)`,
          [email, confirmToken, unsubscribeToken, nowText, nowText],
        )
        return { send: true, confirmToken }
      } catch (error) {
        // 并发下同邮箱已被另一请求插入：重读一次，按已有行处理。
        if (isDuplicateError(error) && attempt === 0) continue
        throw error
      }
    }
    if (row.status === 'confirmed') return { send: false }
    const confirmToken = newToken()
    const result = await db.execute(
      `UPDATE newsletter_subscriptions
          SET status = 'pending', confirm_token = ?, confirmed_at = NULL, unsubscribed_at = NULL, updated_at = ?
        WHERE id = ? AND status <> 'confirmed'`,
      [confirmToken, nowText, row.id],
    )
    if (result && Number(result.affectedRows) === 0) {
      // 并发下刚被其他请求确认：按已订阅处理，不重复发确认邮件。
      return { send: false }
    }
    return { send: true, confirmToken }
  }
  throw new Error('newsletter upsert retry exhausted')
}

// ---------- 路由处理：POST /api/newsletter/subscribe ----------

async function handleSubscribe(req, res) {
  if (!sameOrigin(req)) {
    fail(res, 403, '请求来源不被允许')
    return
  }
  if (!db.enabled()) {
    fail(res, 503, '邮件订阅服务暂未开启，请稍后再试')
    return
  }
  const ip = clientIp(req)
  const ipLimit = rate.take('newsletter:subscribe:ip:' + ip, SUBSCRIBE_IP_RATE, SUBSCRIBE_IP_BURST)
  if (!ipLimit.ok) {
    tooMany(res, ipLimit, RATE_MESSAGES.subscribeIp)
    return
  }
  const parsed = await readBody(req, res)
  if (!parsed.ok) return
  const body = parsed.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    badBody(res)
    return
  }
  const email = normalizeEmail(body.email)
  const problem = emailProblem(email)
  if (problem) {
    fail(res, 400, problem, { code: 'BAD_EMAIL' })
    return
  }
  const emailLimit = rate.take('newsletter:subscribe:email:' + emailRateKey(email), SUBSCRIBE_EMAIL_RATE, SUBSCRIBE_EMAIL_BURST)
  if (!emailLimit.ok) {
    tooMany(res, emailLimit, RATE_MESSAGES.subscribeEmail)
    return
  }

  let outcome
  try {
    outcome = await upsertSubscription(email, db.dbNow())
  } catch (error) {
    console.error('[newsletter] subscribe failed:', safeErrorCode(error))
    fail(res, 503, '订阅暂时不可用，请稍后再试')
    return
  }

  if (outcome.send) {
    // 发信失败也返回同一句通用成功：不向客户端泄露投递状态 / 邮箱是否存在；只记录错误码。
    const delivered = await deliverMail({
      to: email,
      subject: CONFIRM_SUBJECT,
      text: confirmMailText(outcome.confirmToken),
      dedupeKey: null,
    })
    if (!delivered.ok) console.warn('[newsletter] confirmation mail not delivered')
  }
  // 无论新订阅、pending 重发、已确认还是发送失败，都用同一条响应，避免枚举邮箱订阅状态。
  sendJson(res, 200, { ok: true, message: SUBSCRIBE_MESSAGE })
}

// ---------- 路由处理：POST /api/newsletter/confirm ----------

async function handleConfirm(req, res) {
  if (!sameOrigin(req)) {
    fail(res, 403, '请求来源不被允许')
    return
  }
  if (!db.enabled()) {
    fail(res, 503, '邮件订阅服务暂未开启，请稍后再试')
    return
  }
  const ip = clientIp(req)
  const ipLimit = rate.take('newsletter:confirm:ip:' + ip, CONFIRM_IP_RATE, CONFIRM_IP_BURST)
  if (!ipLimit.ok) {
    tooMany(res, ipLimit, RATE_MESSAGES.confirmIp)
    return
  }
  const parsed = await readBody(req, res)
  if (!parsed.ok) return
  const body = parsed.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    badBody(res)
    return
  }
  const token = String(body.token == null ? '' : body.token).trim()
  if (!token) {
    fail(res, 400, '确认链接不完整，缺少确认令牌', { code: 'MISSING_TOKEN' })
    return
  }
  if (!TOKEN_RE.test(token)) {
    fail(res, 400, '确认链接无效或已失效')
    return
  }

  const rows = await db.query('SELECT id, status FROM newsletter_subscriptions WHERE confirm_token = ? LIMIT 1', [token])
  const row = rows && rows[0]
  if (!row) {
    fail(res, 404, '确认链接无效或已失效')
    return
  }
  if (row.status === 'confirmed') {
    // 不轮换 confirm_token：重复点击确认链接仍可识别，返回已确认而不是报错。
    sendJson(res, 200, { ok: true, alreadyConfirmed: true })
    return
  }
  if (row.status !== 'pending') {
    fail(res, 400, '该订阅已退订，此确认链接已失效，请重新提交订阅', { code: 'CONFIRM_EXPIRED' })
    return
  }
  const nowText = db.dbNow()
  const result = await db.execute(
    `UPDATE newsletter_subscriptions
        SET status = 'confirmed', confirmed_at = ?, unsubscribed_at = NULL, updated_at = ?
      WHERE id = ? AND status = 'pending'`,
    [nowText, nowText, row.id],
  )
  if (result && Number(result.affectedRows) === 0) {
    // 并发重复确认 / 期间被退订：重读后给出对应结果。
    const again = await db.query('SELECT status FROM newsletter_subscriptions WHERE id = ? LIMIT 1', [row.id])
    const current = again && again[0]
    if (current && current.status === 'confirmed') {
      sendJson(res, 200, { ok: true, alreadyConfirmed: true })
      return
    }
    if (current && current.status === 'unsubscribed') {
      fail(res, 400, '该订阅已退订，此确认链接已失效，请重新提交订阅', { code: 'CONFIRM_EXPIRED' })
      return
    }
    fail(res, 404, '确认链接无效或已失效')
    return
  }
  // 不返回邮箱，只确认状态。
  sendJson(res, 200, { ok: true, confirmed: true })
}

// ---------- 路由处理：POST /api/newsletter/unsubscribe ----------

async function handleUnsubscribe(req, res) {
  if (!sameOrigin(req)) {
    fail(res, 403, '请求来源不被允许')
    return
  }
  if (!db.enabled()) {
    fail(res, 503, '邮件订阅服务暂未开启，请稍后再试')
    return
  }
  const ip = clientIp(req)
  const ipLimit = rate.take('newsletter:unsubscribe:ip:' + ip, UNSUBSCRIBE_IP_RATE, UNSUBSCRIBE_IP_BURST)
  if (!ipLimit.ok) {
    tooMany(res, ipLimit, RATE_MESSAGES.unsubscribeIp)
    return
  }
  const parsed = await readBody(req, res)
  if (!parsed.ok) return
  const body = parsed.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    badBody(res)
    return
  }
  const token = String(body.token == null ? '' : body.token).trim()
  if (!token) {
    fail(res, 400, '退订链接不完整，缺少退订令牌', { code: 'MISSING_TOKEN' })
    return
  }
  if (!TOKEN_RE.test(token)) {
    fail(res, 404, '退订链接无效或已失效')
    return
  }

  const rows = await db.query(
    'SELECT id, status FROM newsletter_subscriptions WHERE unsubscribe_token = ? LIMIT 1',
    [token],
  )
  const row = rows && rows[0]
  if (!row) {
    fail(res, 404, '退订链接无效或已失效')
    return
  }
  if (row.status === 'unsubscribed') {
    sendJson(res, 200, { ok: true, alreadyUnsubscribed: true })
    return
  }
  const nowText = db.dbNow()
  await db.execute(
    `UPDATE newsletter_subscriptions
        SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ?
      WHERE id = ?`,
    [nowText, nowText, row.id],
  )
  sendJson(res, 200, { ok: true, unsubscribed: true })
}

// ---------- 业务 helper：新闻发布后向匿名订阅者推送 ----------

/**
 * 向 status='confirmed' 的匿名邮件订阅者推送一条新内容邮件。
 * - 永不向调用方 throw；任何失败都只返回 { ok:false, ... } 并输出不含敏感信息的日志；
 * - 每次最多取 2000 个已确认订阅者（按 id 升序），不做自动分页；
 * - 优先 enqueueEmail（dedupeKey = newsletter:<newsId>:<rowId>，重复调用不重复入队）；
 *   入队不可用 / 失败时逐条回退 sendMail；单个收件人失败不阻断后续；
 * - 不写站内通知、不给登录用户发信（账号订阅由 notifications.cjs 负责）。
 * @param {{id: string|number, title: string, summary?: string}} news
 * @returns {Promise<{ok: boolean, queued?: number, failed?: number, skipped?: number, total?: number, skippedReason?: string}>}
 */
async function notifyNewsletterSubscribers(news) {
  try {
    if (!db.enabled()) return { ok: false, skippedReason: 'db-disabled' }
    const input = news && typeof news === 'object' ? news : {}
    const newsId = String(input.id == null ? '' : input.id).trim()
    const title = singleLine(input.title, 200)
    if (!newsId || !title) return { ok: false, skippedReason: 'invalid-news' }
    const summary = String(input.summary == null ? '' : input.summary)
      .replace(/\r\n?/g, '\n')
      .trim()
      .slice(0, 1000)
    const subject = ('数科云栖校园 · 新内容：' + title).slice(0, 255)

    let rows
    try {
      rows = await db.query(
        "SELECT id, email, unsubscribe_token FROM newsletter_subscriptions WHERE status = 'confirmed' ORDER BY id ASC LIMIT 2000",
        [],
      )
    } catch (error) {
      console.warn('[newsletter] recipient query failed:', safeErrorCode(error))
      return { ok: false, queued: 0, failed: 0, skippedReason: 'query-failed' }
    }
    const list = Array.isArray(rows) ? rows.slice(0, MAX_RECIPIENTS) : []
    let queued = 0
    let failed = 0
    let skipped = 0
    for (const row of list) {
      const email = normalizeEmail(row && row.email)
      const unsubscribeToken = String((row && row.unsubscribe_token) || '').trim()
      if (!validEmail(email) || !unsubscribeToken) {
        skipped += 1
        continue
      }
      // 超长 key 由 email-outbox 用确定性 sha256 折叠（不在此截断，避免截断碰撞）。
      const dedupeKey = 'newsletter:' + newsId + ':' + String(row.id)
      const delivered = await deliverMail({
        to: email,
        subject,
        text: newsMailText({ newsId, title, summary, unsubscribeToken }),
        dedupeKey,
      })
      if (delivered.ok) queued += 1
      else failed += 1
    }
    return { ok: true, queued, failed, skipped, total: list.length }
  } catch (error) {
    console.warn('[newsletter] notify failed:', safeErrorCode(error))
    return { ok: false, queued: 0, failed: 0, skippedReason: 'error' }
  }
}

// ---------- 路由入口 ----------

function requestPath(req, pathname) {
  const raw = pathname || (req && req.url) || '/'
  return (
    String(raw)
      .split('?')[0]
      .replace(/\/+$/, '') || '/'
  )
}

/**
 * 处理 /api/newsletter/*；返回 true 表示已接管，false 表示不是本模块路径。
 * 全部响应 JSON（sendJson 已带 no-store）；错误统一 { ok:false, error, message }。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} [pathname]
 * @returns {Promise<boolean>}
 */
async function handleNewsletter(req, res, pathname) {
  const path = requestPath(req, pathname)
  if (path !== '/api/newsletter' && !path.startsWith('/api/newsletter/')) return false
  const allow = hasOwn(ROUTES, path) ? ROUTES[path] : ''
  if (!allow) {
    fail(res, 404, '订阅接口不存在')
    return true
  }
  const method = String((req && req.method) || 'GET').toUpperCase()
  if (method !== allow) {
    methodNotAllowed(res, allow)
    return true
  }
  try {
    if (path === '/api/newsletter/subscribe') await handleSubscribe(req, res)
    else if (path === '/api/newsletter/confirm') await handleConfirm(req, res)
    else await handleUnsubscribe(req, res)
  } catch (error) {
    console.error('[newsletter] request failed:', safeErrorCode(error))
    if (!res.headersSent) {
      fail(res, 503, '邮件订阅服务暂时不可用，请稍后再试')
    } else {
      try {
        res.end()
      } catch (e) {
        /* ignore */
      }
    }
  }
  return true
}

module.exports = { handleNewsletter, notifyNewsletterSubscribers }
