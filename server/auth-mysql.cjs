// server/auth-mysql.cjs —— 后台登录（MySQL 会话 + HttpOnly Cookie）
// 密码：Node 内置 scrypt 加盐哈希；会话：随机 token 只存 Cookie，数据库只存 sha256(token)。
const crypto = require('crypto')
const db = require('./mysql-db.cjs')
const rate = require('./guard/ratelimit.cjs')
const { clientIp } = require('./guard/session.cjs')
const verifySend = require('./verify-send.cjs')
const oauth = require('./oauth-providers.cjs')
const auditLog = require('./audit-log.cjs')
const twoFactor = require('./admin-2fa.cjs')
const stepup = require('./stepup.cjs')

const COOKIE = 'xy_admin_sid'
const IDLE_MINUTES = Number(process.env.SESSION_IDLE_MINUTES) > 0 ? Number(process.env.SESSION_IDLE_MINUTES) : 30
const IDLE_MS = IDLE_MINUTES * 60 * 1000
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60
const MAX_BODY = 64 * 1024

function sendJson(res, status, payload, extra) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    ...(res._cors || {}),
    ...(extra || {}),
  })
  res.end(body)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    let size = 0
    let done = false
    const fail = (error) => {
      if (done) return
      done = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (done) return
      size += chunk.length
      if (size > MAX_BODY) {
        fail(Object.assign(new Error('请求体太大'), { status: 413 }))
        req.destroy()
        return
      }
      body += chunk
    })
    req.on('end', () => {
      if (done) return
      done = true
      try {
        resolve(JSON.parse(body || '{}'))
      } catch (e) {
        reject(Object.assign(new Error('请求不是 JSON'), { status: 400 }))
      }
    })
    req.on('error', fail)
  })
}

function parseCookies(req) {
  const out = {}
  String((req.headers && req.headers.cookie) || '')
    .split(';')
    .forEach((part) => {
      const i = part.indexOf('=')
      if (i < 0) return
      const key = part.slice(0, i).trim()
      const value = part.slice(i + 1).trim()
      if (!key) return
      try {
        out[key] = decodeURIComponent(value)
      } catch (e) {
        out[key] = value
      }
    })
  return out
}

function isHttps(req) {
  return Boolean(req.socket && req.socket.encrypted) || req.headers['x-forwarded-proto'] === 'https'
}

function cookieHeader(token, maxAge, req) {
  const parts = [COOKIE + '=' + token, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=' + maxAge]
  if (isHttps(req)) parts.push('Secure')
  return parts.join('; ')
}

function publicUser(row) {
  const role = row.role === 'admin' ? 'admin' : row.role === 'user' ? 'user' : 'editor'
  const user = {
    id: String(row.id),
    username: String(row.username),
    name: String(row.name),
    role,
  }
  // 仅当查询结果带上了联系方式列时返回邮箱状态；未带列（如部分旧调用）不伪造字段。
  if (Object.prototype.hasOwnProperty.call(row, 'email_verified') || Object.prototype.hasOwnProperty.call(row, 'email')) {
    const email = row.email ? normalizeEmail(row.email) : ''
    user.email = email
    user.emailVerified = Boolean(email) && Number(row.email_verified) === 1
  }
  return user
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex')
}

/** 当前请求 Cookie 对应会话的 id（sha256(token)），用于把二次验证票据绑定到具体会话；无 Cookie 返回空串。 */
function sessionHashOf(req) {
  const token = parseCookies(req)[COOKIE]
  return token ? hashToken(token) : ''
}

function dbTimeMs(value) {
  if (!value) return NaN
  if (value instanceof Date) return value.getTime()
  const text = String(value).trim()
  if (!text) return NaN
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(text)) {
    return new Date(text.slice(0, 19).replace(' ', 'T') + 'Z').getTime()
  }
  return new Date(text).getTime()
}

function errorPayload(message, extra) {
  return Object.assign({ ok: false, error: message, message }, extra || {})
}

/** 写审计日志：即使审计模块异常也不影响主流程与响应。 */
async function audit(req, entry) {
  try {
    await auditLog.recordAudit(req, entry)
  } catch (error) {
    console.warn('[auth] audit', error && error.message)
  }
}

/** 校验当前登录会话；返回 { tokenHash, user } 或 null */
async function currentSession(req) {
  const token = parseCookies(req)[COOKIE]
  if (!token) return null
  const tokenHash = hashToken(token)
  const rows = await db.query(
    `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, u.id, u.username, u.name, u.role, u.status,
            c.email, c.email_verified
       FROM sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN user_contacts c ON c.user_id = u.id
      WHERE s.id = ? LIMIT 1`,
    [tokenHash],
  )
  const row = rows[0]
  if (!row) return null
  if (Number(row.status) !== 1) return null
  const nowMs = Date.now()
  const expiresMs = dbTimeMs(row.expires_at)
  const lastSeenMs = dbTimeMs(row.last_seen_at)
  if (!Number.isFinite(expiresMs) || nowMs >= expiresMs || !Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= IDLE_MS) {
    await db.execute('DELETE FROM sessions WHERE id = ?', [tokenHash]).catch(() => {})
    return null
  }
  // 滑动 30 分钟：每次有效使用都续期；页面隐藏后不再续期，超时即失效。
  const now = new Date(nowMs)
  await db
    .execute('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?', [
      db.dbNow(now),
      db.dbNow(new Date(nowMs + IDLE_MS)),
      tokenHash,
    ])
    .catch(() => {})
  return { tokenHash, user: publicUser(row) }
}

/**
 * 为已通过身份校验的用户建立登录会话（密码登录与两步验证第二步共用）：
 *   * 单会话互踢：同一账号的新登录会让旧设备/旧浏览器下线；
 *   * 30 分钟滑动 idle（expires_at 初始 = now + IDLE_MS，每次有效使用由 currentSession 续期）；
 *   * Cookie：HttpOnly / SameSite=Lax / Path=/ / Max-Age=7 天，HTTPS 下追加 Secure；
 *   * 更新 users.last_login_at，并顺手清理已过期会话。
 * 返回 { token, tokenHash, user, cookie }。
 */
