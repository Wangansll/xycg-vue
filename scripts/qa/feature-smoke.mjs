#!/usr/bin/env node
// scripts/qa/feature-smoke.mjs —— xycg-vue 第二轮功能冒烟测试（审计日志 / 反馈 / 评论审核；零依赖，Node 22+ 原生 fetch）
//
// 设计目标：
//   * 公开检查只发未登录 GET（期望 401）和页面/结构检查，不写任何数据；
//   * 只有同时提供管理员用户名与密码时才执行写路径，并在 finally 中清理本次创建的反馈与评论；
//   * 管理员启用 TOTP 两步验证（POST /api/auth/login 返回 need2fa）时安全跳过所有需要管理员会话的检查，
//     不尝试绕过、不调用 2FA 验证接口、不发送任何写请求；
//   * 不打印管理员密码、Cookie / 会话令牌或完整响应体，只输出状态码与必要的短摘要。
//
// 用法：
//   node scripts/qa/feature-smoke.mjs                                   # 只跑公开检查（不登录）
//   BASE_URL=http://127.0.0.1:4173 node scripts/qa/feature-smoke.mjs
//   QA_ADMIN_USERNAME=... QA_ADMIN_PASSWORD=... node scripts/qa/feature-smoke.mjs
//   node scripts/qa/feature-smoke.mjs --credentials-file server/.env.local   # 显式指定时才读 .env 文件
//   node scripts/qa/feature-smoke.mjs -- --env-file server/.env.local        # 等价写法（注意 Node 会截获脚本后的 --env-file）
//
// 退出码：0 = 没有 FAIL（允许 SKIP）；1 = 有 FAIL；2 = 参数/配置错误。
// 覆盖范围、管理员凭据注意事项、2FA 行为与清理说明见 docs/ops/QA.md。

import crypto from 'node:crypto'
import fs from 'node:fs'
import process from 'node:process'

const DEFAULT_BASE_URL = 'https://xycg.online'
const DEFAULT_TIMEOUT_MS = 8000
const USER_AGENT = 'xycg-feature-smoke/1.0'

const FEEDBACK_KIND = 'content'
const FEEDBACK_PAGE_URL = '/qa/feature-smoke'
const FEEDBACK_ADMIN_NOTE = 'QA feature-smoke 已处理'
const COMMENT_AUTHOR = 'QA feature-smoke'

// 审计日志 createdAt（后端 db.dateTimeText 返回 UTC 的 'YYYY-MM-DD HH:mm:ss'）与本次登录时间的匹配窗口。
// 取 ±12 小时是为了兼容服务器时区偏差；真正“本次登录”的记录还会在详情里按 ±10 分钟再核对一次。
const AUDIT_FRESH_WINDOW_MS = 10 * 60 * 1000
const AUDIT_MATCH_WINDOW_MS = 12 * 60 * 60 * 1000

const USAGE = [
  'xycg-vue 第二轮功能冒烟测试（审计日志 / 反馈 / 评论审核，Node 22+，零依赖）',
  '',
  '用法：node scripts/qa/feature-smoke.mjs [选项]',
  '',
  '选项（优先级：命令行 > 环境变量 > 凭据文件 > 默认值）：',
  '  --base-url <url>           站点根地址，环境变量 BASE_URL，默认 https://xycg.online',
  '  --timeout-ms <ms>          单次请求超时（100-300000），环境变量 TIMEOUT_MS，默认 8000',
  '  --admin-username <user>    管理员用户名（等价于 QA_ADMIN_USERNAME；推荐用环境变量，避免进入命令历史）',
  '  --admin-password <pass>    管理员密码（等价于 QA_ADMIN_PASSWORD；推荐用环境变量，避免进入命令历史）',
  '  --credentials-file <path>  显式从指定 .env 文件读取管理员凭据（先 QA_ADMIN_USERNAME/QA_ADMIN_PASSWORD，',
  '                             再 ADMIN_USERNAME/ADMIN_PASSWORD）；默认不读任何 .env 文件。',
  '                             注意：server/.env.local 里的可能是本地/开发管理员，不一定是生产管理员',
  '  --env-file <path>          --credentials-file 的等价别名。较新的 Node（本机 v25.8.2 实测）会把脚本路径后的',
  '                             --env-file 当成 Node 自身的选项（报 not found 并以 exit 9 退出），所以用别名时',
  '                             必须在它前面加 `--`：node scripts/qa/feature-smoke.mjs -- --env-file server/.env.local',
  '  -h, --help                 显示本帮助',
  '',
  '行为说明：',
  '  * 未同时提供 QA_ADMIN_USERNAME 与 QA_ADMIN_PASSWORD 时只跑公开检查，输出',
  '    “未提供 QA_ADMIN_*，跳过写路径测试”，退出码 0（允许 SKIP）。',
  '  * 只设置用户名或密码之一视为配置错误（退出码 2）。',
  '  * 管理员启用 TOTP 时 POST /api/auth/login 返回 {ok:true,need2fa:true,...}（无会话 Cookie），',
  '    脚本安全跳过所有需要管理员会话的检查，不尝试验证或绕过 2FA。',
  '  * 只测试本轮约定的写接口：登录、反馈（提交/处理/删除）、评论（发布/审核/删除）、退出登录；',
  '    不改新闻本身、不改用户、不改其它数据。',
  '  * 不打印管理员密码、Cookie / 会话令牌或完整响应体。',
  '',
  '退出码：0 = 没有 FAIL（允许 SKIP）；1 = 有 FAIL；2 = 参数/配置错误。',
  '详细说明见 docs/ops/QA.md。',
].join('\n')

function parsePositiveInt(value, name) {
  const text = String(value ?? '').trim()
  if (!/^\d+$/.test(text)) throw new Error(`${name} 必须是正整数，当前值: ${JSON.stringify(value)}`)
  return Number(text)
}

