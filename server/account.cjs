// server/account.cjs —— 账号自助：云端数据导出与普通用户自助注销
//
// 路由（由 server/api.cjs 把 /api/account 前缀挂到本模块）：
//   GET  /api/account/export  导出当前登录用户自己的云端账号数据（只读，可携带 JSON）
//   POST /api/account/delete  普通用户自助注销，body { password, confirm: 'DELETE' }
//
// 约定：
// - 均需登录（复用 auth-mysql.cjs 的 Cookie 会话与 requireUser；未登录 401）。
// - 导出只包含本人账号基本信息、云端同步数据、版本号与本人反馈数量；
//   绝不返回 password_hash、会话令牌、验证码或其它用户信息，也不改动任何数据。
// - 自助注销仅 role === 'user' 可用；管理员/编辑返回 403，不允许删除管理员。
// - 注销在同一次数据库事务里删除 sessions、user_contacts、oauth_identities、user_data、
//   feedback 与 users；任一步失败整体回滚并返回 503。audit_logs 仅保留安全审计元数据，不删除。
const db = require('./mysql-db.cjs')
const auth = require('./auth-mysql.cjs')
const rate = require('./guard/ratelimit.cjs')
const { clientIp } = require('./guard/session.cjs')
const auditLog = require('./audit-log.cjs')

const ROUTE = '/api/account'
const EXPORT_PATH = ROUTE + '/export'
const DELETE_PATH = ROUTE + '/delete'
const ALLOWED_ROLES = ['user', 'editor', 'admin']
const SELF_DELETE_DENIED = '管理员/编辑账号不支持自助注销，请联系管理员或通过后台管理处理'
const DELETE_FAILED = '账号注销失败，请稍后再试'
const INVALID_PASSWORD = '当前密码不正确'
const SERVICE_UNAVAILABLE = '账号服务暂时不可用，请稍后再试'
const SESSION_EXPIRED = '未登录或登录已过期'

// 子表删除语句集中为常量（表名不经外部输入拼接）；均按当前登录用户的 user_id 参数化删除。
const OWNED_TABLE_DELETES = {
  user_contacts: 'DELETE FROM user_contacts WHERE user_id = ?',
  oauth_identities: 'DELETE FROM oauth_identities WHERE user_id = ?',
  user_data: 'DELETE FROM user_data WHERE user_id = ?',
  feedback: 'DELETE FROM feedback WHERE user_id = ?',
}

function fail(message) {
  return { ok: false, error: message, message }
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

/* ---------------------------- GET /api/account/export ---------------------------- */

async function handleExport(res, user) {
  const userId = String(user.id)
  const contacts = await optionalRows('SELECT email FROM user_contacts WHERE user_id = ? LIMIT 1', [userId])
  const contact = contacts && contacts[0] ? contacts[0] : null
  const dataRows = await optionalRows('SELECT data, revision FROM user_data WHERE user_id = ? LIMIT 1', [
    userId,
  ])
  const dataRow = dataRows && dataRows[0] ? dataRows[0] : null
  const feedbackRows = await optionalRows('SELECT COUNT(*) AS n FROM feedback WHERE user_id = ?', [userId])
  const feedback = feedbackRows && feedbackRows[0] ? feedbackRows[0] : null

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

  let body
  try {
    body = await auth.readJson(req)
  } catch (error) {
    auth.sendJson(res, (error && error.status) || 400, fail((error && error.message) || '请求格式不正确'))
    return
  }
  if (!isPlainObject(body)) {
    auth.sendJson(res, 400, fail('请求格式不正确'))
    return
  }
  const password = typeof body.password === 'string' ? body.password : ''
  const confirm = typeof body.confirm === 'string' ? body.confirm : ''
  if (!password) {
    auth.sendJson(res, 400, fail('请输入当前密码'))
    return
  }
  if (confirm !== 'DELETE') {
    auth.sendJson(res, 400, fail('请输入 DELETE 以确认注销账号'))
    return
  }
  if (password.length > 1024) {
    // 正常注册密码最长为 72 位；超长输入直接按密码错误处理，避免无意义的哈希计算。
    auth.sendJson(res, 400, fail(INVALID_PASSWORD))
    return
  }

  // 限流：IP 维度限制批量尝试；IP + 用户 维度限制针对同一账号的密码猜测（scrypt 校验前消耗令牌）。
  const ip = clientIp(req)
  const ipLimit = rate.take('account:delete:ip:' + ip, 20, 10)
  if (!ipLimit.ok) {
    sendRateLimited(res, ipLimit)
    return
  }
  const userId = String(user.id)
  const userLimit = rate.take('account:delete:user:' + ip + '|' + userId, 10, 5)
  if (!userLimit.ok) {
    sendRateLimited(res, userLimit)
    return
  }

  let row
  try {
    const rows = await db.query(
      'SELECT id, username, role, status, password_hash FROM users WHERE id = ? LIMIT 1',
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
  if (!db.verifyPassword(password, row.password_hash)) {
    await recordAudit(req, {
      actorUserId: userId,
      actorUsername: String(row.username || user.username || ''),
      action: 'account.delete.failed',
      targetType: 'user',
      targetId: userId,
      detail: '自助注销失败：当前密码校验未通过',
    })
    auth.sendJson(res, 400, fail(INVALID_PASSWORD))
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

    // 先删子表、最后删 users；任一语句失败都整体回滚，不留下半注销状态。
    await connection.execute('DELETE FROM sessions WHERE user_id = ?', [userId])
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
      actorUserId: userId,
      actorUsername: username,
      action: 'account.delete.self',
      targetType: 'user',
      targetId: userId,
      detail: '普通用户通过“我的”页面自助注销账号',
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
    if (path === EXPORT_PATH) {
      if (method !== 'GET') {
        auth.sendJson(res, 405, fail('只支持 GET'), { allow: 'GET' })
        return true
      }
      const user = await auth.requireUser(req, res, ALLOWED_ROLES)
      if (!user) return true
      await handleExport(res, user)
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