async function createSession(req, row) {
  const token = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashToken(token)
  const now = new Date()
  const nowText = db.dbNow(now)
  const userId = String(row.id)
  // 一个账号只保留一个有效登录会话：新登录会让旧设备/旧浏览器下线。
  await db.execute('DELETE FROM sessions WHERE user_id = ?', [userId])
  await db.execute(
    `INSERT INTO sessions (id, user_id, expires_at, created_at, last_seen_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      tokenHash,
      userId,
      db.dbNow(new Date(now.getTime() + IDLE_MS)),
      nowText,
      nowText,
      clientIp(req).slice(0, 64),
      String(req.headers['user-agent'] || '').slice(0, 255),
    ],
  )
  await db.execute('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', [nowText, nowText, userId])
  // 顺手清理过期会话，避免 sessions 表无限增长
  db.execute('DELETE FROM sessions WHERE expires_at < ?', [nowText]).catch(() => {})
  return { token, tokenHash, user: publicUser(row), cookie: cookieHeader(token, COOKIE_MAX_AGE, req) }
}

/** 后台写接口鉴权：未登录 401；角色不符 403。通过时返回 user。 */
async function requireUser(req, res, roles) {
  try {
    if (!db.enabled()) {
      sendJson(res, 503, errorPayload('后台数据库未配置（需要 DB_DRIVER=mysql 与 MYSQL_* 环境变量）'))
      return null
    }
    if (!sameOrigin(req)) {
      sendJson(res, 403, errorPayload('请求来源不被允许'))
      return null
    }
    const session = await currentSession(req)
    if (!session) {
      sendJson(res, 401, errorPayload('未登录或登录已过期'))
      return null
    }
    const allowed = roles && roles.length ? roles : ['admin', 'editor']
    if (allowed.indexOf(session.user.role) < 0) {
      sendJson(res, 403, errorPayload('当前账号没有这项权限'))
      return null
    }
    return session.user
  } catch (error) {
    console.error('[auth] requireUser', error && error.message)
    sendJson(res, 503, errorPayload('数据库暂时不可用'))
    return null
  }
}

/** 同源检查：有 Origin/Referer 时必须匹配本站 Host；CLI/curl 没有这些头时放行。 */
function sameOrigin(req) {
  const host = String(req.headers.host || '').toLowerCase()
  const origin = String(req.headers.origin || '')
  const referer = String(req.headers.referer || '')
  const check = (value) => {
    if (!value) return true
    try {
      return new URL(value).host.toLowerCase() === host
    } catch (e) {
      return false
    }
  }
  if (origin && !check(origin)) return false
  if (referer && !check(referer)) return false
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase()
  if (site && site !== 'same-origin' && site !== 'same-site' && site !== 'none') return false
  return true
}

async function handleLogin(req, res) {
  if (!db.enabled()) {
    sendJson(res, 503, errorPayload('后台数据库未配置（需要 DB_DRIVER=mysql 与 MYSQL_* 环境变量）'))
    return
  }
  if (!sameOrigin(req)) {
    sendJson(res, 403, errorPayload('请求来源不被允许'))
    return
  }
  const ip = clientIp(req)
  const ipLimit = rate.take('login:ip:' + ip, 20, 6)
  if (!ipLimit.ok) {
    await audit(req, { action: 'auth.login.failed', detail: '登录尝试过于频繁（IP 限流）' })
    sendJson(res, 429, errorPayload('登录尝试过于频繁，请稍后再试'), {
      'retry-after': String(ipLimit.retryAfter),
    })
    return
  }
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    sendJson(res, error.status || 400, errorPayload(error.message))
    return
  }
  const username = String(body.username || '').trim()
  const password = String(body.password || '')
  if (!username || !password) {
    await audit(req, {
      action: 'auth.login.failed',
      actorUsername: username,
      detail: '缺少用户名或密码',
    })
    sendJson(res, 400, errorPayload('请输入用户名和密码'))
    return
  }
  const userLimit = rate.take('login:user:' + ip + '|' + username, 10, 5)
  if (!userLimit.ok) {
    await audit(req, {
      action: 'auth.login.failed',
      actorUsername: username,
      detail: '登录尝试过于频繁',
    })
    sendJson(res, 429, errorPayload('登录尝试过于频繁，请稍后再试'), {
      'retry-after': String(userLimit.retryAfter),
    })
    return
  }
  try {
    const rows = await db.query(
      `SELECT u.id, u.username, u.password_hash, u.name, u.role, u.status, c.email, c.email_verified
         FROM users u LEFT JOIN user_contacts c ON c.user_id = u.id
        WHERE u.username = ? OR c.email = ? LIMIT 1`,
      [username, normalizeEmail(username)],
    )
    const row = rows[0]
    const valid = row && Number(row.status) === 1 && db.verifyPassword(password, row.password_hash)
    if (!valid) {
      const isAdminTarget = Boolean(row && row.role === 'admin')
      const disabled = Boolean(row && Number(row.status) !== 1)
      await audit(req, {
        action: 'auth.login.failed',
        actorUsername: username,
        targetType: row ? 'user' : null,
        targetId: row ? String(row.id) : null,
        detail: (isAdminTarget ? '管理员登录失败：' : '') + (disabled ? '账号已停用' : '用户名或密码错误'),
      })
      sendJson(res, 401, errorPayload('用户名或密码错误'))
      return
    }
    // 管理员启用两步验证时：密码校验通过只创建 5 分钟挑战，不建会话、不发 Cookie、不更新 last_login。
    // 其他角色或未启用两步验证的管理员走原来的密码登录路径。
    if (row.role === 'admin' && (await twoFactor.isEnabled(String(row.id)))) {
      const challenge = twoFactor.createChallenge({ id: row.id, username: row.username })
      await audit(req, {
        actorUserId: String(row.id),
        actorUsername: String(row.username),
        action: 'auth.login.2fa_required',
        targetType: 'user',
        targetId: String(row.id),
        detail: '管理员密码校验通过，需完成两步验证',
      })
      sendJson(res, 200, {
        ok: true,
        need2fa: true,
        challengeId: challenge.challengeId,
        expiresAt: challenge.expiresAt,
        expiresIn: challenge.expiresIn,
      })
      return
    }
    const session = await createSession(req, row)
    await audit(req, {
      actorUserId: String(row.id),
      actorUsername: String(row.username),
      action: 'auth.login.success',
      targetType: 'user',
      targetId: String(row.id),
      detail: row.role === 'admin' ? '管理员登录成功' : '登录成功',
    })
    sendJson(
      res,
      200,
      { ok: true, user: session.user },
      { 'set-cookie': session.cookie },
    )
  } catch (error) {
    console.error('[auth] login', error && error.message)
    sendJson(res, 503, errorPayload('数据库暂时不可用'))
  }
}

const USERNAME_RE = /^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_TTL_MS = 10 * 60 * 1000
const PASSWORD_MIN = 8
const PASSWORD_MAX = 72

function passwordProblem(password) {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return '密码长度需为 8-72 位'
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return '密码至少包含字母和数字'
  }
  return ''
}

function inviteProblem(body) {
  const expected = String(process.env.REGISTER_INVITE_CODE || '').trim()
  if (!expected) return ''
  const actual = String(body.inviteCode || '').trim()
  if (!actual || actual !== expected) return '邀请码不正确或未填写'
  return ''
}

function generatePassword() {
  // 固定前缀含字母，后接 8 位十六进制随机数并补一个数字，保证同时包含字母和数字。
  return 'Xycg-' + crypto.randomBytes(4).toString('hex') + '9'
}

function normalizeEmail(value) {
  return String(value == null ? '' : value).trim().toLowerCase()
}

function validEmail(value) {
  return EMAIL_RE.test(value) && value.length <= 190
}

function hashCode(target, code) {
  const secret = String(process.env.SESSION_SECRET || 'xycg-verify-code')
  return crypto.createHash('sha256').update(target + '|' + code + '|' + secret).digest('hex')
}

async function contactValueTaken(email) {
  const rows = await db.query('SELECT user_id FROM user_contacts WHERE email = ? LIMIT 1', [email])
  return rows.length > 0
}

async function consumeCode(email, purpose, code) {
  if (!code) return { ok: false, error: '请输入验证码' }
  const rows = await db.query(
    `SELECT id, code_hash, expires_at, attempts FROM auth_codes
      WHERE target = ? AND purpose = ? AND used_at IS NULL
      ORDER BY id DESC LIMIT 1`,
    [email, purpose],
  )
  const row = rows[0]
  if (!row) return { ok: false, error: '验证码错误或已过期' }
  const nowText = db.dbNow()
  const expiresMs = dbTimeMs(row.expires_at)
  if (Number(row.attempts) >= 5 || !Number.isFinite(expiresMs) || Date.now() >= expiresMs) {
    await db.execute('UPDATE auth_codes SET used_at = ? WHERE id = ?', [nowText, row.id]).catch(() => {})
    return { ok: false, error: '验证码错误或已过期' }
  }
  const actual = Buffer.from(hashCode(email, String(code).trim()), 'hex')
  const expected = Buffer.from(String(row.code_hash || ''), 'hex')
  const matches = actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
  if (!matches) {
    await db.execute('UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ?', [row.id]).catch(() => {})
    return { ok: false, error: '验证码错误或已过期' }
  }
  await db.execute('UPDATE auth_codes SET used_at = ? WHERE id = ?', [nowText, row.id])
  return { ok: true }
}

async function handleSendCode(req, res) {
  if (!db.enabled()) {
    sendJson(res, 503, errorPayload('账号服务未配置（需要 DB_DRIVER=mysql 与 MYSQL_* 环境变量）'))
    return
  }
  if (!sameOrigin(req)) {
    sendJson(res, 403, errorPayload('请求来源不被允许'))
    return
  }
  const ip = clientIp(req)
  const ipLimit = rate.take('sendcode:ip:' + ip, 10, 5)
  if (!ipLimit.ok) {
    sendJson(res, 429, errorPayload('操作过于频繁，请稍后再试'), { 'retry-after': String(ipLimit.retryAfter) })
    return
  }
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    sendJson(res, error.status || 400, errorPayload(error.message))
    return
  }
  const purpose = String(body.purpose || 'register') === 'reset' ? 'reset' : 'register'
  const email = normalizeEmail(body.email || body.target)
  if (!validEmail(email)) {
    sendJson(res, 400, errorPayload('请输入正确的邮箱地址'))
    return
  }
  if (!verifySend.emailConfigured()) {
    sendJson(res, 503, errorPayload('邮件服务尚未配置，请联系管理员'))
    return
  }
  const targetLimit = rate.take('sendcode:target:' + email, 1, 1)
  if (!targetLimit.ok) {
    sendJson(res, 429, errorPayload('验证码发送过于频繁，请 60 秒后再试'), {
      'retry-after': String(targetLimit.retryAfter),
    })
    return
  }
  try {
    if (purpose === 'reset') {
      if (!(await contactValueTaken(email))) {
        sendJson(res, 404, errorPayload('该邮箱尚未绑定任何账号'))
        return
      }
    } else if (await contactValueTaken(email)) {
      sendJson(res, 409, errorPayload('该邮箱已被注册，请直接登录'))
      return
    }
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0')
    const now = new Date()
    const nowText = db.dbNow(now)
    await db.execute(
      'UPDATE auth_codes SET used_at = ? WHERE target = ? AND purpose = ? AND used_at IS NULL',
      [nowText, email, purpose],
    )
    await db.execute(
      `INSERT INTO auth_codes (target, purpose, code_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [email, purpose, hashCode(email, code), db.dbNow(new Date(now.getTime() + CODE_TTL_MS)), nowText],
    )
    try {
      await verifySend.sendEmailCode(email, code)
    } catch (error) {
      await db.execute('UPDATE auth_codes SET used_at = ? WHERE target = ? AND purpose = ? AND used_at IS NULL', [
        db.dbNow(), email, purpose,
      ]).catch(() => {})
      console.error('[auth] send-code', error && error.message)
      sendJson(res, 502, errorPayload('验证码发送失败，请稍后重试或联系管理员'))
      return
    }
    sendJson(res, 200, { ok: true, message: '验证码已发送，10 分钟内有效', expiresIn: 600 })
  } catch (error) {
    console.error('[auth] send-code', error && error.message)
    sendJson(res, 503, errorPayload('验证码发送失败，请稍后再试'))
  }
}