function validateBaseUrl(value) {
  let url
  try {
    url = new URL(String(value ?? '').trim())
  } catch {
    throw new Error(`BASE_URL 不是合法 URL: ${JSON.stringify(value)}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`BASE_URL 只支持 http/https: ${url.protocol}`)
  }
  return url.href.replace(/\/+$/, '')
}

/** 解析 .env 文本：KEY=VALUE，忽略空行与 # 注释，支持 export 前缀与成对引号；不做变量展开。 */
function parseEnvText(text) {
  const out = {}
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  for (const rawLine of source.split(/\r?\n/)) {
    let line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('export ')) line = line.slice(7).trim()
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
      const quote = value[0]
      value = value.slice(1, -1)
      if (quote === '"') {
        value = value
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\r')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\')
      }
    }
    if (key) out[key] = value
  }
  return out
}

/**
 * 解析选项。凭据解析优先级：命令行 > 环境变量 QA_ADMIN_* > --env-file 中的 QA_ADMIN_* > --env-file 中的 ADMIN_*。
 * 默认只从环境变量读取管理员凭据，不会自动读取 server/.env.local。
 */
export function parseFeatureSmokeOptions(argv = [], env = process.env) {
  const raw = {
    baseUrl: env.BASE_URL || DEFAULT_BASE_URL,
    timeoutMs: env.TIMEOUT_MS || String(DEFAULT_TIMEOUT_MS),
  }
  let cliUsername
  let cliPassword
  let envFilePath = ''
  let help = false
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    // 标准选项分隔符：`node feature-smoke.mjs -- --env-file <path>` 时 argv 里会保留一个 '--'，直接忽略。
    if (token === '--') continue
    let name = token
    let inlineValue
    const eq = token.indexOf('=')
    if (eq > 0) {
      name = token.slice(0, eq)
      inlineValue = token.slice(eq + 1)
    }
    const readValue = () => {
      if (inlineValue !== undefined) return inlineValue
      i += 1
      if (i >= argv.length) throw new Error(`参数 ${name} 缺少取值`)
      return argv[i]
    }
    switch (name) {
      case '--base-url':
        raw.baseUrl = readValue()
        break
      case '--timeout-ms':
        raw.timeoutMs = readValue()
        break
      case '--admin-username':
        cliUsername = readValue()
        break
      case '--admin-password':
        cliPassword = readValue()
        break
      case '--credentials-file':
      case '--env-file':
        envFilePath = readValue()
        break
      case '-h':
      case '--help':
        help = true
        break
      default:
        throw new Error(`未知参数: ${token}`)
    }
  }
  const timeoutMs = parsePositiveInt(raw.timeoutMs, 'TIMEOUT_MS')
  if (timeoutMs < 100 || timeoutMs > 300000) throw new Error(`TIMEOUT_MS 需在 100-300000 之间，当前值: ${timeoutMs}`)

  let fileVars = {}
  if (envFilePath) {
    let text
    try {
      text = fs.readFileSync(envFilePath, 'utf8')
    } catch (error) {
      throw new Error(`无法读取凭据文件 ${envFilePath}: ${error && error.message ? error.message : String(error)}`, {
        cause: error,
      })
    }
    fileVars = parseEnvText(text)
  }

  const pick = (cliValue, envValue, fileKeys) => {
    if (cliValue !== undefined) return { value: cliValue, source: '命令行' }
    if (envValue) return { value: envValue, source: '环境变量' }
    for (const key of fileKeys) {
      if (fileVars[key]) return { value: fileVars[key], source: `--env-file(${key})` }
    }
    return { value: '', source: '' }
  }
  const usernamePick = pick(cliUsername, env.QA_ADMIN_USERNAME || '', ['QA_ADMIN_USERNAME', 'ADMIN_USERNAME'])
  const passwordPick = pick(cliPassword, env.QA_ADMIN_PASSWORD || '', ['QA_ADMIN_PASSWORD', 'ADMIN_PASSWORD'])
  const adminUsername = String(usernamePick.value ?? '').trim()
  const adminPassword = String(passwordPick.value ?? '')
  const hasUsername = adminUsername.length > 0
  const hasPassword = adminPassword.length > 0
  if (hasUsername !== hasPassword) {
    throw new Error(
      hasUsername
        ? '管理员凭据不完整：缺少密码（请设置 QA_ADMIN_PASSWORD 或传 --admin-password）'
        : '管理员凭据不完整：缺少用户名（请设置 QA_ADMIN_USERNAME 或传 --admin-username）',
    )
  }
  return {
    baseUrl: validateBaseUrl(raw.baseUrl),
    timeoutMs,
    adminUsername,
    adminPassword,
    credentialsSource: hasUsername ? usernamePick.source || passwordPick.source : '',
    envFile: envFilePath,
    help,
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function truncate(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? value.slice(0, max) + '…' : value
}

function describeError(error) {
  if (!error) return '未知错误'
  if (error.name === 'TimeoutError') return '请求超时'
  const cause = error.cause
  if (cause && (cause.code || cause.message)) return [cause.code, cause.message].filter(Boolean).join(' ')
  return error.message || String(error)
}

/** 递归查找 sms / wechat / weixin / phone / mobile 等已下线字段名。 */
function findForbiddenProviderKeys(value, path = '$', found = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findForbiddenProviderKeys(item, `${path}[${index}]`, found))
    return found
  }
  if (!isPlainObject(value)) return found
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}.${key}`
    if (/(sms|wechat|weixin|phone|mobile)/i.test(key)) found.push(childPath)
    findForbiddenProviderKeys(child, childPath, found)
  }
  return found
}

/** 与 auth-smoke 相同的 providers 结构校验：email/qq/alipay 等字段类型正确、oauth 只含 qq/alipay、无手机/微信字段。 */
function validateProvidersShape(body) {
  if (!isPlainObject(body)) return '响应不是 JSON 对象'
  if (body.ok !== true) return `ok 应为 true，实际为 ${JSON.stringify(body.ok)}`
  if (typeof body.email !== 'boolean') return `email 应为布尔值，实际为 ${typeof body.email}`
  if (typeof body.inviteRequired !== 'boolean') return `inviteRequired 应为布尔值，实际为 ${typeof body.inviteRequired}`
  if (typeof body.requireVerifiedContact !== 'boolean') {
    return `requireVerifiedContact 应为布尔值，实际为 ${typeof body.requireVerifiedContact}`
  }
  if (!isPlainObject(body.oauth)) return 'oauth 应为对象'
  const oauthKeys = Object.keys(body.oauth).sort()
  if (oauthKeys.length !== 2 || oauthKeys[0] !== 'alipay' || oauthKeys[1] !== 'qq') {
    return `oauth 只能包含 qq/alipay，实际为 [${oauthKeys.join(', ')}]`
  }
  for (const provider of ['qq', 'alipay']) {
    if (typeof body.oauth[provider] !== 'boolean') {
      return `oauth.${provider} 应为布尔值，实际为 ${typeof body.oauth[provider]}`
    }
  }
  const forbidden = findForbiddenProviderKeys(body)
  if (forbidden.length > 0) return `响应仍包含已下线的手机/微信字段: ${forbidden.join(', ')}`
  return ''
}

/** 解析审计日志 createdAt：后端返回 UTC 的 'YYYY-MM-DD HH:mm:ss'（无时区后缀），按 UTC 解析。 */
function parseAuditTime(value) {
  if (typeof value !== 'string' || !value.trim()) return NaN
  const text = value.trim()
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(text)) {
    return Date.parse(text.replace(' ', 'T') + 'Z')
  }
  return Date.parse(text)
}

