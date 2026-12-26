// server/account.cjs —— 账号自助：云端数据导出、普通用户自助注销，以及敏感操作前的二次验证（step-up）
//
// 路由（由 server/api.cjs 把 /api/account 前缀挂到本模块）：
//   GET  /api/account/stepup/methods       当前账号可用的本人验证方式（登录密码 / 绑定邮箱 / 支付宝）
//   POST /api/account/stepup/password      body { password } → 签发一次性票据
//   POST /api/account/stepup/email/send    向绑定且已验证的邮箱发送 6 位验证码
//   POST /api/account/stepup/email/verify  body { code } → 签发一次性票据
//   GET  /api/account/stepup/alipay/start  ?action=export|delete → 302 去支付宝重新授权（回 /me 带票据）
//   GET  /api/account/export               必须带 x-stepup-ticket 请求头（一次性、5 分钟、绑定会话）
//   POST /api/account/delete               body { confirm: 'DELETE', ticket }
//
// 约定：
// - 均需登录（复用 auth-mysql.cjs 的 Cookie 会话与 requireUser；未登录 401）。
// - 导出 / 注销属于敏感操作：必须先用登录密码、绑定邮箱验证码或支付宝重新授权完成本人验证，
//   拿到一次性票据后才能执行；没有票据（或票据过期/被重用）一律 403 + code=stepup_required。
// - 导出只包含本人账号基本信息、云端同步数据、版本号与本人反馈数量；
//   绝不返回 password_hash、会话令牌、验证码或其它用户信息，也不改动任何数据。
// - 自助注销仅 role === 'user' 可用；管理员/编辑返回 403，不允许删除管理员。
// - 注销在同一次数据库事务里删除 sessions、user_contacts、oauth_identities、user_data、
//   feedback 与 users；任一步失败整体回滚并返回 503。audit_logs 仅保留安全审计元数据，不删除。
const crypto = require('crypto')
const db = require('./mysql-db.cjs')
const auth = require('./auth-mysql.cjs')
const rate = require('./guard/ratelimit.cjs')
const { clientIp } = require('./guard/session.cjs')
const auditLog = require('./audit-log.cjs')
const verifySend = require('./verify-send.cjs')
const oauth = require('./oauth-providers.cjs')
const stepup = require('./stepup.cjs')

const ROUTE = '/api/account'
const EXPORT_PATH = ROUTE + '/export'
const DELETE_PATH = ROUTE + '/delete'
const STEPUP_METHODS_PATH = ROUTE + '/stepup/methods'
const STEPUP_PASSWORD_PATH = ROUTE + '/stepup/password'
const STEPUP_EMAIL_SEND_PATH = ROUTE + '/stepup/email/send'
const STEPUP_EMAIL_VERIFY_PATH = ROUTE + '/stepup/email/verify'
const STEPUP_ALIPAY_START_PATH = ROUTE + '/stepup/alipay/start'
// 强制绑定邮箱（普通账号未绑定已验证邮箱时登录后只能访问该流程）：
//   POST /api/account/email/send  body { email }        向待绑定邮箱发送 6 位验证码
//   POST /api/account/email/bind  body { email, code }  校验验证码并写入 user_contacts（email_verified=1）
const BIND_EMAIL_SEND_PATH = ROUTE + '/email/send'
const BIND_EMAIL_BIND_PATH = ROUTE + '/email/bind'
const BIND_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ALLOWED_ROLES = ['user', 'editor', 'admin']
const SELF_DELETE_DENIED = '管理员/编辑账号不支持自助注销，请联系管理员或通过后台管理处理'
const DELETE_FAILED = '账号注销失败，请稍后再试'
const SERVICE_UNAVAILABLE = '账号服务暂时不可用，请稍后再试'
const SESSION_EXPIRED = '未登录或登录已过期'
const STEPUP_REQUIRED = '此操作需要先完成本人身份验证'
const STEPUP_EXPORT_REQUIRED = '导出账号数据前需要先完成本人身份验证'
const STEPUP_DELETE_REQUIRED = '注销账号前需要先完成本人身份验证'
const STEPUP_EXPIRED = '本次验证已过期，请重新验证'
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000