async function handleResetPassword(req, res) {
  if (!db.enabled()) {
    sendJson(res, 503, errorPayload('账号服务未配置'))
    return
  }
  if (!sameOrigin(req)) {
    sendJson(res, 403, errorPayload('请求来源不被允许'))
    return
  }
  const ip = clientIp(req)
  const limit = rate.take('reset:ip:' + ip, 10, 5)
  if (!limit.ok) {
    sendJson(res, 429, errorPayload('操作过于频繁，请稍后再试'), { 'retry-after': String(limit.retryAfter) })
    return
  }
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    sendJson(res, error.status || 400, errorPayload(error.message))
    return
  }
  const email = normalizeEmail(body.email || body.target)
  const code = String(body.code || '').trim()
  const newPassword = String(body.newPassword || '')
  if (!validEmail(email)) {
    sendJson(res, 400, errorPayload('请输入正确的邮箱地址'))
    return
  }
  if (!code) {
    sendJson(res, 400, errorPayload('请输入验证码'))
    return
  }
  const problem = passwordProblem(newPassword)
  if (problem) {
    sendJson(res, 400, errorPayload(problem))
    return
  }
  if (body.confirmPassword !== undefined && String(body.confirmPassword) !== newPassword) {
    sendJson(res, 400, errorPayload('两次输入的密码不一致'))
    return
  }
  try {
    const checked = await consumeCode(email, 'reset', code)
    if (!checked.ok) {
      sendJson(res, 400, errorPayload(checked.error))
      return
    }
    const rows = await db.query('SELECT user_id FROM user_contacts WHERE email = ? LIMIT 1', [email])
    if (!rows[0]) {
      sendJson(res, 400, errorPayload('该邮箱尚未绑定任何账号'))
      return
    }
    const nowText = db.dbNow()
    const targetUserId = String(rows[0].user_id)
    const updated = await db.execute('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
      db.hashPassword(newPassword),
      nowText,
      rows[0].user_id,
    ])
    await db.execute('DELETE FROM sessions WHERE user_id = ?', [rows[0].user_id])
    if (updated && Number(updated.affectedRows) > 0) {
      let actorUsername = null
      try {
        const userRows = await db.query('SELECT username FROM users WHERE id = ? LIMIT 1', [targetUserId])
        actorUsername = userRows[0] ? userRows[0].username : null
      } catch (lookupError) {
        actorUsername = null
      }
      await audit(req, {
        actorUserId: targetUserId,
        actorUsername,
        action: 'auth.password.reset',
        targetType: 'user',
        targetId: targetUserId,
        detail: '通过邮箱验证码重置密码',
      })
    }
    sendJson(res, 200, { ok: true, message: '密码已重置，请使用新密码登录' })
  } catch (error) {
    console.error('[auth] reset-password', error && error.message)
    sendJson(res, 503, errorPayload('密码重置失败，请稍后再试'))
  }
}