function isFreshAuditTime(value, loginStartedAt, nowMs) {
  const at = parseAuditTime(value)
  if (!Number.isFinite(at)) return false
  return at >= loginStartedAt - AUDIT_FRESH_WINDOW_MS && at <= nowMs + AUDIT_FRESH_WINDOW_MS
}

/** 是否属于“本次登录”的 auth.login.success 审计记录：按动作 + actor（用户名或用户 id）+ 时间窗匹配。 */
function isLoginAuditMatch(item, loginUser, loginStartedAt, nowMs) {
  if (!isPlainObject(item) || item.action !== 'auth.login.success') return false
  const actorUsername = typeof item.actorUsername === 'string' ? item.actorUsername : ''
  const targetId = item.targetId === undefined || item.targetId === null ? '' : String(item.targetId)
  const actorUserId = item.actorUserId === undefined || item.actorUserId === null ? '' : String(item.actorUserId)
  if (loginUser && (loginUser.username || loginUser.id)) {
    const sameActor =
      (Boolean(loginUser.username) && actorUsername === loginUser.username) ||
      (Boolean(loginUser.id) && (targetId === loginUser.id || actorUserId === loginUser.id))
    if (!sameActor) return false
  }
  const at = parseAuditTime(item.createdAt)
  if (Number.isFinite(at) && (at < loginStartedAt - AUDIT_MATCH_WINDOW_MS || at > nowMs + AUDIT_MATCH_WINDOW_MS)) {
    return false
  }
  return true
}

/**
 * 递归收集评论节点。兼容以下响应形态：
 *   - 数组（含树：节点里的 replies 数组）
 *   - { items: [...] } / { comments: [...] } / { data: [...] } / { list: [...] } / { rows: [...] }
 *   - 新闻详情对象（自身的 id + content 是正文，不是评论；会继续深入它的 comments 数组）
 * 评论节点判定：同时具有 id 与字符串 content 的对象。
 */
function collectCommentNodes(body) {
  const out = []
  const seen = new Set()
  const nestedKeys = ['items', 'comments', 'data', 'list', 'rows', 'replies', 'children']
  const visit = (value, depth) => {
    if (value === null || value === undefined || depth > 12) return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    if (!isPlainObject(value) || seen.has(value)) return
    seen.add(value)
    if ((typeof value.id === 'string' || typeof value.id === 'number') && typeof value.content === 'string') {
      out.push(value)
    }
    for (const key of nestedKeys) {
      if (value[key] !== undefined && value[key] !== null) visit(value[key], depth + 1)
    }
  }
  visit(body, 0)
  return out
}

/** 在任意评论响应里按 id（优先）或内容（精确匹配）查找评论节点。 */
function findCommentNode(body, { id = null, content = '' } = {}) {
  const nodes = collectCommentNodes(body)
  if (id !== null && id !== undefined && String(id) !== '') {
    const byId = nodes.find((node) => String(node.id) === String(id))
    if (byId) return byId
  }
  const wanted = String(content ?? '').trim()
  if (wanted) {
    const byContent = nodes.find((node) => String(node.content ?? '').trim() === wanted)
    if (byContent) return byContent
  }
  return null
}

/** 从 POST /api/news/:id/comments 的响应里尽力取出新评论 id（不同实现可能返回新闻详情、评论对象或 {ok,id}）。 */
function extractCommentIdFromPost(body, content, newsId) {
  if (isPlainObject(body) && isPlainObject(body.comment) && body.comment.id !== undefined) {
    return String(body.comment.id)
  }
  const node = findCommentNode(body, { content })
  if (node) return String(node.id)
  if (
    isPlainObject(body) &&
    body.ok === true &&
    body.id !== undefined &&
    body.id !== null &&
    String(body.id) !== String(newsId) &&
    body.comments === undefined
  ) {
    return String(body.id)
  }
  return null
}

