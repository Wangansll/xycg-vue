// server/admin-2fa.cjs —— 管理员 TOTP 两步验证（RFC 6238，零新依赖）
//
// 安全约定：
//   * TOTP：HMAC-SHA1 / 30 秒步长 / 6 位码 / 允许 ±1 个时间窗，恒定时间比较；
//   * 密钥：AES-256-GCM 静态加密，密钥 = sha256(SESSION_SECRET)，随机 IV + 认证标签；
//     解密失败（含 SESSION_SECRET 变更、密文被篡改）一律按“无效密钥”处理，绝不抛出明文；
//   * 备用码：10 个 10 位随机码，数据库只存 sha256 哈希，一次消费后写回剩余哈希；
//   * 登录挑战：进程内 Map，5 分钟过期、一次性、每个挑战最多 5 次尝试（重启即全部失效）；
//   * 审计：只记录动作与元数据，绝不记录 secret、动态码、备用码、密码或会话令牌。
//
// 循环依赖：本模块顶层不 require('./auth-mysql.cjs')，只在处理请求时惰性读取其导出的
// requireUser / sameOrigin / sendJson / readJson / createSession，避免启动时循环死锁。
'use strict'

const crypto = require('crypto')
const db = require('./mysql-db.cjs')
const rate = require('./guard/ratelimit.cjs')
const { clientIp } = require('./guard/session.cjs')
const auditLog = require('./audit-log.cjs')

const ISSUER = '数科云栖校园'
const LABEL = 'xycg.online'
const TOTP_PERIOD_SEC = 30
const TOTP_DIGITS = 6
const TOTP_WINDOW = 1
const SECRET_BYTES = 20
const BACKUP_CODE_COUNT = 10
const BACKUP_CODE_LENGTH = 10
// 去掉易混淆的 I / O / 0 / 1，32 个字符 × 10 位 = 50 bit 熵。
const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CHALLENGE_TTL_MS = 5 * 60 * 1000
const MAX_CHALLENGE_ATTEMPTS = 5
const MAX_CHALLENGES = 10000
const SECRET_PREFIX = 'v1'
const ENCRYPTION_AAD = Buffer.from('xycg-admin-2fa-v1', 'utf8')
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const DEV_FALLBACK_SECRET = 'xycg-dev-only-admin-2fa-fallback'

let warnedMissingSecret = false

/* ------------------------------------------------------------------ */
/* Base32（RFC 4648，无填充输出；解码接受空格 / 连字符 / 大小写）           */
/* ------------------------------------------------------------------ */

function base32Encode(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || [])
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | (byte & 0xff)
    bits += 8
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

function base32Decode(text) {
  const clean = String(text == null ? '' : text)
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/=+$/g, '')
  if (!clean) throw new Error('空的 Base32 密钥')
  let bits = 0
  let value = 0
  const out = []
  for (const ch of clean) {
    const index = BASE32_ALPHABET.indexOf(ch)
    if (index < 0) throw new Error('无效的 Base32 字符')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/** 生成至少 20 字节（160 bit）的随机 TOTP 密钥，返回 Base32（不含填充）。 */
function generateSecret() {
  return base32Encode(crypto.randomBytes(SECRET_BYTES))
}

/* ------------------------------------------------------------------ */
/* TOTP / HOTP（RFC 4226 / RFC 6238）                                    */
/* ------------------------------------------------------------------ */

function safeEqualText(a, b) {
  const left = Buffer.from(String(a), 'utf8')
  const right = Buffer.from(String(b), 'utf8')
  if (left.length !== right.length) return false
  return crypto.timingSafeEqual(left, right)
}

function timeStep(timeMs, period) {
  return Math.floor(timeMs / 1000 / period)
}

/**
 * HOTP：HMAC-SHA1 + 动态截断。
 * @param {Buffer} key 共享密钥原始字节
 * @param {number} counter 计数器
 * @param {number} [digits]
 */
function hotp(key, counter, digits) {
  const length = Number(digits) > 0 ? Number(digits) : TOTP_DIGITS
  if (!Buffer.isBuffer(key) || !key.length) throw new Error('无效的 HOTP 密钥')
  const count = Math.max(0, Math.floor(Number(counter) || 0))
  const message = Buffer.alloc(8)
  message.writeUInt32BE(Math.floor(count / 0x100000000) >>> 0, 0)
  message.writeUInt32BE(count >>> 0, 4)
  const digest = crypto.createHmac('sha1', key).update(message).digest()
  const offset = digest[digest.length - 1] & 0x0f
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff)
  const modulo = 10 ** length
  return String(binary % modulo).padStart(length, '0')
}