async function handleRegister(req, res) {
  if (!db.enabled()) {
    sendJson(res, 503, errorPayload('账号服务未配置（需要 DB_DRIVER=mysql 与 MYSQL_* 环境变量）'))
    return
  }
  if (!sameOrigin(req)) {
    sendJson(res, 403, errorPayload('请求来源不被允许'))
    return
  }
  const ip = clientIp(req)
  const ipLimit = rate.take('register:ip:' + ip, 5, 3)
  if (!ipLimit.ok) {
    sendJson(res, 429, errorPayload('注册过于频繁，请稍后再试'), {
      'retry-after': String(ipLimit.retryAfter),
    })
    return
  }
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    sendJson(res, error.status || 400, errorPayload(error.message))
    return
  }
  const username = String(body.username || '').trim()
  const password = String(body.password || '')
  const name = String(body.name || '').trim().slice(0, 32) || username
  if (!USERNAME_RE.test(username)) {
    sendJson(res, 400, errorPayload('用户名需为 3-24 位中文、字母、数字或下划线'))
    return
  }
  const passwordError = passwordProblem(password)
  if (passwordError) {
    sendJson(res, 400, errorPayload(passwordError))
    return
  }
  if (body.confirmPassword !== undefined && String(body.confirmPassword) !== password) {
    sendJson(res, 400, errorPayload('两次输入的密码不一致'))
    return
  }
  const email = body.email ? normalizeEmail(body.email) : ''
  const emailCode = String(body.emailCode || '').trim()
  if (email && !validEmail(email)) {
    sendJson(res, 400, errorPayload('请输入正确的邮箱地址'))
    return
  }
  const requireContact = String(process.env.REQUIRE_VERIFIED_CONTACT || '') === '1'
  if (requireContact && !email) {
    sendJson(res, 400, errorPayload('请先完成邮箱验证再注册'))
    return
  }
  // 邀请码仍可在未开启强制邮箱验证时使用；开启邮箱验证并完成验证后不再要求邀请码。
  if (!(requireContact && email)) {
    const inviteError = inviteProblem(body)
    if (inviteError) {
      sendJson(res, 403, errorPayload(inviteError))
      return
    }
  }
  try {
    const existing = await db.query('SELECT id FROM users WHERE username = ? LIMIT 1', [username])
    if (existing.length) {
      sendJson(res, 409, errorPayload('用户名已被注册，请换一个'))
      return
    }
    if (email && (await contactValueTaken(email))) {
      sendJson(res, 409, errorPayload('该邮箱已被注册，请直接登录'))
      return
    }
    if (email) {
      const checked = await consumeCode(email, 'register', emailCode)
      if (!checked.ok) {
        sendJson(res, 400, errorPayload('邮箱' + checked.error))
        return
      }
    }
    const now = new Date()
    const nowText = db.dbNow(now)
    const row = {
      id: 'u-' + crypto.randomBytes(6).toString('hex'),
      username,
      name,
      role: 'user',
      email: email || null,
      email_verified: email ? 1 : 0,
    }
    await db.execute(
      `INSERT INTO users (id, username, password_hash, name, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'user', 1, ?, ?)`,
      [row.id, username, db.hashPassword(password), name, nowText, nowText],
    )
    if (email) {
      try {
        await db.execute(
          `INSERT INTO user_contacts (user_id, email, email_verified, created_at, updated_at)
           VALUES (?, ?, 1, ?, ?)`,
          [row.id, email, nowText, nowText],
        )
      } catch (contactError) {
        await db.execute('DELETE FROM users WHERE id = ?', [row.id]).catch(() => {})
        throw contactError
      }
    }
    // 注册完成后直接建立登录会话（与登录共用同一个 HttpOnly Cookie）。
    const token = crypto.randomBytes(32).toString('hex')
    const tokenHash = hashToken(token)
    const expiresAt = new Date(now.getTime() + IDLE_MS)
    await db.execute(
      `INSERT INTO sessions (id, user_id, expires_at, created_at, last_seen_at, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        tokenHash,
        row.id,
        db.dbNow(expiresAt),
        nowText,
        nowText,
        ip.slice(0, 64),
        String(req.headers['user-agent'] || '').slice(0, 255),
      ],
    )
    await db.execute('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', [
      nowText,
      nowText,
      row.id,
    ])
    db.execute('DELETE FROM sessions WHERE expires_at < ?', [nowText]).catch(() => {})
    sendJson(
      res,
      201,
      { ok: true, user: publicUser(row) },
      { 'set-cookie': cookieHeader(token, COOKIE_MAX_AGE, req) },
    )
  } catch (error) {
    if (error && (error.code === 'ER_DUP_ENTRY' || error.errno === 1062)) {
      sendJson(res, 409, errorPayload('用户名已被注册，请换一个'))
      return
    }
    console.error('[auth] register', error && error.message)
    sendJson(res, 503, errorPayload('账号服务暂时不可用'))
  }
}

async function handleChangePassword(req, res) {
  if (!db.enabled()) {
    sendJson(res, 503, errorPayload('账号服务未配置（需要 DB_DRIVER=mysql 与 MYSQL_* 环境变量）'))
    return
  }
  if (!sameOrigin(req)) {
    sendJson(res, 403, errorPayload('请求来源不被允许'))
    return
  }
  const ip = clientIp(req)
  const limit = rate.take('password:ip:' + ip, 10, 5)
  if (!limit.ok) {
    sendJson(res, 429, errorPayload('操作过于频繁，请稍后再试'), {
      'retry-after': String(limit.retryAfter),
    })
    return
  }
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    sendJson(res, error.status || 400, errorPayload(error.message))
    return
  }
  const currentPassword = String(body.currentPassword || '')
  const newPassword = String(body.newPassword || '')
  if (!currentPassword || !newPassword) {
    sendJson(res, 400, errorPayload('请输入当前密码和新密码'))
    return
  }
  if (body.confirmPassword !== undefined && String(body.confirmPassword) !== newPassword) {
    sendJson(res, 400, errorPayload('两次输入的新密码不一致'))
    return
  }
  const problem = passwordProblem(newPassword)
  if (problem) {
    sendJson(res, 400, errorPayload(problem))
    return
  }
  if (currentPassword === newPassword) {
    sendJson(res, 400, errorPayload('新密码不能与当前密码相同'))
    return
  }
  try {
    const session = await currentSession(req)
    if (!session) {
      sendJson(res, 401, errorPayload('未登录或登录已过期'))
      return
    }
    const rows = await db.query('SELECT password_hash FROM users WHERE id = ? LIMIT 1', [session.user.id])
    if (!rows[0] || !db.verifyPassword(currentPassword, rows[0].password_hash)) {
      sendJson(res, 400, errorPayload('当前密码不正确'))
      return
    }
    const now = db.dbNow()
    await db.execute('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
      db.hashPassword(newPassword),
      now,
      session.user.id,
    ])
    // 保留当前会话，其余设备/浏览器全部下线。
    await db.execute('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [
      session.user.id,
      session.tokenHash,
    ])
    await audit(req, {
      actorUserId: session.user.id,
      actorUsername: session.user.username,
      action: 'auth.password.change',
      targetType: 'user',
      targetId: session.user.id,
      detail: '修改登录密码',
    })
    sendJson(res, 200, { ok: true, message: '密码已修改，其他设备已退出登录' })
  } catch (error) {
    console.error('[auth] password', error && error.message)
    sendJson(res, 503, errorPayload('密码修改失败，请稍后再试'))
  }
}

function adminUserRow(row) {
  return {
    id: String(row.id),
    username: String(row.username),
    name: String(row.name),
    role: row.role === 'admin' ? 'admin' : row.role === 'user' ? 'user' : 'editor',
    status: Number(row.status) === 1 ? 1 : 0,
    lastLoginAt: row.last_login_at ? db.dateTimeText(row.last_login_at) : '',
    createdAt: row.created_at ? db.dateTimeText(row.created_at) : '',
  }
}

async function handleAdminUsers(req, res, pathname) {
  const admin = await requireUser(req, res, ['admin'])
  if (!admin) return
  try {
    if (pathname === '/api/auth/admin/users') {
      if (req.method !== 'GET') {
        sendJson(res, 405, errorPayload('只支持 GET'))
        return
      }
      const q = String(new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('q') || '').trim()
      const columns = 'id, username, name, role, status, last_login_at, created_at'
      let rows
      if (q) {
        const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%'
        rows = await db.query(
          `SELECT ${columns} FROM users WHERE username LIKE ? OR name LIKE ? ORDER BY created_at DESC LIMIT 200`,
          [like, like],
        )
      } else {
        rows = await db.query(`SELECT ${columns} FROM users ORDER BY created_at DESC LIMIT 200`)
      }
      sendJson(res, 200, { ok: true, users: rows.map(adminUserRow) })
      return
    }
    const match = pathname.match(/^\/api\/auth\/admin\/users\/([^/]+)(?:\/(status|reset-password))?$/)
    if (!match) {
      sendJson(res, 404, errorPayload('用户管理接口不存在'))
      return
    }
    const id = decodeURIComponent(match[1])
    const action = match[2]
    const rows = await db.query('SELECT id, username, name, role, status FROM users WHERE id = ? LIMIT 1', [id])
    const target = rows[0]
    if (!target) {
      sendJson(res, 404, errorPayload('用户不存在'))
      return
    }
    if (action === 'status') {
      if (req.method !== 'POST') {
        sendJson(res, 405, errorPayload('只支持 POST'))
        return
      }
      if (target.role !== 'user' || String(target.id) === String(admin.id)) {
        sendJson(res, 403, errorPayload('目前只支持管理普通用户账号'))
        return
      }
      let body
      try {
        body = await readJson(req)
      } catch (error) {
        sendJson(res, error.status || 400, errorPayload(error.message))
        return
      }
      const status = Number(body.status) === 1 ? 1 : 0
      await db.execute('UPDATE users SET status = ?, updated_at = ? WHERE id = ?', [status, db.dbNow(), id])
      if (status === 0) await db.execute('DELETE FROM sessions WHERE user_id = ?', [id])
      await audit(req, {
        actorUserId: admin.id,
        actorUsername: admin.username,
        action: status === 0 ? 'admin.user.disable' : 'admin.user.enable',
        targetType: 'user',
        targetId: String(target.id),
        detail: '用户名：' + String(target.username),
      })
      sendJson(res, 200, { ok: true, status })
      return
    }
    if (action === 'reset-password') {
      if (req.method !== 'POST') {
        sendJson(res, 405, errorPayload('只支持 POST'))
        return
      }
      if (target.role !== 'user') {
        sendJson(res, 403, errorPayload('目前只支持管理普通用户账号'))
        return
      }
      let body = {}
      try {
        body = await readJson(req)
      } catch (error) {
        sendJson(res, error.status || 400, errorPayload(error.message))
        return
      }
      let password = String(body.password || '')
      let generated = false
      if (!password) {
        password = generatePassword()
        generated = true
      } else {
        const problem = passwordProblem(password)
        if (problem) {
          sendJson(res, 400, errorPayload(problem))
          return
        }
      }
      await db.execute('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
        db.hashPassword(password),
        db.dbNow(),
        id,
      ])
      await db.execute('DELETE FROM sessions WHERE user_id = ?', [id])
      await audit(req, {
        actorUserId: admin.id,
        actorUsername: admin.username,
        action: 'admin.user.reset_password',
        targetType: 'user',
        targetId: String(target.id),
        detail: '用户名：' + String(target.username),
      })
      sendJson(res, 200, { ok: true, generated, password: generated ? password : undefined })
      return
    }
    if (action === undefined) {
      if (req.method !== 'DELETE') {
        sendJson(res, 405, errorPayload('只支持 DELETE'))
        return
      }
      if (target.role !== 'user' || String(target.id) === String(admin.id)) {
        sendJson(res, 403, errorPayload('目前只支持删除普通用户账号'))
        return
      }
      await db.execute('DELETE FROM sessions WHERE user_id = ?', [id])
      await db.execute('DELETE FROM user_contacts WHERE user_id = ?', [id]).catch(() => {})
      await db.execute('DELETE FROM oauth_identities WHERE user_id = ?', [id]).catch(() => {})
      await db.execute('DELETE FROM user_data WHERE user_id = ?', [id]).catch(() => {})
      await db.execute('DELETE FROM users WHERE id = ?', [id])
      await audit(req, {
        actorUserId: admin.id,
        actorUsername: admin.username,
        action: 'admin.user.delete',
        targetType: 'user',
        targetId: String(target.id),
        detail: '用户名：' + String(target.username),
      })
      sendJson(res, 200, { ok: true })
      return
    }
    sendJson(res, 404, errorPayload('用户管理接口不存在'))
  } catch (error) {
    console.error('[auth] admin users', error && error.message)
    sendJson(res, 503, errorPayload('用户管理服务暂时不可用'))
  }
}

/** 管理员查看审计日志：GET /api/auth/admin/audit-logs?limit=&offset=&action=&actor= */
async function handleAdminAuditLogs(req, res) {
  const admin = await requireUser(req, res, ['admin'])
  if (!admin) return
  if (req.method !== 'GET') {
    sendJson(res, 405, errorPayload('只支持 GET'))
    return
  }
  try {
    const search = new URL(req.url || '/', 'http://127.0.0.1').searchParams
    const action = String(search.get('action') || '').trim().slice(0, 100)
    const actor = String(search.get('actor') || '').trim().slice(0, 100)
    const limit = auditLog.normalizeLimit(search.get('limit'))
    const offset = auditLog.normalizeOffset(search.get('offset'))
    const [items, total] = await Promise.all([
      auditLog.listAuditLogs({ limit, offset, action, actor }),
      auditLog.countAuditLogs({ action, actor }),
    ])
    sendJson(res, 200, { ok: true, items, total, limit, offset })
  } catch (error) {
    console.error('[auth] audit logs', error && error.message)
    sendJson(res, 503, errorPayload('审计日志服务暂时不可用'))
  }
}

async function handleMe(req, res) {
  if (!db.enabled()) {
    sendJson(res, 503, errorPayload('后台数据库未配置（需要 DB_DRIVER=mysql 与 MYSQL_* 环境变量）'))
    return
  }
  try {
    const session = await currentSession(req)
    if (!session) {
      sendJson(res, 401, errorPayload('未登录或登录已过期'))
      return
    }
    sendJson(res, 200, { ok: true, user: session.user })
  } catch (error) {
    console.error('[auth] me', error && error.message)
    sendJson(res, 503, errorPayload('数据库暂时不可用'))
  }
}

async function handleLogout(req, res) {
  const token = parseCookies(req)[COOKIE]
  let actor = null
  let deleted = false
  if (token && db.enabled()) {
    const tokenHash = hashToken(token)
    try {
      const rows = await db.query(
        `SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? LIMIT 1`,
        [tokenHash],
      )
      actor = rows[0] || null
    } catch (error) {
      actor = null
    }
    try {
      // 退出登录就把这个账号的会话全部删掉（当前会话 + 其它设备/浏览器残留的会话），
      // 不留下任何还能用的登录凭证。
      const result = actor
        ? await db.execute('DELETE FROM sessions WHERE user_id = ?', [String(actor.id)])
        : await db.execute('DELETE FROM sessions WHERE id = ?', [tokenHash])
      deleted = Boolean(result && Number(result.affectedRows) > 0)
    } catch (error) {
      console.error('[auth] logout', error && error.message)
    }
  }
  if (actor && deleted) {
    await audit(req, {
      actorUserId: String(actor.id),
      actorUsername: String(actor.username),
      action: 'auth.logout',
      targetType: 'user',
      targetId: String(actor.id),
      detail: '退出登录（清除该账号全部会话）',
    })
  }
  sendJson(
    res,
    200,
    { ok: true },
    {
      'set-cookie': cookieHeader('', 0, req),
      'cache-control': 'no-store',
    },
  )
}

function oauthBaseUrl(req) {
  const configured = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/$/, '')
  if (configured) return configured
  const proto = String(req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http')).split(',')[0].trim()
  return proto + '://' + String(req.headers.host || 'localhost')
}

function redirectTo(res, location, extra) {
  res.writeHead(302, { location, 'cache-control': 'no-store', ...(extra || {}) })
  res.end()
}

const oauthStates = new Map()

/** 生成并在内存登记一个 OAuth state（10 分钟有效）；extra 可携带二次验证（stepup）等附加信息。 */
function createOAuthState(provider, extra) {
  const now = Date.now()
  for (const [key, value] of oauthStates) {
    if (value.expires < now) oauthStates.delete(key)
  }
  const state = crypto.randomBytes(16).toString('hex')
  oauthStates.set(state, { ...(extra || {}), provider, expires: now + 10 * 60 * 1000 })
  return state
}

/** 拼出第三方授权跳转地址（redirect_uri 固定回本站的 /api/auth/oauth/:provider/callback）。 */
function oauthStartUrl(req, provider, state) {
  const redirectUri = oauthBaseUrl(req) + '/api/auth/oauth/' + provider + '/callback'
  return oauth.startUrl(provider, redirectUri, state)
}

/**
 * 二次验证（敏感操作）的第三方回调：必须「同一登录会话 + 同一用户 + 同一个第三方 open_id」才算验证通过。
 * 通过后签发一次性票据并跳回 /me，由前端接着完成导出 / 注销；失败则带 stepup_error 回 /me。
 */
async function finishStepUpOAuth(req, res, provider, info, pending, base) {
  const fail = (code) => redirectTo(res, base + '/me?stepup_error=' + encodeURIComponent(code))
  try {
    const session = await currentSession(req)
    if (!session) {
      redirectTo(res, base + '/login')
      return
    }
    const userId = String(session.user.id)
    if (String(pending.userId) !== userId || String(pending.sessionHash) !== session.tokenHash) {
      fail('session')
      return
    }
    const rows = await db.query(
      'SELECT id FROM oauth_identities WHERE provider = ? AND open_id = ? AND user_id = ? LIMIT 1',
      [provider, info.openId, userId],
    )
    if (!rows[0]) {
      await audit(req, {
        actorUserId: userId,
        actorUsername: String(session.user.username || ''),
        action: 'account.stepup.failed',
        targetType: 'user',
        targetId: userId,
        detail: '敏感操作二次验证失败：' + provider + ' 授权账号与当前登录账号不一致',
      })
      fail('identity')
      return
    }
    const { ticket } = stepup.issue({ userId, sessionHash: session.tokenHash })
    await audit(req, {
      actorUserId: userId,
      actorUsername: String(session.user.username || ''),
      action: 'account.stepup.success',
      targetType: 'user',
      targetId: userId,
      detail: '通过 ' + provider + ' 重新授权完成本人验证',
    })
    redirectTo(
      res,
      base +
        '/me?stepup_ticket=' +
        encodeURIComponent(ticket) +
        '&stepup_action=' +
        encodeURIComponent(String(pending.action || 'export')) +
        '&stepup_method=' +
        encodeURIComponent(provider),
    )
  } catch (error) {
    console.error('[oauth] stepup', provider, error && error.message)
    fail('failed')
  }
}

async function findOrCreateOAuthUser(provider, info) {
  const existing = await db.query(
    `SELECT u.id, u.username, u.name, u.role, u.status
       FROM oauth_identities o JOIN users u ON u.id = o.user_id
      WHERE o.provider = ? AND o.open_id = ? LIMIT 1`,
    [provider, info.openId],
  )
  if (existing[0]) {
    if (Number(existing[0].status) !== 1) return null
    return existing[0]
  }
  const nowText = db.dbNow()
  const userId = 'u-' + crypto.randomBytes(6).toString('hex')
  const username = provider + '_' + crypto.randomBytes(4).toString('hex')
  const name = String(info.nickname || provider + '用户').slice(0, 32)
  await db.execute(
    `INSERT INTO users (id, username, password_hash, name, role, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'user', 1, ?, ?)`,
    [userId, username, db.hashPassword(crypto.randomBytes(32).toString('hex')), name, nowText, nowText],
  )
  try {
    await db.execute(
      `INSERT INTO oauth_identities (provider, open_id, union_id, user_id, nickname, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [provider, info.openId, info.unionId || null, userId, name, nowText, nowText],
    )
  } catch (error) {
    await db.execute('DELETE FROM users WHERE id = ?', [userId]).catch(() => {})
    // 并发回调可能已经创建了同一身份，返回已有用户。
    const raced = await db.query(
      `SELECT u.id, u.username, u.name, u.role, u.status
         FROM oauth_identities o JOIN users u ON u.id = o.user_id
        WHERE o.provider = ? AND o.open_id = ? LIMIT 1`,
      [provider, info.openId],
    ).catch(() => [])
    if (raced[0]) return raced[0]
    throw error
  }
  return { id: userId, username, name, role: 'user', status: 1 }
}