// 子表删除语句集中为常量（表名不经外部输入拼接）；均按当前登录用户的 user_id 参数化删除。
const OWNED_TABLE_DELETES = {
  user_contacts: 'DELETE FROM user_contacts WHERE user_id = ?',
  oauth_identities: 'DELETE FROM oauth_identities WHERE user_id = ?',
  user_data: 'DELETE FROM user_data WHERE user_id = ?',
  feedback: 'DELETE FROM feedback WHERE user_id = ?',
  notifications: 'DELETE FROM notifications WHERE user_id = ?',
  subscriptions: 'DELETE FROM subscriptions WHERE user_id = ?',
}

function fail(message) {
  return { ok: false, error: message, message }
}

function failStepUp(message) {
  return Object.assign(fail(message), { code: 'stepup_required' })
}

/** 规范化 pathname：去掉查询串与末尾斜杠。 */
function cleanPath(pathname) {
  let p = String(pathname || '').split('?')[0]
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return p || '/'
}

function isHttps(req) {
  return Boolean(req.socket && req.socket.encrypted) || req.headers['x-forwarded-proto'] === 'https'
}

/** 清除登录 Cookie：属性与 auth-mysql.cjs 登录时写入的保持一致，只是 Max-Age=0。 */
function clearCookieHeader(req) {
  const parts = [auth.COOKIE + '=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0']
  if (isHttps(req)) parts.push('Secure')
  return parts.join('; ')
}

function isMissingTable(error) {
  return Boolean(error) && (error.code === 'ER_NO_SUCH_TABLE' || error.errno === 1146)
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 读取并校验 JSON body；失败时已写出响应并返回 null。 */
async function readBody(req, res) {
  let body
  try {
    body = await auth.readJson(req)
  } catch (error) {
    auth.sendJson(res, (error && error.status) || 400, fail((error && error.message) || '请求格式不正确'))
    return null
  }
  if (!isPlainObject(body)) {
    auth.sendJson(res, 400, fail('请求格式不正确'))
    return null
  }
  return body
}

/** user_data.data 可能以 JSON 字符串（MariaDB / 驱动配置差异）或已解析对象返回；坏数据一律按 null 处理。 */
function parseCloudData(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return isPlainObject(parsed) ? parsed : null
    } catch (error) {
      return null
    }
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value
  return null
}