/**
 * 计算某个时刻的 TOTP 动态码。
 * @param {string|Buffer} secret Base32 密钥或原始字节
 * @param {number} [timeMs]
 * @param {{period?:number,digits?:number}} [options]
 */
function totp(secret, timeMs, options) {
  const opts = options || {}
  const period = Number(opts.period) > 0 ? Number(opts.period) : TOTP_PERIOD_SEC
  const digits = Number(opts.digits) > 0 ? Number(opts.digits) : TOTP_DIGITS
  const key = Buffer.isBuffer(secret) ? secret : base32Decode(secret)
  if (!key.length) throw new Error('无效的 TOTP 密钥')
  const nowMs = timeMs == null ? Date.now() : Number(timeMs)
  return hotp(key, timeStep(Number.isFinite(nowMs) ? nowMs : Date.now(), period), digits)
}

/**
 * 校验 6 位 TOTP：允许 ±1 个时间窗，逐窗恒定时间比较；任何解码/解密异常按无效处理。
 * @param {string|Buffer} secret Base32 密钥或原始字节
 * @param {string} code 用户输入
 * @param {{nowMs?:number,period?:number,window?:number}} [options]
 */
function verifyTotp(secret, code, options) {
  try {
    const opts = options || {}
    const text = String(code == null ? '' : code).trim()
    if (!new RegExp('^\\d{' + TOTP_DIGITS + '}$').test(text)) return false
    const key = Buffer.isBuffer(secret) ? secret : base32Decode(secret)
    if (!key.length) return false
    const period = Number(opts.period) > 0 ? Number(opts.period) : TOTP_PERIOD_SEC
    const window = Number.isInteger(opts.window) && opts.window >= 0 ? opts.window : TOTP_WINDOW
    const nowMs = opts.nowMs != null && Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now()
    const counter = timeStep(nowMs, period)
    let matched = false
    for (let delta = -window; delta <= window; delta += 1) {
      const expected = hotp(key, counter + delta, TOTP_DIGITS)
      // 不提前 return：无论命中哪个时间窗都走完所有比较。
      if (safeEqualText(expected, text)) matched = true
    }
    return matched
  } catch (error) {
    return false
  }
}

/** 生成 otpauth://totp URI（issuer=数科云栖校园，label=xycg.online）。 */
function buildOtpauthUrl(secret, label, issuer) {
  const issuerText = String(issuer || ISSUER)
  const labelText = String(label || LABEL)
  const pathLabel = encodeURIComponent(issuerText) + ':' + encodeURIComponent(labelText)
  const params = new URLSearchParams()
  params.set('secret', String(secret || ''))
  params.set('issuer', issuerText)
  params.set('algorithm', 'SHA1')
  params.set('digits', String(TOTP_DIGITS))
  params.set('period', String(TOTP_PERIOD_SEC))
  return 'otpauth://totp/' + pathLabel + '?' + params.toString()
}

/* ------------------------------------------------------------------ */
/* 密钥静态加密（AES-256-GCM）                                            */
/* ------------------------------------------------------------------ */

function encryptionKey() {
  const configured = String(process.env.SESSION_SECRET || '')
  if (!configured) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SESSION_SECRET 未配置，无法加密两步验证密钥')
    }
    if (!warnedMissingSecret) {
      warnedMissingSecret = true
      console.warn('[2fa] SESSION_SECRET 未配置，使用仅限本地开发的兜底密钥；生产环境必须配置 SESSION_SECRET')
    }
    return crypto.createHash('sha256').update(DEV_FALLBACK_SECRET).digest()
  }
  return crypto.createHash('sha256').update(configured).digest()
}