async function handleOAuth(req, res, pathname) {
  const parts = pathname.split('/')
  const provider = parts[4] || ''
  const action = parts[5] || ''
  const base = oauthBaseUrl(req)
  if (!['qq', 'alipay'].includes(provider) || !['start', 'callback'].includes(action)) {
    sendJson(res, 404, errorPayload('第三方登录接口不存在'))
    return
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, errorPayload('只支持 GET'))
    return
  }
  if (!oauth.providerConfigured(provider)) {
    redirectTo(res, base + '/login?oauth_error=not_configured&provider=' + encodeURIComponent(provider))
    return
  }
  if (!db.enabled()) {
    redirectTo(res, base + '/login?oauth_error=database')
    return
  }
  const now = Date.now()
  if (action === 'start') {
    const state = createOAuthState(provider)
    try {
      redirectTo(res, oauthStartUrl(req, provider, state))
    } catch (error) {
      console.error('[oauth] start', provider, error && error.message)
      redirectTo(res, base + '/login?oauth_error=not_configured')
    }
    return
  }
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const state = url.searchParams.get('state') || ''
  // QQ / 微信回调参数名是 code；支付宝网页授权回调参数名是 auth_code，两者都接受。
  const code = url.searchParams.get('code') || url.searchParams.get('auth_code') || ''
  const saved = oauthStates.get(state)
  oauthStates.delete(state)
  if (!saved || saved.provider !== provider || saved.expires < now) {
    redirectTo(res, base + '/login?oauth_error=state_invalid')
    return
  }
  if (url.searchParams.get('error') || !code) {
    redirectTo(res, base + '/login?oauth_error=denied')
    return
  }
  try {
    const redirectUri = base + '/api/auth/oauth/' + provider + '/callback'
    const info = await oauth.exchangeCode(provider, code, redirectUri)
    if (saved.stepup) {
      // 敏感操作二次验证：只核验身份并签发一次性票据，不新建会话、不新建账号。
      await finishStepUpOAuth(req, res, provider, info, saved.stepup, base)
      return
    }
    const userRow = await findOrCreateOAuthUser(provider, info)
    if (!userRow) {
      redirectTo(res, base + '/login?oauth_error=disabled')
      return
    }
    const userId = String(userRow.id)
    await db.execute('DELETE FROM sessions WHERE user_id = ?', [userId])
    const token = crypto.randomBytes(32).toString('hex')
    const tokenHash = hashToken(token)
    const nowDate = new Date()
    const nowText = db.dbNow(nowDate)
    await db.execute(
      `INSERT INTO sessions (id, user_id, expires_at, created_at, last_seen_at, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        tokenHash,
        userId,
        db.dbNow(new Date(nowDate.getTime() + IDLE_MS)),
        nowText,
        nowText,
        clientIp(req).slice(0, 64),
        String(req.headers['user-agent'] || '').slice(0, 255),
      ],
    )
    await db.execute('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', [nowText, nowText, userId])
    await db.execute('UPDATE oauth_identities SET last_login_at = ?, nickname = ? WHERE provider = ? AND open_id = ?', [
      nowText, String(info.nickname || '').slice(0, 100), provider, info.openId,
    ]).catch(() => {})
    await audit(req, {
      actorUserId: userId,
      actorUsername: String(userRow.username || ''),
      action: 'auth.login.success',
      targetType: 'user',
      targetId: userId,
      detail: '第三方登录成功（' + provider + '）',
    })
    redirectTo(res, base + '/me', {
      'set-cookie': cookieHeader(token, COOKIE_MAX_AGE, req),
    })
  } catch (error) {
    console.error('[oauth]', provider, error && error.message)
    redirectTo(res, base + '/login?oauth_error=failed')
  }
}

/** 处理 /api/auth/*；返回 true 表示已接管。 */
async function handleAuth(req, res, pathname) {
  try {
    if (pathname === '/api/auth/providers') {
      if (req.method !== 'GET') {
        sendJson(res, 405, errorPayload('只支持 GET'))
        return
      }
      sendJson(res, 200, {
        ok: true,
        email: verifySend.emailConfigured(),
        oauth: oauth.oauthStatus(),
        inviteRequired: Boolean(String(process.env.REGISTER_INVITE_CODE || '').trim()),
        requireVerifiedContact: String(process.env.REQUIRE_VERIFIED_CONTACT || '') === '1',
      })
      return
    }
    if (pathname === '/api/auth/2fa' || pathname.startsWith('/api/auth/2fa/')) {
      await twoFactor.handleTwoFactor(req, res, pathname)
      return
    }
    if (pathname === '/api/auth/send-code') {
      if (req.method !== 'POST') {
        sendJson(res, 405, errorPayload('只支持 POST'))
        return
      }
      await handleSendCode(req, res)
      return
    }
    if (pathname === '/api/auth/reset-password') {
      if (req.method !== 'POST') {
        sendJson(res, 405, errorPayload('只支持 POST'))
        return
      }
      await handleResetPassword(req, res)
      return
    }
    if (pathname.startsWith('/api/auth/oauth/')) {
      await handleOAuth(req, res, pathname)
      return
    }
    if (pathname === '/api/auth/admin/users' || pathname.startsWith('/api/auth/admin/users/')) {
      await handleAdminUsers(req, res, pathname)
      return
    }
    if (pathname === '/api/auth/admin/audit-logs') {
      await handleAdminAuditLogs(req, res)
      return
    }
    if (pathname === '/api/auth/password') {
      if (req.method !== 'POST') {
        sendJson(res, 405, errorPayload('只支持 POST'))
        return
      }
      await handleChangePassword(req, res)
      return
    }
    if (pathname === '/api/auth/register') {
      if (req.method !== 'POST') {
        sendJson(res, 405, errorPayload('只支持 POST'))
        return
      }
      await handleRegister(req, res)
      return
    }
    if (pathname === '/api/auth/login') {
      if (req.method !== 'POST') {
        sendJson(res, 405, errorPayload('只支持 POST'))
        return
      }
      await handleLogin(req, res)
      return
    }
    if (pathname === '/api/auth/me') {
      if (req.method !== 'GET') {
        sendJson(res, 405, errorPayload('只支持 GET'))
        return
      }
      await handleMe(req, res)
      return
    }
    if (pathname === '/api/auth/logout') {
      if (req.method !== 'POST' && req.method !== 'DELETE') {
        sendJson(res, 405, errorPayload('只支持 POST'))
        return
      }
      await handleLogout(req, res)
      return
    }
    sendJson(res, 404, errorPayload('认证接口不存在'))
  } catch (error) {
    console.error('[auth]', error && error.message)
    if (!res.headersSent) sendJson(res, 500, errorPayload('认证服务异常'))
    else res.end()
  }
}

module.exports = {
  handleAuth,
  currentSession,
  createSession,
  requireUser,
  sameOrigin,
  sessionHashOf,
  createOAuthState,
  oauthStartUrl,
  hashEmailCode: hashCode,
  consumeEmailCode: consumeCode,
  COOKIE,
  sendJson,
  readJson,
}