function toNonNegativeInt(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

async function recordAudit(req, entry) {
  try {
    await auditLog.recordAudit(req, entry)
  } catch (error) {
    // 审计写入失败不影响主流程；只输出简短原因，不包含用户数据。
    console.warn('[account] audit', error && error.message)
  }
}

/** 可选查询：老库可能尚未建 user_data / feedback 等表，缺表时按“无数据”处理。 */
async function optionalRows(sql, params) {
  try {
    return await db.query(sql, params)
  } catch (error) {
    if (isMissingTable(error)) return []
    throw error
  }
}

/** 删除当前用户在某个子表里的记录；缺表忽略，其它错误继续抛出以触发事务回滚。 */
async function deleteOwned(connection, table, userId) {
  try {
    await connection.execute(OWNED_TABLE_DELETES[table], [userId])
  } catch (error) {
    if (isMissingTable(error)) return
    throw error
  }
}

/** 按邮箱等条件清理附属记录；旧库没有该表时忽略，其它错误触发事务回滚。 */
async function executeOptional(connection, sql, params) {
  try {
    return await connection.execute(sql, params)
  } catch (error) {
    if (isMissingTable(error)) return null
    throw error
  }
}

/* ---------------------------- 二次验证（step-up） ---------------------------- */

function maskEmail(email) {
  const text = String(email || '')
  const at = text.indexOf('@')
  if (at <= 0) return ''
  return text.slice(0, 1) + '***' + text.slice(at)
}

/**
 * 查当前账号可用于本人验证的凭据：
 * - email：绑定且已验证的邮箱；
 * - providers：已绑定的第三方登录（alipay / qq）。
 */
async function loadStepUpContext(userId) {
  const contacts = await optionalRows(
    'SELECT email FROM user_contacts WHERE user_id = ? AND email IS NOT NULL AND email_verified = 1 LIMIT 1',
    [userId],
  )
  const email = contacts[0] && contacts[0].email ? String(contacts[0].email) : ''
  const identities = await optionalRows('SELECT provider FROM oauth_identities WHERE user_id = ?', [userId])
  const providers = (identities || []).map((row) => String((row && row.provider) || '')).filter(Boolean)
  return { email, providers }
}

/** 第三方登录自动建的号（alipay_xxxxxxxx / qq_xxxxxxxx）：密码是随机生成的，本人并不知道，不能作为验证方式。 */
function isOAuthGeneratedAccount(user, providers) {
  return (providers || []).length > 0 && /^(alipay|qq)_[0-9a-f]{8}$/.test(String((user && user.username) || ''))
}

async function grantStepUp(req, res, user, detail) {
  const { ticket, expiresIn } = stepup.issue({
    userId: String(user.id),
    sessionHash: auth.sessionHashOf(req),
  })
  await recordAudit(req, {
    actorUserId: String(user.id),
    actorUsername: String(user.username || ''),
    action: 'account.stepup.success',
    targetType: 'user',
    targetId: String(user.id),
    detail,
  })
  auth.sendJson(res, 200, { ok: true, ticket, expiresIn })
}

async function handleStepUpMethods(req, res, user) {
  const ctx = await loadStepUpContext(String(user.id))
  auth.sendJson(res, 200, {
    ok: true,
    password: !isOAuthGeneratedAccount(user, ctx.providers),
    email: ctx.email ? maskEmail(ctx.email) : '',
    alipay: ctx.providers.indexOf('alipay') >= 0,
  })
}

async function handleStepUpPassword(req, res, user) {
  const ip = clientIp(req)
  const ipLimit = rate.take('account:stepup:ip:' + ip, 20, 10)
  if (!ipLimit.ok) {
    sendRateLimited(res, ipLimit)
    return
  }
  const userId = String(user.id)
  const userLimit = rate.take('account:stepup:user:' + ip + '|' + userId, 10, 5)
  if (!userLimit.ok) {
    sendRateLimited(res, userLimit)
    return
  }
  const body = await readBody(req, res)
  if (!body) return
  const password = typeof body.password === 'string' ? body.password : ''
  if (!password) {
    auth.sendJson(res, 400, fail('请输入当前登录密码'))
    return
  }
  if (password.length > 1024) {
    auth.sendJson(res, 400, fail('登录密码不正确'))
    return
  }
  let rows
  try {
    rows = await db.query('SELECT username, password_hash FROM users WHERE id = ? LIMIT 1', [userId])
  } catch (error) {
    console.error('[account] stepup lookup', error && error.message)
    auth.sendJson(res, 503, fail(SERVICE_UNAVAILABLE))
    return
  }
  const row = rows && rows[0] ? rows[0] : null
  if (!row || !db.verifyPassword(password, row.password_hash)) {
    await recordAudit(req, {
      actorUserId: userId,
      actorUsername: String(row ? row.username : user.username || ''),
      action: 'account.stepup.failed',
      targetType: 'user',
      targetId: userId,
      detail: '敏感操作二次验证失败：登录密码不正确',
    })
    auth.sendJson(res, 400, fail('登录密码不正确'))
    return
  }
  await grantStepUp(req, res, user, '通过登录密码完成本人验证')
}

async function handleStepUpEmailSend(req, res, user) {
  if (!verifySend.emailConfigured()) {
    auth.sendJson(res, 503, fail('邮件服务尚未配置，请稍后再试'))
    return
  }
  const ip = clientIp(req)
  const ipLimit = rate.take('account:stepup:email:ip:' + ip, 10, 5)
  if (!ipLimit.ok) {
    sendRateLimited(res, ipLimit)
    return
  }
  const userId = String(user.id)
  const targetLimit = rate.take('account:stepup:email:user:' + userId, 1, 1)
  if (!targetLimit.ok) {
    auth.sendJson(res, 429, fail('验证码发送过于频繁，请 60 秒后再试'), {
      'retry-after': String(targetLimit.retryAfter || 60),
    })
    return
  }
  const ctx = await loadStepUpContext(userId)
  if (!ctx.email) {
    auth.sendJson(res, 400, fail('当前账号未绑定已验证邮箱，无法使用邮箱验证码'))
    return
  }
  const now = new Date()
  const nowText = db.dbNow(now)
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0')
  try {
    await db.execute(
      "UPDATE auth_codes SET used_at = ? WHERE target = ? AND purpose = 'stepup' AND used_at IS NULL",
      [nowText, ctx.email],
    )
    await db.execute(
      `INSERT INTO auth_codes (target, purpose, code_hash, expires_at, created_at)
       VALUES (?, 'stepup', ?, ?, ?)`,
      [ctx.email, auth.hashEmailCode(ctx.email, code), db.dbNow(new Date(now.getTime() + EMAIL_CODE_TTL_MS)), nowText],
    )
    await verifySend.sendEmailCode(ctx.email, code)
  } catch (error) {
    await db
      .execute("UPDATE auth_codes SET used_at = ? WHERE target = ? AND purpose = 'stepup' AND used_at IS NULL", [
        db.dbNow(),
        ctx.email,
      ])
      .catch(() => {})
    console.error('[account] stepup email', error && error.message)
    auth.sendJson(res, 502, fail('验证码发送失败，请稍后重试'))
    return
  }
  auth.sendJson(res, 200, { ok: true, message: '验证码已发送至绑定邮箱，10 分钟内有效', expiresIn: 600 })
}

async function handleStepUpEmailVerify(req, res, user) {
  const ip = clientIp(req)
  const ipLimit = rate.take('account:stepup:verify:ip:' + ip, 30, 10)
  if (!ipLimit.ok) {
    sendRateLimited(res, ipLimit)
    return
  }
  const userId = String(user.id)
  const userLimit = rate.take('account:stepup:verify:user:' + ip + '|' + userId, 15, 5)
  if (!userLimit.ok) {
    sendRateLimited(res, userLimit)
    return
  }
  const body = await readBody(req, res)
  if (!body) return
  const code = String(body.code == null ? '' : body.code).trim()
  if (!/^\d{6}$/.test(code)) {
    auth.sendJson(res, 400, fail('请输入 6 位邮箱验证码'))
    return
  }
  const ctx = await loadStepUpContext(userId)
  if (!ctx.email) {
    auth.sendJson(res, 400, fail('当前账号未绑定已验证邮箱，无法使用邮箱验证码'))
    return
  }
  const result = await auth.consumeEmailCode(ctx.email, 'stepup', code)
  if (!result || !result.ok) {
    await recordAudit(req, {
      actorUserId: userId,
      actorUsername: String(user.username || ''),
      action: 'account.stepup.failed',
      targetType: 'user',
      targetId: userId,
      detail: '敏感操作二次验证失败：邮箱验证码不正确或已过期',
    })
    auth.sendJson(res, 400, fail((result && result.error) || '验证码错误或已过期'))
    return
  }
  await grantStepUp(req, res, user, '通过绑定邮箱验证码完成本人验证')
}

/* ------------------------ 强制绑定邮箱 ------------------------ */

function normalizeBindEmail(value) {
  return String(value == null ? '' : value).trim().toLowerCase()
}

async function loadVerifiedEmail(userId) {
  const rows = await db.query(
    'SELECT email FROM user_contacts WHERE user_id = ? AND email IS NOT NULL AND email_verified = 1 LIMIT 1',
    [userId],
  )
  return rows && rows[0] && rows[0].email ? normalizeBindEmail(rows[0].email) : ''
}

async function emailOwnedByOther(email, userId) {
  const rows = await db.query('SELECT user_id FROM user_contacts WHERE email = ? AND user_id <> ? LIMIT 1', [
    email,
    userId,
  ])
  return Boolean(rows && rows.length)
}

async function handleBindEmailSend(req, res, user) {
  if (!verifySend.emailConfigured()) {
    auth.sendJson(res, 503, fail('邮件服务尚未配置，请稍后再试'))
    return
  }
  const body = await readBody(req, res)
  if (!body) return
  const ip = clientIp(req)
  const ipLimit = rate.take('account:bindemail:ip:' + ip, 10, 5)
  if (!ipLimit.ok) {
    sendRateLimited(res, ipLimit)
    return
  }
  const email = normalizeBindEmail(body.email)
  if (!email || email.length > 190 || !BIND_EMAIL_RE.test(email)) {
    auth.sendJson(res, 400, fail('请输入正确的邮箱地址'))
    return
  }
  const userId = String(user.id)
  try {
    if (await loadVerifiedEmail(userId)) {
      auth.sendJson(res, 400, fail('当前账号已绑定邮箱，无需重复绑定'))
      return
    }
    if (await emailOwnedByOther(email, userId)) {
      auth.sendJson(res, 409, fail('该邮箱已被其他账号绑定，请换一个'))
      return
    }
  } catch (error) {
    console.error('[account] bind email precheck', error && error.message)
    auth.sendJson(res, 503, fail(SERVICE_UNAVAILABLE))
    return
  }
  const targetLimit = rate.take('account:bindemail:target:' + email, 1, 1)
  if (!targetLimit.ok) {
    auth.sendJson(res, 429, fail('验证码发送过于频繁，请 60 秒后再试'), {
      'retry-after': String(targetLimit.retryAfter || 60),
    })
    return
  }
  const userLimit = rate.take('account:bindemail:user:' + userId, 5, 2)
  if (!userLimit.ok) {
    sendRateLimited(res, userLimit)
    return
  }
  const now = new Date()
  const nowText = db.dbNow(now)
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0')
  try {
    await db.execute(
      "UPDATE auth_codes SET used_at = ? WHERE target = ? AND purpose = 'bind' AND used_at IS NULL",
      [nowText, email],
    )
    await db.execute(
      `INSERT INTO auth_codes (target, purpose, code_hash, expires_at, created_at)
       VALUES (?, 'bind', ?, ?, ?)`,
      [email, auth.hashEmailCode(email, code), db.dbNow(new Date(now.getTime() + EMAIL_CODE_TTL_MS)), nowText],
    )
    await verifySend.sendEmailCode(email, code)
  } catch (error) {
    await db
      .execute("UPDATE auth_codes SET used_at = ? WHERE target = ? AND purpose = 'bind' AND used_at IS NULL", [
        db.dbNow(),
        email,
      ])
      .catch(() => {})
    console.error('[account] bind email send', error && error.message)
    auth.sendJson(res, 502, fail('验证码发送失败，请稍后重试'))
    return
  }
  auth.sendJson(res, 200, { ok: true, message: '验证码已发送至 ' + email + '，10 分钟内有效', expiresIn: 600 })
}

async function handleBindEmailVerify(req, res, user) {
  const ip = clientIp(req)
  const ipLimit = rate.take('account:bindemail:verify:ip:' + ip, 30, 10)
  if (!ipLimit.ok) {
    sendRateLimited(res, ipLimit)
    return
  }
  const userId = String(user.id)
  const userLimit = rate.take('account:bindemail:verify:user:' + userId, 15, 5)
  if (!userLimit.ok) {
    sendRateLimited(res, userLimit)
    return
  }
  const body = await readBody(req, res)
  if (!body) return
  const email = normalizeBindEmail(body.email)
  if (!email || email.length > 190 || !BIND_EMAIL_RE.test(email)) {
    auth.sendJson(res, 400, fail('请输入正确的邮箱地址'))
    return
  }
  const code = String(body.code == null ? '' : body.code).trim()
  if (!/^\d{6}$/.test(code)) {
    auth.sendJson(res, 400, fail('请输入 6 位邮箱验证码'))
    return
  }
  try {
    if (await loadVerifiedEmail(userId)) {
      auth.sendJson(res, 400, fail('当前账号已绑定邮箱，无需重复绑定'))
      return
    }
    if (await emailOwnedByOther(email, userId)) {
      auth.sendJson(res, 409, fail('该邮箱已被其他账号绑定，请换一个'))
      return
    }
  } catch (error) {
    console.error('[account] bind email precheck', error && error.message)
    auth.sendJson(res, 503, fail(SERVICE_UNAVAILABLE))
    return
  }
  const result = await auth.consumeEmailCode(email, 'bind', code)
  if (!result || !result.ok) {
    auth.sendJson(res, 400, fail((result && result.error) || '验证码错误或已过期'))
    return
  }
  const nowText = db.dbNow()
  try {
    await db.execute(
      `INSERT INTO user_contacts (user_id, email, email_verified, created_at, updated_at)
       VALUES (?, ?, 1, ?, ?)
       ON DUPLICATE KEY UPDATE email = VALUES(email), email_verified = 1, updated_at = VALUES(updated_at)`,
      [userId, email, nowText, nowText],
    )
  } catch (error) {
    if (error && (error.code === 'ER_DUP_ENTRY' || error.errno === 1062)) {
      auth.sendJson(res, 409, fail('该邮箱已被其他账号绑定，请换一个'))
      return
    }
    console.error('[account] bind email save', error && error.message)
    auth.sendJson(res, 503, fail(SERVICE_UNAVAILABLE))
    return
  }
  await recordAudit(req, {
    actorUserId: userId,
    actorUsername: String(user.username || ''),
    action: 'account.email.bind',
    targetType: 'user',
    targetId: userId,
    detail: '通过邮箱验证码绑定邮箱：' + maskEmail(email),
  })
  auth.sendJson(res, 200, {
    ok: true,
    message: '邮箱绑定成功',
    user: Object.assign({}, user, { email, emailVerified: true }),
  })
}

async function handleStepUpAlipayStart(req, res, user) {
  if (!oauth.providerConfigured('alipay')) {
    auth.sendJson(res, 400, fail('支付宝登录尚未配置，暂不能使用支付宝验证'))
    return
  }
  const ctx = await loadStepUpContext(String(user.id))
  if (ctx.providers.indexOf('alipay') < 0) {
    auth.sendJson(res, 400, fail('当前账号未绑定支付宝，无法使用支付宝验证'))
    return
  }
  const url = new URL(req.url || '/', 'http://127.0.0.1')
    const rawAction = url.searchParams.get('action')
    const action = rawAction === 'delete' ? 'delete' : rawAction === 'cloud-delete' ? 'cloud-delete' : 'export'
  const state = auth.createOAuthState('alipay', {
    stepup: { userId: String(user.id), sessionHash: auth.sessionHashOf(req), action },
  })
  res.writeHead(302, {
    location: auth.oauthStartUrl(req, 'alipay', state),
    'cache-control': 'no-store',
  })
  res.end()
}

/* ---------------------------- GET /api/account/export ---------------------------- */

async function handleExport(req, res, user) {
  const userId = String(user.id)
  const ticket = String((req.headers && req.headers['x-stepup-ticket']) || '')
  if (!stepup.consume(ticket, { userId, sessionHash: auth.sessionHashOf(req) })) {
    auth.sendJson(res, 403, failStepUp(ticket ? STEPUP_EXPIRED : STEPUP_EXPORT_REQUIRED))
    return
  }
  const contacts = await optionalRows('SELECT email FROM user_contacts WHERE user_id = ? LIMIT 1', [userId])
  const contact = contacts && contacts[0] ? contacts[0] : null
  const dataRows = await optionalRows('SELECT data, revision FROM user_data WHERE user_id = ? LIMIT 1', [
    userId,
  ])
  const dataRow = dataRows && dataRows[0] ? dataRows[0] : null
  const feedbackRows = await optionalRows('SELECT COUNT(*) AS n FROM feedback WHERE user_id = ?', [userId])
  const feedback = feedbackRows && feedbackRows[0] ? feedbackRows[0] : null

  await recordAudit(req, {
    actorUserId: userId,
    actorUsername: String(user.username || ''),
    action: 'account.export',
    targetType: 'user',
    targetId: userId,
    detail: '完成本人验证后导出账号云端数据',
  })

  auth.sendJson(res, 200, {
    ok: true,
    exportedAt: new Date().toISOString(),
    account: {
      id: userId,
      username: String(user.username),
      name: String(user.name),
      role: user.role,
      email: contact && contact.email ? String(contact.email) : null,
    },
    cloudData: dataRow ? parseCloudData(dataRow.data) : null,
    cloudRevision: dataRow ? toNonNegativeInt(dataRow.revision) : 0,
    feedbackCount: feedback ? toNonNegativeInt(feedback.n) : 0,
  })
}

/* ---------------------------- POST /api/account/delete ---------------------------- */

function sendRateLimited(res, limit) {
  auth.sendJson(res, 429, fail('操作过于频繁，请稍后再试'), {
    'retry-after': String((limit && limit.retryAfter) || 60),
  })
}

async function handleDelete(req, res, user) {
  if (!user || user.role !== 'user') {
    auth.sendJson(res, 403, fail(SELF_DELETE_DENIED))
    return
  }

  const body = await readBody(req, res)
  if (!body) return
  const confirm = typeof body.confirm === 'string' ? body.confirm : ''
  const ticket = typeof body.ticket === 'string' ? body.ticket : ''
  if (confirm !== 'DELETE') {
    auth.sendJson(res, 400, fail('请输入 DELETE 以确认注销账号'))
    return
  }

  // 本人验证：必须是本会话、本账号刚签发的、未过期未使用的一次性票据。
  const userId = String(user.id)
  if (!stepup.consume(ticket, { userId, sessionHash: auth.sessionHashOf(req) })) {
    auth.sendJson(res, 403, failStepUp(ticket ? STEPUP_EXPIRED : STEPUP_DELETE_REQUIRED))
    return
  }

  // 限流：IP 与 IP + 用户维度，防止拿到票据后仍然刷接口。
  const ip = clientIp(req)
  const ipLimit = rate.take('account:delete:ip:' + ip, 20, 10)
  if (!ipLimit.ok) {
    sendRateLimited(res, ipLimit)
    return
  }
  const userLimit = rate.take('account:delete:user:' + ip + '|' + userId, 10, 5)
  if (!userLimit.ok) {
    sendRateLimited(res, userLimit)
    return
  }

  let row
  try {
    const rows = await db.query(
      'SELECT id, username, role, status FROM users WHERE id = ? LIMIT 1',
      [userId],
    )
    row = rows && rows[0] ? rows[0] : null
  } catch (error) {
    console.error('[account] delete lookup', error && error.message)
    auth.sendJson(res, 503, fail(SERVICE_UNAVAILABLE))
    return
  }
  // 会话已通过校验但仍查不到 / 已停用：统一按未登录处理，不向调用方区分具体原因。
  if (!row || Number(row.status) !== 1) {
    auth.sendJson(res, 401, fail(SESSION_EXPIRED))
    return
  }
  if (row.role !== 'user') {
    auth.sendJson(res, 403, fail(SELF_DELETE_DENIED))
    return
  }

  const pool = await db.ensureReady()
  const connection = await pool.getConnection()
  let inTransaction = false
  let committed = false
  try {
    await connection.beginTransaction()
    inTransaction = true
    // 锁住用户行：避免校验通过后角色被并发提升，或账号已被其它请求删除。
    const [lockedRows] = await connection.execute(
      'SELECT id, username, role, status FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
      [userId],
    )
    const locked = lockedRows && lockedRows[0] ? lockedRows[0] : null
    if (!locked || Number(locked.status) !== 1) {
      const gone = new Error('账号不存在或已停用')
      gone.accountDeleteCode = 'ACCOUNT_GONE'
      throw gone
    }
    if (locked.role !== 'user') {
      const denied = new Error(SELF_DELETE_DENIED)
      denied.accountDeleteCode = 'ACCOUNT_ROLE'
      throw denied
    }
    const username = String(locked.username || row.username || '')
    const [contactRows] = await connection.execute(
      'SELECT email FROM user_contacts WHERE user_id = ? LIMIT 1 FOR UPDATE',
      [userId],
    )
    const email = contactRows && contactRows[0] && contactRows[0].email ? String(contactRows[0].email) : ''

    // 先删子表、最后删 users；任一语句失败都整体回滚，不留下半注销状态。
    await connection.execute('DELETE FROM sessions WHERE user_id = ?', [userId])
    // 评论保留讨论上下文但去掉账号关联与昵称；个人通知、订阅偏好、待发邮件与验证码一并删除。
    await executeOptional(
      connection,
      "UPDATE news_comments SET user_id = NULL, author = '已注销用户' WHERE user_id = ?",
      [userId],
    )
    await executeOptional(connection, 'UPDATE audit_logs SET actor_user_id = NULL, actor_username = ? WHERE actor_user_id = ?', [
      '已注销用户',
      userId,
    ])
    await deleteOwned(connection, 'notifications', userId)
    await deleteOwned(connection, 'subscriptions', userId)
    if (email) {
      await executeOptional(connection, 'DELETE FROM newsletter_subscriptions WHERE email = ?', [email])
      await executeOptional(connection, 'DELETE FROM email_outbox WHERE to_email = ?', [email])
    }
    await executeOptional(connection, 'DELETE FROM auth_codes WHERE target = ? OR target = ? OR target = ?', [
      email,
      username,
      email ? email.toLowerCase() : username,
    ])
    await deleteOwned(connection, 'user_contacts', userId)
    await deleteOwned(connection, 'oauth_identities', userId)
    await deleteOwned(connection, 'user_data', userId)
    await deleteOwned(connection, 'feedback', userId)
    const [removed] = await connection.execute("DELETE FROM users WHERE id = ? AND role = 'user'", [userId])
    if (!removed || Number(removed.affectedRows) !== 1) {
      throw new Error('账号记录未按预期删除')
    }
    await connection.commit()
    committed = true

    // 提交成功后写一条审计（只含操作元数据；audit_logs 不随账号删除，失败不影响注销结果）。
    await recordAudit(req, {
      actorUserId: null,
      actorUsername: '已注销用户',
      action: 'account.delete.self',
      targetType: 'user',
      targetId: 'deleted',
      detail: '普通用户完成本人验证后通过“我的”页面自助注销账号',
    })

    auth.sendJson(res, 200, { ok: true, message: '账号已注销' }, { 'set-cookie': clearCookieHeader(req) })
  } catch (error) {
    if (inTransaction && !committed) {
      try {
        await connection.rollback()
      } catch (rollbackError) {
        console.error('[account] rollback', rollbackError && rollbackError.message)
      }
    }
    if (error && error.accountDeleteCode === 'ACCOUNT_GONE') {
      auth.sendJson(res, 401, fail(SESSION_EXPIRED))
      return
    }
    if (error && error.accountDeleteCode === 'ACCOUNT_ROLE') {
      auth.sendJson(res, 403, fail(SELF_DELETE_DENIED))
      return
    }
    console.error('[account] delete', error && error.message)
    auth.sendJson(res, 503, fail(DELETE_FAILED))
  } finally {
    try {
      connection.release()
    } catch (releaseError) {
      /* 释放连接失败不改变已写出的响应 */
    }
  }
}

/* ---------------------------- 路由分发 ---------------------------- */

/**
 * 处理 /api/account（含子路径）；返回 true 表示已接管。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} pathname
 * @returns {Promise<boolean>}
 */
async function handleAccount(req, res, pathname) {
  const path = cleanPath(pathname)
  if (path !== ROUTE && !path.startsWith(ROUTE + '/')) return false
  const method = String(req.method || '').toUpperCase()
  try {
    if (path === STEPUP_METHODS_PATH) {
      if (method !== 'GET') {
        auth.sendJson(res, 405, fail('只支持 GET'), { allow: 'GET' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleStepUpMethods(req, res, user)
      return true
    }
    if (path === STEPUP_PASSWORD_PATH) {
      if (method !== 'POST') {
        auth.sendJson(res, 405, fail('只支持 POST'), { allow: 'POST' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleStepUpPassword(req, res, user)
      return true
    }
    if (path === STEPUP_EMAIL_SEND_PATH) {
      if (method !== 'POST') {
        auth.sendJson(res, 405, fail('只支持 POST'), { allow: 'POST' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleStepUpEmailSend(req, res, user)
      return true
    }
    if (path === STEPUP_EMAIL_VERIFY_PATH) {
      if (method !== 'POST') {
        auth.sendJson(res, 405, fail('只支持 POST'), { allow: 'POST' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleStepUpEmailVerify(req, res, user)
      return true
    }
    if (path === STEPUP_ALIPAY_START_PATH) {
      if (method !== 'GET') {
        auth.sendJson(res, 405, fail('只支持 GET'), { allow: 'GET' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleStepUpAlipayStart(req, res, user)
      return true
    }
    if (path === BIND_EMAIL_SEND_PATH) {
      if (method !== 'POST') {
        auth.sendJson(res, 405, fail('只支持 POST'), { allow: 'POST' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleBindEmailSend(req, res, user)
      return true
    }
    if (path === BIND_EMAIL_BIND_PATH) {
      if (method !== 'POST') {
        auth.sendJson(res, 405, fail('只支持 POST'), { allow: 'POST' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleBindEmailVerify(req, res, user)
      return true
    }
    if (path === EXPORT_PATH) {
      if (method !== 'GET') {
        auth.sendJson(res, 405, fail('只支持 GET'), { allow: 'GET' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleExport(req, res, user)
      return true
    }
    if (path === DELETE_PATH) {
      if (method !== 'POST') {
        auth.sendJson(res, 405, fail('只支持 POST'), { allow: 'POST' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleDelete(req, res, user)
      return true
    }
    if (method !== 'GET' && method !== 'POST') {
      auth.sendJson(res, 405, fail('只支持 GET、POST'), { allow: 'GET, POST' })
      return true
    }
    auth.sendJson(res, 404, fail('接口不存在'))
    return true
  } catch (error) {
    console.error('[account]', error && error.message)
    if (!res.headersSent) auth.sendJson(res, 503, fail(SERVICE_UNAVAILABLE))
    else res.end()
    return true
  }
}

module.exports = { handleAccount }