/** 加密 Base32 密钥：v1:<iv base64url>:<tag base64url>:<ciphertext base64url> */
function encryptSecret(plain) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv)
  cipher.setAAD(ENCRYPTION_AAD)
  const encrypted = Buffer.concat([cipher.update(String(plain == null ? '' : plain), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [SECRET_PREFIX, iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join(':')
}

/** 解密失败（密钥变更 / 密文篡改 / 格式错误）一律返回 null，由调用方按无效处理。 */
function decryptSecret(stored) {
  try {
    const parts = String(stored == null ? '' : stored).split(':')
    if (parts.length !== 4 || parts[0] !== SECRET_PREFIX) return null
    const iv = Buffer.from(parts[1], 'base64url')
    const tag = Buffer.from(parts[2], 'base64url')
    const data = Buffer.from(parts[3], 'base64url')
    if (iv.length !== 12 || tag.length !== 16) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv)
    decipher.setAAD(ENCRYPTION_AAD)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
    return plain || null
  } catch (error) {
    return null
  }
}

/* ------------------------------------------------------------------ */
/* 备用码（明文只返回一次；数据库只存 sha256 哈希）                          */
/* ------------------------------------------------------------------ */

function generateBackupCodes(count) {
  const total = Number.isInteger(count) && count > 0 ? count : BACKUP_CODE_COUNT
  const codes = []
  const seen = new Set()
  while (codes.length < total) {
    let code = ''
    for (let i = 0; i < BACKUP_CODE_LENGTH; i += 1) {
      code += BACKUP_ALPHABET[crypto.randomInt(0, BACKUP_ALPHABET.length)]
    }
    if (seen.has(code)) continue
    seen.add(code)
    codes.push(code)
  }
  return codes
}

function normalizeBackupCode(code) {
  return String(code == null ? '' : code)
    .toUpperCase()
    .replace(/[\s-]/g, '')
}

function hashBackupCode(code) {
  return crypto.createHash('sha256').update(normalizeBackupCode(code)).digest('hex')
}

function hashBackupCodes(codes) {
  return (Array.isArray(codes) ? codes : []).map(hashBackupCode)
}

/** 兼容 mysql2 对 JSON 列的不同返回形态（字符串 / 已解析数组 / Buffer）；非法值按空数组处理。 */
function parseBackupCodes(value) {
  if (value == null) return []
  let parsed = value
  if (Buffer.isBuffer(parsed)) parsed = parsed.toString('utf8')
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch (error) {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []
  return parsed.filter((item) => typeof item === 'string' && /^[a-f0-9]{64}$/.test(item))
}

/**
 * 校验并消费一个备用码：返回 { ok, remaining }，remaining 为去掉该码之后的哈希数组。
 * 命中位置不短路、逐个哈希恒定时间比较；不修改传入数组。
 */
function consumeBackupCode(hashes, code) {
  const list = Array.isArray(hashes) ? hashes : []
  const normalized = normalizeBackupCode(code)
  if (!/^[A-Z0-9]{8,12}$/.test(normalized)) return { ok: false, remaining: list }
  const actual = Buffer.from(hashBackupCode(normalized), 'hex')
  let matchedIndex = -1
  for (let i = 0; i < list.length; i += 1) {
    let expected
    try {
      expected = Buffer.from(String(list[i]), 'hex')
    } catch (error) {
      continue
    }
    if (expected.length === actual.length && crypto.timingSafeEqual(actual, expected)) {
      if (matchedIndex === -1) matchedIndex = i
    }
  }
  if (matchedIndex < 0) return { ok: false, remaining: list }
  return { ok: true, remaining: list.filter((_, index) => index !== matchedIndex) }
}

/* ------------------------------------------------------------------ */
/* 审计 / 限流 / 数据库小工具                                             */
/* ------------------------------------------------------------------ */

function errorPayload(message, extra) {
  return Object.assign({ ok: false, error: message, message }, extra || {})
}

async function audit(req, entry) {
  try {
    await auditLog.recordAudit(req, entry)
  } catch (error) {
    console.warn('[2fa] audit', error && error.message)
  }
}

function authModule() {
  // 惰性 require：auth-mysql 在顶层 require 本模块，这里不能在顶层反向 require。
  return require('./auth-mysql.cjs')
}

/** 按 IP 令牌桶限流；命中返回 true（已写好 429 响应）。 */
function limited(req, res, key, perMinute, burst, message) {
  const limit = rate.take(key + clientIp(req), perMinute, burst)
  if (limit.ok) return false
  authModule().sendJson(res, 429, errorPayload(message || '操作过于频繁，请稍后再试'), {
    'retry-after': String(limit.retryAfter),
  })
  return true
}

async function loadRow(userId) {
  const rows = await db.query(
    `SELECT user_id, secret_enc, pending_secret_enc, enabled, backup_codes, created_at, updated_at
       FROM admin_2fa WHERE user_id = ? LIMIT 1`,
    [String(userId)],
  )
  return (rows && rows[0]) || null
}

function rowEnabled(row) {
  return Boolean(row && Number(row.enabled) === 1)
}

/**
 * 登录第一步用：管理员是否已启用两步验证。
 * 表不存在 / 查询异常时记录告警并返回 false，不让登录流程崩溃；启用状态只认 enabled=1。
 */
async function isEnabled(userId) {
  try {
    if (!db.enabled()) return false
    const rows = await db.query('SELECT enabled FROM admin_2fa WHERE user_id = ? LIMIT 1', [String(userId)])
    return rowEnabled(rows && rows[0])
  } catch (error) {
    try {
      console.warn('[2fa] 读取两步验证状态失败：' + String((error && error.message) || error).slice(0, 160))
    } catch (warnError) {
      /* ignore */
    }
    return false
  }
}

/** 状态接口用：{ enabled, pending }，任何情况下都不返回 secret / 密文 / 备用码哈希。 */
async function statusForUser(userId) {
  const row = await loadRow(userId)
  return { enabled: rowEnabled(row), pending: Boolean(row && row.pending_secret_enc) }
}

/* ------------------------------------------------------------------ */
/* 登录第二步挑战（内存 Map：5 分钟、一次性、每挑战最多 5 次尝试）              */
/* ------------------------------------------------------------------ */

const challenges = new Map()

const challengeSweeper = setInterval(
  () => {
    const now = Date.now()
    for (const [id, item] of challenges) {
      if (now >= item.expiresAt) challenges.delete(id)
    }
  },
  60 * 1000,
)
if (challengeSweeper.unref) challengeSweeper.unref()

/** 由密码登录成功后的管理员创建 5 分钟挑战；返回给客户端的只有随机 challengeId 与过期时间。 */
function createChallenge(user) {
  const now = Date.now()
  for (const [id, item] of challenges) {
    if (now >= item.expiresAt) challenges.delete(id)
  }
  if (challenges.size >= MAX_CHALLENGES) {
    // 极端情况下防止内存无限增长：先淘汰最早创建的挑战。
    const oldest = challenges.keys().next()
    if (!oldest.done) challenges.delete(oldest.value)
  }
  const challengeId = crypto.randomBytes(24).toString('hex')
  const expiresAtMs = now + CHALLENGE_TTL_MS
  challenges.set(challengeId, {
    userId: String(user.id),
    username: String((user && user.username) || ''),
    attempts: 0,
    expiresAt: expiresAtMs,
    createdAt: now,
  })
  return {
    challengeId,
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresAtMs,
    expiresIn: Math.floor(CHALLENGE_TTL_MS / 1000),
  }
}

/**
 * 校验动态码或备用码：
 *   - 6 位纯数字 → 当前 TOTP（±1 时间窗）；验证失败不会尝试把 6 位数字当备用码；
 *   - 8-12 位字母数字 → 备用码；consumeBackup=true 时命中后把剩余哈希写回数据库；
 *   - 其余格式直接失败。
 * 返回 { ok, method: 'totp'|'backup' }；数据库异常会向上抛出。
 */
async function checkSecondFactor(row, code, consumeBackup) {
  const text = String(code == null ? '' : code).trim()
  if (!text) return { ok: false, method: '' }
  if (/^\d{6}$/.test(text)) {
    const secret = decryptSecret(row && row.secret_enc)
    if (secret && verifyTotp(secret, text)) return { ok: true, method: 'totp' }
    return { ok: false, method: '' }
  }
  const normalized = normalizeBackupCode(text)
  if (!/^[A-Z0-9]{8,12}$/.test(normalized)) return { ok: false, method: '' }
  const hashes = parseBackupCodes(row && row.backup_codes)
  const consumed = consumeBackupCode(hashes, normalized)
  if (!consumed.ok) return { ok: false, method: '' }
  if (consumeBackup) {
    await db.execute('UPDATE admin_2fa SET backup_codes = ?, updated_at = ? WHERE user_id = ?', [
      JSON.stringify(consumed.remaining),
      db.dbNow(),
      String(row.user_id),
    ])
  }
  return { ok: true, method: 'backup' }
}

/* ------------------------------------------------------------------ */
/* HTTP 处理：/api/auth/2fa/*                                            */
/* ------------------------------------------------------------------ */

/** GET /api/auth/2fa/status（已登录 admin）→ { ok, enabled, pending } */
async function handleStatus(req, res) {
  const auth = authModule()
  const admin = await auth.requireUser(req, res, ['admin'])
  if (!admin) return
  try {
    const status = await statusForUser(admin.id)
    auth.sendJson(res, 200, { ok: true, enabled: status.enabled, pending: status.pending })
  } catch (error) {
    console.error('[2fa] status', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
  }
}

/** POST /api/auth/2fa/setup（已登录 admin）→ 生成/覆盖待验证密钥，不改 enabled 与已启用密钥 */
async function handleSetup(req, res) {
  const auth = authModule()
  const admin = await auth.requireUser(req, res, ['admin'])
  if (!admin) return
  if (limited(req, res, '2fa:setup:ip:', 10, 5)) return
  let row
  try {
    row = await loadRow(admin.id)
  } catch (error) {
    console.error('[2fa] setup read', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    return
  }
  if (rowEnabled(row)) {
    auth.sendJson(res, 409, errorPayload('两步验证已启用，如需重新绑定请先停用'))
    return
  }
  const secret = generateSecret()
  let encrypted
  try {
    encrypted = encryptSecret(secret)
  } catch (error) {
    console.error('[2fa] setup encrypt', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证密钥尚未配置，暂时无法生成'))
    return
  }
  const nowText = db.dbNow()
  try {
    // 已启用时（并发竞态）不覆盖 pending；未启用时只覆盖 pending，不动 secret_enc / enabled / backup_codes。
    await db.execute(
      `INSERT INTO admin_2fa (user_id, secret_enc, pending_secret_enc, enabled, backup_codes, created_at, updated_at)
       VALUES (?, NULL, ?, 0, NULL, ?, ?)
       ON DUPLICATE KEY UPDATE
         pending_secret_enc = IF(enabled = 1, pending_secret_enc, VALUES(pending_secret_enc)),
         updated_at = IF(enabled = 1, updated_at, VALUES(updated_at))`,
      [String(admin.id), encrypted, nowText, nowText],
    )
  } catch (error) {
    console.error('[2fa] setup write', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    return
  }
  await audit(req, {
    actorUserId: String(admin.id),
    actorUsername: String(admin.username || ''),
    action: 'auth.2fa.setup',
    targetType: 'user',
    targetId: String(admin.id),
    detail: '生成两步验证密钥（待验证，尚未启用）',
  })
  auth.sendJson(res, 200, {
    ok: true,
    secret,
    otpauthUrl: buildOtpauthUrl(secret),
    issuer: ISSUER,
    account: LABEL,
  })
}

/** POST /api/auth/2fa/enable（已登录 admin）→ 用 pending 密钥校验 6 位动态码；成功后一次性返回备用码 */
async function handleEnable(req, res) {
  const auth = authModule()
  const admin = await auth.requireUser(req, res, ['admin'])
  if (!admin) return
  if (limited(req, res, '2fa:enable:ip:', 10, 5)) return
  let body
  try {
    body = await auth.readJson(req)
  } catch (error) {
    auth.sendJson(res, error.status || 400, errorPayload(error.message))
    return
  }
  const code = String(body && body.code != null ? body.code : '').trim()
  if (!/^\d{6}$/.test(code)) {
    auth.sendJson(res, 400, errorPayload('请输入 6 位动态验证码'))
    return
  }
  let row
  try {
    row = await loadRow(admin.id)
  } catch (error) {
    console.error('[2fa] enable read', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    return
  }
  if (rowEnabled(row)) {
    auth.sendJson(res, 409, errorPayload('两步验证已启用，如需重新绑定请先停用'))
    return
  }
  if (!row || !row.pending_secret_enc) {
    auth.sendJson(res, 400, errorPayload('请先生成两步验证密钥'))
    return
  }
  const secret = decryptSecret(row.pending_secret_enc)
  if (!secret) {
    auth.sendJson(res, 400, errorPayload('待验证密钥已失效，请重新生成密钥'))
    return
  }
  if (!verifyTotp(secret, code)) {
    auth.sendJson(res, 400, errorPayload('验证码不正确或已过期，请检查验证器时间后重试'))
    return
  }
  const backupCodes = generateBackupCodes(BACKUP_CODE_COUNT)
  const hashes = hashBackupCodes(backupCodes)
  try {
    const result = await db.execute(
      `UPDATE admin_2fa
          SET secret_enc = pending_secret_enc, pending_secret_enc = NULL, enabled = 1,
              backup_codes = ?, updated_at = ?
        WHERE user_id = ? AND pending_secret_enc IS NOT NULL AND enabled = 0`,
      [JSON.stringify(hashes), db.dbNow(), String(admin.id)],
    )
    if (result && result.affectedRows !== undefined && Number(result.affectedRows) === 0) {
      auth.sendJson(res, 409, errorPayload('两步验证状态已变化，请刷新后重试'))
      return
    }
  } catch (error) {
    console.error('[2fa] enable write', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    return
  }
  await audit(req, {
    actorUserId: String(admin.id),
    actorUsername: String(admin.username || ''),
    action: 'auth.2fa.enable',
    targetType: 'user',
    targetId: String(admin.id),
    detail: '启用管理员两步验证',
  })
  auth.sendJson(res, 200, { ok: true, enabled: true, backupCodes })
}

/** POST /api/auth/2fa/disable（已登录 admin）→ 校验当前密码 + 动态码/未使用备用码；成功后清空密钥与备用码 */
async function handleDisable(req, res) {
  const auth = authModule()
  const admin = await auth.requireUser(req, res, ['admin'])
  if (!admin) return
  if (limited(req, res, '2fa:disable:ip:', 10, 5)) return
  let body
  try {
    body = await auth.readJson(req)
  } catch (error) {
    auth.sendJson(res, error.status || 400, errorPayload(error.message))
    return
  }
  const password = String(body && body.password != null ? body.password : '')
  const code = String(body && body.code != null ? body.code : '').trim()
  if (!password || !code) {
    auth.sendJson(res, 400, errorPayload('请输入当前密码和动态验证码（或备用码）'))
    return
  }
  let userRow
  try {
    const rows = await db.query('SELECT password_hash, username, status FROM users WHERE id = ? LIMIT 1', [
      String(admin.id),
    ])
    userRow = (rows && rows[0]) || null
  } catch (error) {
    console.error('[2fa] disable user', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    return
  }
  if (!userRow || !db.verifyPassword(password, userRow.password_hash)) {
    await audit(req, {
      actorUserId: String(admin.id),
      actorUsername: String(admin.username || ''),
      action: 'auth.2fa.disable_failed',
      targetType: 'user',
      targetId: String(admin.id),
      detail: '停用两步验证失败：当前密码不正确',
    })
    auth.sendJson(res, 400, errorPayload('当前密码不正确'))
    return
  }
  let row
  try {
    row = await loadRow(admin.id)
  } catch (error) {
    console.error('[2fa] disable read', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    return
  }
  if (!rowEnabled(row)) {
    auth.sendJson(res, 400, errorPayload('两步验证尚未启用'))
    return
  }
  let checked
  try {
    checked = await checkSecondFactor(row, code, true)
  } catch (error) {
    console.error('[2fa] disable verify', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    return
  }
  if (!checked.ok) {
    await audit(req, {
      actorUserId: String(admin.id),
      actorUsername: String(admin.username || ''),
      action: 'auth.2fa.disable_failed',
      targetType: 'user',
      targetId: String(admin.id),
      detail: '停用两步验证失败：动态码或备用码不正确',
    })
    auth.sendJson(res, 400, errorPayload('动态验证码或备用码不正确'))
    return
  }
  try {
    await db.execute(
      `UPDATE admin_2fa
          SET secret_enc = NULL, pending_secret_enc = NULL, enabled = 0, backup_codes = NULL, updated_at = ?
        WHERE user_id = ?`,
      [db.dbNow(), String(admin.id)],
    )
  } catch (error) {
    console.error('[2fa] disable write', error && error.message)
    auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    return
  }
  await audit(req, {
    actorUserId: String(admin.id),
    actorUsername: String(admin.username || ''),
    action: 'auth.2fa.disable',
    targetType: 'user',
    targetId: String(admin.id),
    detail: '停用管理员两步验证' + (checked.method === 'backup' ? '（使用备用码）' : ''),
  })
  auth.sendJson(res, 200, { ok: true, enabled: false })
}

/**
 * POST /api/auth/2fa/verify（公开，登录第二步）：
 * body { challengeId, code }。校验挑战（过期 / 一次性 / 最多 5 次尝试）→ 重新检查 users.status=1、
 * 角色仍为 admin 且两步验证仍启用 → 校验 TOTP 或消费备用码 → 建立与密码登录完全一致的会话。
 */
async function handleVerify(req, res) {
  const auth = authModule()
  if (!db.enabled()) {
    auth.sendJson(res, 503, errorPayload('后台数据库未配置（需要 DB_DRIVER=mysql 与 MYSQL_* 环境变量）'))
    return
  }
  if (!auth.sameOrigin(req)) {
    auth.sendJson(res, 403, errorPayload('请求来源不被允许'))
    return
  }
  if (limited(req, res, '2fa:verify:ip:', 30, 15, '验证尝试过于频繁，请稍后再试')) return
  let body
  try {
    body = await auth.readJson(req)
  } catch (error) {
    auth.sendJson(res, error.status || 400, errorPayload(error.message))
    return
  }
  const challengeId = String(body && body.challengeId != null ? body.challengeId : '').trim()
  const code = String(body && body.code != null ? body.code : '').trim()
  if (!challengeId || challengeId.length > 128) {
    auth.sendJson(res, 400, errorPayload('验证请求无效，请返回上一步重新登录'))
    return
  }
  if (!code) {
    auth.sendJson(res, 400, errorPayload('请输入 6 位动态验证码或备用码'))
    return
  }
  const challenge = challenges.get(challengeId)
  if (!challenge) {
    auth.sendJson(res, 400, errorPayload('验证请求已失效，请返回上一步重新登录'))
    return
  }
  if (Date.now() >= challenge.expiresAt) {
    challenges.delete(challengeId)
    auth.sendJson(res, 400, errorPayload('验证请求已过期，请返回上一步重新登录'))
    return
  }
  if (challenge.attempts >= MAX_CHALLENGE_ATTEMPTS) {
    challenges.delete(challengeId)
    auth.sendJson(res, 401, errorPayload('验证失败次数过多，请返回上一步重新登录'))
    return
  }
  try {
    const rows = await db.query('SELECT id, username, name, role, status FROM users WHERE id = ? LIMIT 1', [
      challenge.userId,
    ])
    const userRow = (rows && rows[0]) || null
    if (!userRow || Number(userRow.status) !== 1 || userRow.role !== 'admin') {
      challenges.delete(challengeId)
      await audit(req, {
        action: 'auth.login.failed',
        actorUserId: challenge.userId,
        actorUsername: challenge.username,
        targetType: 'user',
        targetId: challenge.userId,
        detail: '管理员两步验证失败：账号不可用或角色已变更',
      })
      auth.sendJson(res, 401, errorPayload('验证失败，请返回上一步重新登录'))
      return
    }
    const tfaRow = await loadRow(challenge.userId)
    if (!rowEnabled(tfaRow)) {
      challenges.delete(challengeId)
      await audit(req, {
        action: 'auth.login.failed',
        actorUserId: String(userRow.id),
        actorUsername: String(userRow.username),
        targetType: 'user',
        targetId: String(userRow.id),
        detail: '管理员两步验证失败：两步验证已停用，挑战作废',
      })
      auth.sendJson(res, 401, errorPayload('两步验证状态已变化，请返回上一步重新登录'))
      return
    }
    const checked = await checkSecondFactor(tfaRow, code, true)
    if (!checked.ok) {
      challenge.attempts += 1
      const exhausted = challenge.attempts >= MAX_CHALLENGE_ATTEMPTS
      if (exhausted) challenges.delete(challengeId)
      await audit(req, {
        action: 'auth.login.failed',
        actorUserId: String(userRow.id),
        actorUsername: String(userRow.username),
        targetType: 'user',
        targetId: String(userRow.id),
        detail: exhausted ? '管理员两步验证失败次数过多，挑战已失效' : '管理员两步验证失败：验证码错误',
      })
      auth.sendJson(
        res,
        401,
        errorPayload(exhausted ? '验证失败次数过多，请返回上一步重新登录' : '验证码错误或已过期，请重试'),
      )
      return
    }
    // 一次性挑战：验证码通过后立即作废（先同步删除，避免并发重放同一挑战）。
    challenges.delete(challengeId)
    const session = await auth.createSession(req, userRow)
    await audit(req, {
      actorUserId: String(userRow.id),
      actorUsername: String(userRow.username),
      action: 'auth.login.success',
      targetType: 'user',
      targetId: String(userRow.id),
      detail: '管理员登录成功（两步验证：' + (checked.method === 'backup' ? '备用码' : '动态验证码') + '）',
    })
    auth.sendJson(res, 200, { ok: true, user: session.user }, { 'set-cookie': session.cookie })
  } catch (error) {
    console.error('[2fa] verify', error && error.message)
    if (!res.headersSent) auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    else res.end()
  }
}

const TWO_FACTOR_ROUTES = {
  '/api/auth/2fa/status': { method: 'GET', handler: handleStatus },
  '/api/auth/2fa/setup': { method: 'POST', handler: handleSetup },
  '/api/auth/2fa/enable': { method: 'POST', handler: handleEnable },
  '/api/auth/2fa/disable': { method: 'POST', handler: handleDisable },
  '/api/auth/2fa/verify': { method: 'POST', handler: handleVerify },
}

/**
 * 处理 /api/auth/2fa/*；由 auth-mysql 的 handleAuth 早期分发。
 * 未知路径 404、方法不符 405、内部异常 503，全部返回 JSON，绝不崩溃进程。
 */
async function handleTwoFactor(req, res, pathname) {
  const auth = authModule()
  const clean = String(pathname || '').split('?')[0]
  const route = Object.prototype.hasOwnProperty.call(TWO_FACTOR_ROUTES, clean) ? TWO_FACTOR_ROUTES[clean] : null
  if (!route) {
    auth.sendJson(res, 404, errorPayload('两步验证接口不存在'))
    return true
  }
  if (req.method !== route.method) {
    auth.sendJson(res, 405, errorPayload('只支持 ' + route.method), { allow: route.method })
    return true
  }
  try {
    await route.handler(req, res)
  } catch (error) {
    console.error('[2fa]', error && error.message)
    if (!res.headersSent) auth.sendJson(res, 503, errorPayload('两步验证服务暂时不可用，请稍后再试'))
    else res.end()
  }
  return true
}

module.exports = {
  ISSUER,
  LABEL,
  TOTP_PERIOD_SEC,
  TOTP_DIGITS,
  TOTP_WINDOW,
  CHALLENGE_TTL_MS,
  MAX_CHALLENGE_ATTEMPTS,
  BACKUP_CODE_COUNT,
  // 纯函数（供单测 / 已知向量验证）
  base32Encode,
  base32Decode,
  generateSecret,
  hotp,
  totp,
  verifyTotp,
  buildOtpauthUrl,
  encryptSecret,
  decryptSecret,
  generateBackupCodes,
  normalizeBackupCode,
  hashBackupCode,
  hashBackupCodes,
  parseBackupCodes,
  consumeBackupCode,
  // 登录流程 / HTTP
  createChallenge,
  isEnabled,
  statusForUser,
  handleTwoFactor,
}