async function main() {
  let options
  try {
    options = parseFeatureSmokeOptions(process.argv.slice(2))
  } catch (error) {
    console.error(`[feature-smoke] 参数错误: ${error.message}`)
    console.error(USAGE)
    return 2
  }
  if (options.help) {
    console.log(USAGE)
    return 0
  }

  const { baseUrl, timeoutMs, adminUsername, adminPassword, credentialsSource } = options
  const hasCredentials = Boolean(adminUsername && adminPassword)
  const startedAt = new Date()
  const startedMs = Date.now()
  const results = []
  const secrets = []
  const jar = new Map()

  const runTag = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`
  const feedbackContent = `QA feature-smoke ${runTag}（自动测试，可删除）`
  const commentContent = `QA feature-smoke ${runTag}`

  let adminLoggedIn = false
  let loginUser = null
  let loginStartedAt = 0
  let feedbackId = null
  let feedbackDeleted = false
  let commentId = null
  let commentDeleted = false
  let newsId = null
  let newsTitle = ''
  let commentPosted = false
  const skipNotes = []

  function addSecret(value) {
    const text = String(value ?? '')
    if (text.length >= 4 && !secrets.includes(text)) secrets.push(text)
  }

  function redact(value) {
    let text = String(value ?? '')
    for (const secret of secrets) text = text.split(secret).join('***')
    return text
  }

  if (adminPassword) addSecret(adminPassword)

  function addResult(name, status, detail) {
    results.push({ name, status, detail: redact(detail) })
  }

  async function runCheck(name, fn) {
    const checkStarted = Date.now()
    try {
      const outcome = (await fn()) || {}
      const status = outcome.status === 'SKIP' ? 'SKIP' : 'PASS'
      addResult(name, status, `${outcome.detail || ''} (${Date.now() - checkStarted}ms)`)
    } catch (error) {
      const detail = error && error.message ? error.message : describeError(error)
      addResult(name, 'FAIL', `${detail} (${Date.now() - checkStarted}ms)`)
    }
  }

  function cookieHeader() {
    return Array.from(jar.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join('; ')
  }

  function storeCookies(response) {
    let list = []
    if (typeof response.headers.getSetCookie === 'function') {
      list = response.headers.getSetCookie()
    } else {
      const single = response.headers.get('set-cookie')
      if (single) list = [single]
    }
    for (const raw of list) {
      const text = String(raw || '')
      const first = text.split(';')[0]
      const eq = first.indexOf('=')
      if (eq <= 0) continue
      const name = first.slice(0, eq).trim()
      const value = first.slice(eq + 1).trim()
      if (!name) continue
      if (!value || /;\s*max-age\s*=\s*0\b/i.test(text)) {
        jar.delete(name)
      } else {
        jar.set(name, value)
        addSecret(value)
      }
    }
  }

  async function request(pathname, { method = 'GET', body, auth = false } = {}) {
    const url = baseUrl + pathname
    const headers = {
      accept: 'application/json, text/html;q=0.9, */*;q=0.1',
      'cache-control': 'no-store',
      'user-agent': USER_AGENT,
    }
    if (auth) {
      const cookie = cookieHeader()
      if (cookie) headers.cookie = cookie
    }
    const init = {
      method,
      redirect: 'manual',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    }
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    let response
    try {
      response = await fetch(url, init)
    } catch (error) {
      throw new Error(`请求失败 ${method} ${pathname}: ${describeError(error)}`, { cause: error })
    }
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // 非 JSON 响应（例如网关错误页）：保留 json = null，由各检查按状态码给出提示
    }
    storeCookies(response)
    return { status: response.status, headers: response.headers, text, json }
  }

  function bodyMessage(response) {
    if (response.json && typeof response.json === 'object') {
      const message = response.json.error || response.json.message
      if (message) return truncate(message, 120)
    }
    return truncate(response.text, 120) || '(空响应)'
  }

  // ---------------------------------------------------------------------------
  // 公开检查（不登录、不带 Cookie；全部只读）
  // ---------------------------------------------------------------------------

  await runCheck('未登录 GET /api/auth/admin/audit-logs → 401', async () => {
    const response = await request('/api/auth/admin/audit-logs?limit=100&offset=0')
    if (response.status !== 401) throw new Error(`HTTP ${response.status}，期望 401；响应: ${bodyMessage(response)}`)
    return { detail: 'HTTP 401' }
  })

  await runCheck('未登录 GET /api/feedback/admin → 401', async () => {
    const response = await request('/api/feedback/admin?status=open&limit=100&offset=0')
    if (response.status !== 401) throw new Error(`HTTP ${response.status}，期望 401；响应: ${bodyMessage(response)}`)
    return { detail: 'HTTP 401' }
  })

  await runCheck('未登录 GET /api/news/admin/comments → 401', async () => {
    const response = await request('/api/news/admin/comments?status=all&limit=100&offset=0')
    if (response.status !== 401) throw new Error(`HTTP ${response.status}，期望 401；响应: ${bodyMessage(response)}`)
    return { detail: 'HTTP 401' }
  })

  await runCheck('GET /feedback → 200 HTML（SPA）', async () => {
    const response = await request('/feedback')
    if (response.status !== 200) throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
    const contentType = response.headers.get('content-type') || ''
    if (!/text\/html/i.test(contentType)) throw new Error(`content-type 不是 HTML: ${contentType || '(空)'}`)
    if (!/id=["']app["']/.test(response.text)) throw new Error('HTML 缺少 #app 挂载点')
    return { detail: `HTTP 200 ${truncate(contentType, 40)}` }
  })

  await runCheck('GET /api/auth/providers 结构合法（仅 email/qq/alipay）', async () => {
    const response = await request('/api/auth/providers')
    if (response.status !== 200) throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
    const body = response.json
    const problem = validateProvidersShape(body)
    if (problem) throw new Error(`结构不合法: ${problem}`)
    return {
      detail: `HTTP 200 email=${body.email} qq=${body.oauth.qq} alipay=${body.oauth.alipay} inviteRequired=${body.inviteRequired} requireVerifiedContact=${body.requireVerifiedContact}`,
    }
  })

  // ---------------------------------------------------------------------------
  // 管理员写路径（需要 QA_ADMIN_USERNAME + QA_ADMIN_PASSWORD，且登录成功）
  // ---------------------------------------------------------------------------

  if (!hasCredentials) {
    addResult('管理员写路径（审计日志、反馈、评论审核）', 'SKIP', '未提供 QA_ADMIN_*，跳过写路径测试')
  } else {
    await runCheck('管理员登录: POST /api/auth/login → 200 且取得会话', async () => {
      loginStartedAt = Date.now()
      const response = await request('/api/auth/login', {
        method: 'POST',
        body: { username: adminUsername, password: adminPassword },
      })
      const body = response.json
      // TOTP：密码通过时返回 HTTP 200 {ok:true,need2fa:true,challengeId,...}，无 Set-Cookie、不建会话。
      // 这里只识别并跳过，绝不调用 /api/auth/2fa/verify 或尝试绕过。
      if (isPlainObject(body) && body.need2fa === true && !isPlainObject(body.user)) {
        skipNotes.push('管理员已启用 TOTP 两步验证（登录返回 need2fa=true），未尝试绕过')
        return {
          status: 'SKIP',
          detail:
            'HTTP 200 need2fa=true：管理员启用了 TOTP 两步验证，脚本无法自动完成登录；安全跳过所有需要管理员会话的检查',
        }
      }
      if (response.status === 429) {
        skipNotes.push('管理员登录被限流（HTTP 429），跳过写路径测试，稍后重跑')
        return {
          status: 'SKIP',
          detail: `登录被限流（HTTP 429，Retry-After=${response.headers.get('retry-after') || '?'}s），跳过写路径测试，稍后重跑`,
        }
      }
      if (response.status !== 200 || !isPlainObject(body) || body.ok !== true || !isPlainObject(body.user)) {
        throw new Error(`HTTP ${response.status}，期望 200 且 {ok:true,user:{...}}；响应: ${bodyMessage(response)}`)
      }
      const user = body.user
      const role = String(user.role || '')
      if (role !== 'admin') {
        skipNotes.push(`登录账号角色为 ${role || '(空)'}，不是 admin，跳过写路径测试`)
        throw new Error(`登录成功但账号角色为 ${role || '(空)'}，不是 admin；请使用管理员凭据`)
      }
      if (!cookieHeader()) {
        throw new Error('登录返回 200 但响应未设置会话 Cookie（Set-Cookie），无法继续管理员流程')
      }
      adminLoggedIn = true
      loginUser = {
        id: user.id === undefined || user.id === null ? '' : String(user.id),
        username: typeof user.username === 'string' ? user.username : '',
      }
      return { detail: 'HTTP 200 登录成功（role=admin，已取得会话 Cookie）' }
    })

    if (!adminLoggedIn) {
      addResult(
        '管理员写路径（审计日志、反馈、评论审核）',
        'SKIP',
        skipNotes.length ? `${skipNotes.join('；')}；未发送任何写请求` : '管理员登录未成功，跳过写路径测试',
      )
    } else {
      const getPublicComments = async () => {
        const response = await request(`/api/news/${encodeURIComponent(newsId)}/comments`)
        if (response.status !== 200) {
          throw new Error(`GET 公开评论 HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
        }
        return response
      }

      const getAdminComments = async () => {
        const response = await request(
          `/api/news/admin/comments?status=all&newsId=${encodeURIComponent(newsId)}&limit=100&offset=0`,
          { auth: true },
        )
        if (response.status !== 200) {
          throw new Error(`GET 后台评论列表 HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
        }
        if (!isPlainObject(response.json) || response.json.ok !== true || !Array.isArray(response.json.items)) {
          throw new Error(`后台评论列表响应结构不符合 {ok:true,items:[],...}；响应: ${bodyMessage(response)}`)
        }
        return response.json
      }

      const setCommentStatus = async (nextStatus) => {
        const response = await request(`/api/news/admin/comments/${encodeURIComponent(commentId)}`, {
          method: 'PATCH',
          auth: true,
          body: { status: nextStatus },
        })
        if (response.status !== 200) {
          throw new Error(`PATCH ${nextStatus} → HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
        }
        if (!isPlainObject(response.json) || response.json.ok !== true) {
          throw new Error(`PATCH ${nextStatus} 响应缺少 ok=true；响应: ${bodyMessage(response)}`)
        }
        const item = isPlainObject(response.json.item) ? response.json.item : null
        if (item && item.status !== undefined && String(item.status) !== nextStatus) {
          throw new Error(`PATCH ${nextStatus} 回显 status=${item.status}`)
        }
      }

      try {
        // ---- 审计日志 ----
        await runCheck('审计日志: GET /api/auth/admin/audit-logs?limit=100&offset=0 → 200 且含本次 auth.login.success', async () => {
          const response = await request('/api/auth/admin/audit-logs?limit=100&offset=0', { auth: true })
          if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
          }
          const body = response.json
          if (!isPlainObject(body) || body.ok !== true || !Array.isArray(body.items)) {
            throw new Error(`响应结构不符合 {ok:true,items:[],total,limit,offset}；响应: ${bodyMessage(response)}`)
          }
          for (const key of ['total', 'limit', 'offset']) {
            if (!Number.isFinite(Number(body[key]))) throw new Error(`响应缺少数字字段 ${key}`)
          }
          if (Number(body.limit) !== 100 || Number(body.offset) !== 0) {
            throw new Error(`分页回显不符: limit=${body.limit} offset=${body.offset}`)
          }
          const nowMs = Date.now()
          const matches = body.items.filter((item) => isLoginAuditMatch(item, loginUser, loginStartedAt, nowMs))
          if (matches.length === 0) {
            throw new Error(`最近 ${body.items.length} 条审计日志（total=${body.total}）中未找到本次登录的 auth.login.success`)
          }
          const freshMatch = matches.find((item) => isFreshAuditTime(item.createdAt, loginStartedAt, nowMs))
          const picked = freshMatch || matches[0]
          const freshNote = freshMatch ? 'createdAt 与本次登录吻合' : '按 actor 匹配，createdAt 未落在本次登录 ±10 分钟内'
          return {
            detail: `HTTP 200 items=${body.items.length} total=${body.total}，找到 auth.login.success（id=${picked.id ?? '?'}，${freshNote}）`,
          }
        })

        // ---- 反馈（匿名提交 → 后台可见 → 处理 → 删除 → 重复删除 404 → 确认不残留） ----
        await runCheck('匿名提交反馈: POST /api/feedback → 201 {ok:true,id}', async () => {
          const response = await request('/api/feedback', {
            method: 'POST',
            body: { kind: FEEDBACK_KIND, content: feedbackContent, pageUrl: FEEDBACK_PAGE_URL },
          })
          if (isPlainObject(response.json) && response.json.id !== undefined && response.json.id !== null) {
            // 先记住 id：即使后续校验失败，finally 也能清理
            if (typeof response.json.id === 'string' || typeof response.json.id === 'number') {
              feedbackId = String(response.json.id).trim() || null
            }
          }
          if (response.status === 429) {
            return {
              status: 'SKIP',
              detail: `反馈提交被限流（HTTP 429，Retry-After=${response.headers.get('retry-after') || '?'}s），本次未验证反馈写路径，稍后重跑`,
            }
          }
          if (response.status !== 201) throw new Error(`HTTP ${response.status}，期望 201；响应: ${bodyMessage(response)}`)
          const body = response.json
          if (!isPlainObject(body) || body.ok !== true) throw new Error(`响应缺少 ok=true；响应: ${bodyMessage(response)}`)
          if (!feedbackId) throw new Error('响应缺少非空 id')
          return { detail: `HTTP 201 id=${feedbackId}（kind=${FEEDBACK_KIND}，pageUrl=${FEEDBACK_PAGE_URL}）` }
        })

        await runCheck('反馈后台列表: GET /api/feedback/admin?status=open&limit=100&offset=0 → 找到新反馈', async () => {
          if (!feedbackId) return { status: 'SKIP', detail: '反馈未创建成功，跳过' }
          const response = await request('/api/feedback/admin?status=open&limit=100&offset=0', { auth: true })
          if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
          }
          const body = response.json
          if (!isPlainObject(body) || body.ok !== true || !Array.isArray(body.items)) {
            throw new Error(`响应结构不符合 {ok:true,items:[],total,limit,offset}；响应: ${bodyMessage(response)}`)
          }
          const item = body.items.find((entry) => isPlainObject(entry) && String(entry.id) === feedbackId)
          if (!item) {
            throw new Error(`最近 ${body.items.length} 条 open 反馈（total=${body.total ?? '?'}）中未找到 id=${feedbackId}`)
          }
          if (item.status !== undefined && item.status !== 'open') {
            throw new Error(`反馈 id=${feedbackId} 的 status=${item.status}，期望 open`)
          }
          if (item.kind !== undefined && item.kind !== FEEDBACK_KIND) {
            throw new Error(`反馈 id=${feedbackId} 的 kind=${item.kind}，期望 ${FEEDBACK_KIND}`)
          }
          return { detail: `HTTP 200 items=${body.items.length} total=${body.total}，找到 id=${feedbackId}（status=${item.status || 'open'}）` }
        })

        await runCheck('处理反馈: PATCH /api/feedback/admin/:id → 200（resolved）', async () => {
          if (!feedbackId) return { status: 'SKIP', detail: '反馈未创建成功，跳过' }
          const response = await request(`/api/feedback/admin/${encodeURIComponent(feedbackId)}`, {
            method: 'PATCH',
            auth: true,
            body: { status: 'resolved', adminNote: FEEDBACK_ADMIN_NOTE },
          })
          if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
          }
          if (!isPlainObject(response.json) || response.json.ok !== true) {
            throw new Error(`响应缺少 ok=true；响应: ${bodyMessage(response)}`)
          }
          const item = isPlainObject(response.json.item) ? response.json.item : null
          if (item) {
            if (item.status !== undefined && item.status !== 'resolved') {
              throw new Error(`响应 item.status=${item.status}，期望 resolved`)
            }
            if (item.adminNote !== undefined && item.adminNote !== FEEDBACK_ADMIN_NOTE) {
              throw new Error(`响应 adminNote 未按预期保存: ${truncate(item.adminNote, 40)}`)
            }
          }
          return { detail: `HTTP 200 status=${item && item.status ? item.status : 'resolved'}${item && item.adminNote !== undefined ? '，adminNote 已保存' : ''}` }
        })

        await runCheck('删除反馈: DELETE /api/feedback/admin/:id → 200', async () => {
          if (!feedbackId) return { status: 'SKIP', detail: '反馈未创建成功，跳过' }
          const response = await request(`/api/feedback/admin/${encodeURIComponent(feedbackId)}`, {
            method: 'DELETE',
            auth: true,
          })
          if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
          }
          if (!isPlainObject(response.json) || response.json.ok !== true) {
            throw new Error(`响应缺少 ok=true；响应: ${bodyMessage(response)}`)
          }
          feedbackDeleted = true
          return { detail: `HTTP 200，已删除 id=${feedbackId}` }
        })

        await runCheck('重复删除反馈: 再次 DELETE → 404', async () => {
          if (!feedbackId) return { status: 'SKIP', detail: '反馈未创建成功，跳过' }
          if (!feedbackDeleted) return { status: 'SKIP', detail: '首次 DELETE 未确认成功，跳过重复删除验证' }
          const response = await request(`/api/feedback/admin/${encodeURIComponent(feedbackId)}`, {
            method: 'DELETE',
            auth: true,
          })
          if (response.status !== 404) {
            throw new Error(`HTTP ${response.status}，期望 404；响应: ${bodyMessage(response)}`)
          }
          return { detail: 'HTTP 404（已不存在）' }
        })

        await runCheck('反馈清理确认: GET /api/feedback/admin?status=all → 不含测试反馈', async () => {
          if (!feedbackId || !feedbackDeleted) return { status: 'SKIP', detail: '删除未确认成功，跳过列表确认' }
          const response = await request('/api/feedback/admin?status=all&limit=100&offset=0', { auth: true })
          if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
          }
          const body = response.json
          if (!isPlainObject(body) || body.ok !== true || !Array.isArray(body.items)) {
            throw new Error(`响应结构不符合 {ok:true,items:[],...}；响应: ${bodyMessage(response)}`)
          }
          const still = body.items.some((entry) => isPlainObject(entry) && String(entry.id) === feedbackId)
          if (still) throw new Error(`已删除的反馈 ${feedbackId} 仍出现在后台 status=all 列表前 ${body.items.length} 条中`)
          return { detail: `HTTP 200 items=${body.items.length}，不含 id=${feedbackId}` }
        })

        // ---- 评论审核（公开列表第一篇 published 新闻） ----
        await runCheck('取公开新闻: GET /api/news?page=1&pageSize=1 → 200 且首条 published 有 id', async () => {
          const response = await request('/api/news?page=1&pageSize=1')
          if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
          }
          const body = response.json
          if (!isPlainObject(body) || !Array.isArray(body.items)) {
            throw new Error(`响应缺少 items 数组；响应: ${bodyMessage(response)}`)
          }
          const item = body.items.find(
            (entry) => isPlainObject(entry) && (entry.status === undefined || entry.status === 'published'),
          )
          if (!item) throw new Error('公开列表第一页没有 published 新闻')
          if (item.id === undefined || item.id === null || String(item.id).trim() === '') {
            throw new Error('首条新闻缺少 id')
          }
          newsId = String(item.id).trim()
          newsTitle = typeof item.title === 'string' ? item.title : ''
          return { detail: `HTTP 200 id=${newsId}${newsTitle ? ` title=${truncate(newsTitle, 24)}` : ''}` }
        })

        await runCheck('匿名发布评论: POST /api/news/:id/comments → 200/201', async () => {
          if (!newsId) return { status: 'SKIP', detail: '无可用新闻 id，跳过评论审核测试' }
          const response = await request(`/api/news/${encodeURIComponent(newsId)}/comments`, {
            method: 'POST',
            body: { author: COMMENT_AUTHOR, content: commentContent },
          })
          if (response.status === 429) {
            return {
              status: 'SKIP',
              detail: `评论发布被限流（HTTP 429，Retry-After=${response.headers.get('retry-after') || '?'}s），本次未验证评论审核，稍后重跑`,
            }
          }
          if (response.status !== 200 && response.status !== 201) {
            throw new Error(`HTTP ${response.status}，期望 200 或 201；响应: ${bodyMessage(response)}`)
          }
          commentPosted = true
          const extracted = extractCommentIdFromPost(response.json, commentContent, newsId)
          if (extracted) commentId = extracted
          return { detail: `HTTP ${response.status}${commentId ? `，评论 id=${commentId}（来自响应）` : '，已提交（id 待列表确认）'}` }
        })

        await runCheck('公开评论列表: GET /api/news/:id/comments → 找到新评论', async () => {
          if (!newsId || !commentPosted) {
            return { status: 'SKIP', detail: commentPosted ? '无可用新闻 id，跳过' : '评论未发布成功，跳过' }
          }
          const response = await getPublicComments()
          const node = findCommentNode(response.json, { id: commentId, content: commentContent })
          if (node) {
            commentId = String(node.id)
            return { detail: `HTTP 200，公开评论列表（含 replies 树）中找到 id=${commentId}` }
          }
          // 兜底：有些实现新评论默认 pending，不会出现在公开列表；尝试从后台列表取 id 并继续审核状态验证。
          const admin = await getAdminComments()
          const item = admin.items.find(
            (entry) => isPlainObject(entry) && (String(entry.id) === String(commentId) || entry.content === commentContent),
          )
          if (item) {
            commentId = String(item.id)
            return {
              status: 'SKIP',
              detail: `新评论未出现在公开列表（后台 status=${item.status || '?'}，可能默认待审核）；已从后台取得 id=${commentId}，继续审核状态验证`,
            }
          }
          throw new Error('公开评论列表与后台 status=all 列表均未找到新评论（发布可能未生效）')
        })

        await runCheck('后台评论列表: GET /api/news/admin/comments?status=all&newsId=... → 找到且含 newsTitle', async () => {
          if (!newsId || !commentPosted) {
            return { status: 'SKIP', detail: commentPosted ? '无可用新闻 id，跳过' : '评论未发布成功，跳过' }
          }
          const body = await getAdminComments()
          const item = body.items.find(
            (entry) =>
              isPlainObject(entry) &&
              ((commentId && String(entry.id) === commentId) || entry.content === commentContent),
          )
          if (!item) throw new Error(`后台评论列表（newsId=${newsId}，共 ${body.items.length} 条）未找到新评论`)
          commentId = String(item.id)
          if (typeof item.newsTitle !== 'string' || item.newsTitle.trim() === '') {
            throw new Error(`评论 id=${commentId} 缺少非空 newsTitle 字段`)
          }
          if (newsTitle && item.newsTitle !== newsTitle) {
            throw new Error(`newsTitle 与公开新闻标题不一致: ${truncate(item.newsTitle, 30)} ≠ ${truncate(newsTitle, 30)}`)
          }
          if (item.newsId !== undefined && String(item.newsId) !== String(newsId)) {
            throw new Error(`后台评论 newsId=${item.newsId} 与目标新闻 ${newsId} 不一致`)
          }
          return {
            detail: `HTTP 200，找到 id=${commentId}（status=${item.status || '?'}，newsTitle 已匹配${newsTitle ? '' : '（公开列表未含标题，仅校验非空）'}）`,
          }
        })

        await runCheck('隐藏评论: PATCH rejected → 200，公开列表不含', async () => {
          if (!commentId) return { status: 'SKIP', detail: '未取得评论 id，跳过' }
          await setCommentStatus('rejected')
          const response = await getPublicComments()
          const found = findCommentNode(response.json, { id: commentId, content: commentContent })
          if (found) throw new Error(`PATCH rejected 后评论 id=${found.id} 仍出现在公开评论列表（隐藏未生效）`)
          return { detail: 'PATCH 200；公开评论列表已不含该评论' }
        })

        await runCheck('恢复评论: PATCH approved → 200，公开列表含', async () => {
          if (!commentId) return { status: 'SKIP', detail: '未取得评论 id，跳过' }
          await setCommentStatus('approved')
          const response = await getPublicComments()
          const found = findCommentNode(response.json, { id: commentId, content: commentContent })
          if (!found) throw new Error(`PATCH approved 后公开评论列表仍未找到 id=${commentId}（恢复可见未生效）`)
          if (String(found.id) !== String(commentId)) {
            throw new Error(`公开列表按内容命中评论但 id 不一致: ${found.id} ≠ ${commentId}`)
          }
          return { detail: 'PATCH 200；公开评论列表已包含该评论' }
        })

        await runCheck('删除评论: DELETE → 200，公开与后台列表均不含（软删）', async () => {
          if (!commentId) return { status: 'SKIP', detail: '未取得评论 id，跳过' }
          const response = await request(`/api/news/admin/comments/${encodeURIComponent(commentId)}`, {
            method: 'DELETE',
            auth: true,
          })
          if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
          }
          if (!isPlainObject(response.json) || response.json.ok !== true) {
            throw new Error(`响应缺少 ok=true；响应: ${bodyMessage(response)}`)
          }
          commentDeleted = true
          const pub = await getPublicComments()
          const pubFound = findCommentNode(pub.json, { id: commentId, content: commentContent })
          if (pubFound) throw new Error(`DELETE 后公开评论列表仍含 id=${pubFound.id}`)
          const admin = await getAdminComments()
          const adminFound = admin.items.find(
            (entry) => isPlainObject(entry) && (String(entry.id) === commentId || entry.content === commentContent),
          )
          if (adminFound) throw new Error(`DELETE 后后台 status=all 列表仍含 id=${adminFound.id}（软删/过滤未生效）`)
          return { detail: 'DELETE 200；公开评论列表与后台 status=all 列表均不含该评论' }
        })
      } finally {
        // 兜底清理：中途失败/断言失败时，尽力删除本次创建的评论与反馈，最后退出登录。
        if (commentId && !commentDeleted) {
          await runCheck('清理评论（finally）: DELETE → 200/404 且后台列表不含', async () => {
            const response = await request(`/api/news/admin/comments/${encodeURIComponent(commentId)}`, {
              method: 'DELETE',
              auth: true,
            })
            if (response.status !== 200 && response.status !== 404) {
              throw new Error(
                `DELETE → HTTP ${response.status}，未能清理评论 ${commentId}，请在后台「评论审核」中手动删除；响应: ${bodyMessage(response)}`,
              )
            }
            commentDeleted = true
            const listResponse = await request(
              `/api/news/admin/comments?status=all&newsId=${encodeURIComponent(newsId)}&limit=100&offset=0`,
              { auth: true },
            )
            if (
              listResponse.status === 200 &&
              isPlainObject(listResponse.json) &&
              Array.isArray(listResponse.json.items)
            ) {
              const still = listResponse.json.items.find(
                (entry) =>
                  isPlainObject(entry) && (String(entry.id) === commentId || entry.content === commentContent),
              )
              if (still) throw new Error(`清理后评论 id=${commentId} 仍出现在后台 status=all 列表中，请手动删除`)
            } else {
              throw new Error(`清理后无法确认后台评论列表（HTTP ${listResponse.status}）；请手动确认评论 ${commentId} 已删除`)
            }
            return { detail: `DELETE → HTTP ${response.status}，评论 ${commentId} 已不在后台 status=all 列表中` }
          })
        }
        if (feedbackId && !feedbackDeleted) {
          await runCheck('清理反馈（finally）: DELETE → 200/404 且后台列表不含', async () => {
            const response = await request(`/api/feedback/admin/${encodeURIComponent(feedbackId)}`, {
              method: 'DELETE',
              auth: true,
            })
            if (response.status !== 200 && response.status !== 404) {
              throw new Error(
                `DELETE → HTTP ${response.status}，未能清理反馈 ${feedbackId}，请在后台「用户反馈」中手动删除；响应: ${bodyMessage(response)}`,
              )
            }
            feedbackDeleted = true
            const listResponse = await request('/api/feedback/admin?status=all&limit=100&offset=0', { auth: true })
            if (
              listResponse.status === 200 &&
              isPlainObject(listResponse.json) &&
              Array.isArray(listResponse.json.items)
            ) {
              const still = listResponse.json.items.some(
                (entry) => isPlainObject(entry) && String(entry.id) === feedbackId,
              )
              if (still) throw new Error(`清理后反馈 id=${feedbackId} 仍出现在后台 status=all 列表中，请手动删除`)
            } else {
              throw new Error(`清理后无法确认反馈列表（HTTP ${listResponse.status}）；请手动确认反馈 ${feedbackId} 已删除`)
            }
            return { detail: `DELETE → HTTP ${response.status}，反馈 ${feedbackId} 已不在后台 status=all 列表中` }
          })
        }
        if (adminLoggedIn) {
          await runCheck('退出登录: POST /api/auth/logout → 200', async () => {
            const response = await request('/api/auth/logout', { method: 'POST', auth: true, body: {} })
            if (response.status !== 200) {
              throw new Error(`HTTP ${response.status}，期望 200；响应: ${bodyMessage(response)}`)
            }
            if (!isPlainObject(response.json) || response.json.ok !== true) {
              throw new Error(`响应缺少 ok=true；响应: ${bodyMessage(response)}`)
            }
            adminLoggedIn = false
            if (cookieHeader()) throw new Error('退出登录返回 200，但响应未清除会话 Cookie（Set-Cookie 缺失或未过期）')
            return { detail: 'HTTP 200，会话 Cookie 已清除' }
          })
        }
      }
    }
  }

  const elapsedMs = Date.now() - startedMs
  const failed = results.filter((result) => result.status === 'FAIL')
  const skipped = results.filter((result) => result.status === 'SKIP')
  const passed = results.filter((result) => result.status === 'PASS')
  const width = Math.max(...results.map((result) => result.name.length), 4)
  const credentialsLabel = hasCredentials
    ? `已提供（来源：${credentialsSource || '未知'}；内容不显示）`
    : '未提供（仅公开检查）'

  console.log(
    `xycg feature-smoke | BASE_URL=${baseUrl} | TIMEOUT_MS=${timeoutMs} | 凭据=${credentialsLabel} | 时间=${startedAt.toISOString()}`,
  )
  console.log('------------------------------------------------------------------------------------------------')
  for (const result of results) {
    console.log(`[${result.status}] ${result.name.padEnd(width)}  ${result.detail}`)
  }
  console.log('------------------------------------------------------------------------------------------------')
  console.log(
    `摘要: ${passed.length} 通过 / ${failed.length} 失败 / ${skipped.length} 跳过 / 共 ${results.length} 项，耗时 ${elapsedMs}ms，退出码 ${failed.length ? 1 : 0}`,
  )
  if (failed.length > 0) {
    console.log('失败项:')
    for (const result of failed) console.log(`- ${result.name}: ${result.detail}`)
  }
  if (skipped.length > 0) {
    console.log('跳过项说明:')
    for (const result of skipped) console.log(`- ${result.name}: ${result.detail}`)
  }
  if (!hasCredentials) {
    console.log(
      '提示: 未提供 QA_ADMIN_*，跳过写路径测试（如需覆盖登录 / 审计日志 / 反馈 / 评论审核，请设置 QA_ADMIN_USERNAME 与 QA_ADMIN_PASSWORD 后重跑）。',
    )
  }
  return failed.length > 0 ? 1 : 0
}

const exitCode = await main()
process.exitCode = exitCode
