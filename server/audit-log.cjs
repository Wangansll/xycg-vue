// server/audit-log.cjs —— 账号 / 管理员操作审计日志（MySQL）
// 只记录操作元数据（谁、何时、做了什么、来源 IP / UA），不保存密码、验证码、Cookie、令牌或完整用户数据。
// 写入失败只告警，绝不向调用方抛错，也不影响主流程的响应。
const db = require('./mysql-db.cjs')
const { clientIp } = require('./guard/session.cjs')

const DEFAULT_LIMIT = 30
const MAX_LIMIT = 100
const MAX_OFFSET = 1000000000

const TEXT_LIMITS = {
  actorUserId: 64,
  actorUsername: 64,
  action: 64,
  targetType: 32,
  targetId: 64,
  detail: 500,
  ip: 64,
  userAgent: 255,
}

/** 清理单行文本并按字符（码点）截断，避免控制字符与超长值写入审计表。 */
function cleanText(value, max) {
  if (value === null || value === undefined) return null
  let text = Array.from(String(value))
    .map((ch) => {
      const code = ch.codePointAt(0) || 0
      return code <= 31 || code === 127 ? ' ' : ch
    })
    .join('')
    .trim()
  if (!text) return null
  if (max > 0) {
    const chars = Array.from(text)
    if (chars.length > max) text = chars.slice(0, max).join('')
  }
  return text
}

function requestIp(req) {
  try {
    return cleanText(clientIp(req || {}), TEXT_LIMITS.ip)
  } catch (error) {
    return null
  }
}

function requestUserAgent(req) {
  try {
    const headers = (req && req.headers) || {}
    return cleanText(headers['user-agent'], TEXT_LIMITS.userAgent)
  } catch (error) {
    return null
  }
}

/**
 * 写入一条审计日志。
 * entry: { actorUserId, actorUsername, action, targetType, targetId, detail }
 * 自动从 req 读取 IP / User-Agent；永不抛错（失败只 console.warn 简短原因）。
 */
async function recordAudit(req, entry) {
  try {
    if (!entry || typeof entry !== 'object') return
    if (!db.enabled()) return
    const action = cleanText(entry.action, TEXT_LIMITS.action)
    if (!action) return
    await db.execute(
      `INSERT INTO audit_logs
        (actor_user_id, actor_username, action, target_type, target_id, detail, ip, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cleanText(entry.actorUserId, TEXT_LIMITS.actorUserId),
        cleanText(entry.actorUsername, TEXT_LIMITS.actorUsername),
        action,
        cleanText(entry.targetType, TEXT_LIMITS.targetType),
        cleanText(entry.targetId, TEXT_LIMITS.targetId),
        cleanText(entry.detail, TEXT_LIMITS.detail),
        requestIp(req),
        requestUserAgent(req),
        db.dbNow(),
      ],
    )
  } catch (error) {
    try {
      const message = String((error && error.message) || error || 'unknown').slice(0, 160)
      console.warn('[audit] 审计日志写入失败：' + message)
    } catch (warnError) {
      /* 告警失败也必须被吞掉 */
    }
  }
}

function toFiniteNumber(value) {
  if (value === null || value === undefined) return NaN
  if (typeof value === 'string' && !value.trim()) return NaN
  const number = Number(value)
  return Number.isFinite(number) ? number : NaN
}

/** limit：1..100，默认 30；非法值回退默认值。 */
function normalizeLimit(value) {
  const number = toFiniteNumber(value)
  if (!Number.isFinite(number)) return DEFAULT_LIMIT
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(number)))
}

/** offset：>= 0 的整数，默认 0；非法或负数回退 0。 */
function normalizeOffset(value) {
  const number = toFiniteNumber(value)
  if (!Number.isFinite(number) || number < 0) return 0
  return Math.min(MAX_OFFSET, Math.trunc(number))
}

/** LIKE 模糊匹配，转义 % _ \，避免用户输入被当作通配符。 */
function likePattern(value) {
  return '%' + String(value).replace(/[\\%_]/g, '\\$&') + '%'
}

function buildFilter(options) {
  const opts = options || {}
  const action = cleanText(opts.action, 100)
  const actor = cleanText(opts.actor, 100)
  const clauses = []
  const params = []
  if (action) {
    clauses.push('action LIKE ?')
    params.push(likePattern(action))
  }
  if (actor) {
    clauses.push('(actor_username LIKE ? OR actor_user_id LIKE ?)')
    params.push(likePattern(actor), likePattern(actor))
  }
  return { where: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params }
}

function auditRow(row) {
  const text = (value) => (value === null || value === undefined ? '' : String(value))
  return {
    id: Number(row.id),
    actorUserId: text(row.actor_user_id),
    actorUsername: text(row.actor_username),
    action: text(row.action),
    targetType: text(row.target_type),
    targetId: text(row.target_id),
    detail: text(row.detail),
    ip: text(row.ip),
    userAgent: text(row.user_agent),
    createdAt: row.created_at ? db.dateTimeText(row.created_at) : '',
  }
}

/** 分页查询审计日志：按 created_at DESC, id DESC；action / actor 均为子串匹配（特殊字符已转义）。 */
async function listAuditLogs(options) {
  const opts = options || {}
  const limit = normalizeLimit(opts.limit)
  const offset = normalizeOffset(opts.offset)
  const { where, params } = buildFilter(opts)
  const rows = await db.query(
    `SELECT id, actor_user_id, actor_username, action, target_type, target_id, detail, ip, user_agent, created_at
       FROM audit_logs ${where}
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  )
  return (rows || []).map(auditRow)
}

/** 与 listAuditLogs 相同过滤条件下的总条数。 */
async function countAuditLogs(options) {
  const { where, params } = buildFilter(options)
  const rows = await db.query(`SELECT COUNT(*) AS total FROM audit_logs ${where}`, params)
  return Math.max(0, Number(rows && rows[0] && rows[0].total) || 0)
}

module.exports = {
  recordAudit,
  listAuditLogs,
  countAuditLogs,
  count: countAuditLogs,
  normalizeLimit,
  normalizeOffset,
  DEFAULT_LIMIT,
  MAX_LIMIT,
}
