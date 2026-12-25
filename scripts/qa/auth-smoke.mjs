#!/usr/bin/env node
// scripts/qa/auth-smoke.mjs —— xycg-vue 认证/账号接口冒烟测试（零依赖，Node 22+ 原生 fetch）
//
// 设计目标：只读或“必然被拒绝”的低副作用请求，默认只跑公开检查：
//   * 不登录真实账号、不带 Cookie、不写任何用户数据；
//   * 不触发真实邮件/短信：send-code 与 reset-password 只使用非法邮箱（在参数校验阶段就被 400 拒绝）；
//   * 无邮箱注册拒绝测试只在 providers 明确开启 inviteRequired / requireVerifiedContact 时执行，
//     否则跳过（避免在宽松配置下真的创建账号）。
//
// 用法：
//   node scripts/qa/auth-smoke.mjs
//   BASE_URL=http://127.0.0.1:4173 node scripts/qa/auth-smoke.mjs
//   SMOKE_ALLOW_UNDEPLOYED=1 node scripts/qa/auth-smoke.mjs   # /api/user-data 尚未部署（404）时记 SKIP 而非 FAIL
//
// 退出码：0 = 没有 FAIL（允许 SKIP）；1 = 有 FAIL；2 = 参数/配置错误。
// 详细说明见 docs/ops/QA.md。

import crypto from 'node:crypto'
import process from 'node:process'

const DEFAULT_BASE_URL = 'https://xycg.online'
const DEFAULT_TIMEOUT_MS = 8000
const USER_AGENT = 'xycg-auth-smoke/1.0'

const USAGE = [
  'xycg-vue 认证/账号接口冒烟测试（只读 / 低副作用，Node 22+）',
  '',
  '用法：node scripts/qa/auth-smoke.mjs [选项]',
  '',
  '选项（优先级：命令行 > 环境变量 > 默认值）：',
  '  --base-url <url>        站点根地址，环境变量 BASE_URL，默认 https://xycg.online',
  '  --timeout-ms <ms>       单次请求超时（100-300000），环境变量 TIMEOUT_MS，默认 8000',
  '  --allow-undeployed      /api/user-data 返回 404 时记 SKIP 而不是 FAIL；环境变量 SMOKE_ALLOW_UNDEPLOYED=1',
  '  -h, --help              显示本帮助',
  '',
  'providers 预期值（环境变量覆盖，默认对应当前线上配置）：',
  '  EXPECT_EMAIL=true  EXPECT_QQ=false  EXPECT_ALIPAY=false',
  '  EXPECT_INVITE_REQUIRED=false  EXPECT_REQUIRE_VERIFIED_CONTACT=true',
  '',
  '检查项：',
  '  1. GET  /api/health                              200 且 ok=true',
  '  2. GET  /api/auth/providers                      email/qq/alipay/邀请码/邮箱验证要求符合预期；不含手机/微信字段',
  '  3. GET  /api/auth/oauth/wechat/start             404（微信登录已下线）',
  '  4. GET  /api/auth/me（未登录）                   401',
  '  5. POST /api/auth/register（随机用户名/密码，不带邮箱）  应被拒绝（400/403），不创建账号',
  '  6. POST /api/auth/send-code（非法邮箱）          400（不会发信）',
  '  7. POST /api/auth/reset-password（非法邮箱）     400',
  '  8. GET  /api/auth/admin/users（未登录）          401',
  '  9. GET  /api/user-data（未登录）                 401',
  ' 10. PUT  /api/user-data（未登录）                 401',
  '',
  '遇到 HTTP 429（进程内限流，按 IP）时该项记 SKIP，稍后重跑即可。',
].join('\n')

function parsePositiveInt(value, name) {
  const text = String(value ?? '').trim()
  if (!/^\d+$/.test(text)) throw new Error(`${name} 必须是正整数，当前值: ${JSON.stringify(value)}`)
  return Number(text)
}

function parseBoolEnv(env, name, fallback) {
  const raw = env[name]
  if (raw === undefined || String(raw).trim() === '') return fallback
  const text = String(raw).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(text)) return true
  if (['0', 'false', 'no', 'off'].includes(text)) return false
  throw new Error(`${name} 必须是 true/false（或 1/0），当前值: ${JSON.stringify(raw)}`)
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

export function parseSmokeOptions(argv = [], env = process.env) {
  const raw = {
    baseUrl: env.BASE_URL || DEFAULT_BASE_URL,
    timeoutMs: env.TIMEOUT_MS || String(DEFAULT_TIMEOUT_MS),
    allowUndeployed: parseBoolEnv(env, 'SMOKE_ALLOW_UNDEPLOYED', false),
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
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
      case '--allow-undeployed':
        raw.allowUndeployed = true
        break
      case '-h':
      case '--help':
        raw.help = true
        break
      default:
        throw new Error(`未知参数: ${token}`)
    }
  }
  const timeoutMs = parsePositiveInt(raw.timeoutMs, 'TIMEOUT_MS')
  if (timeoutMs < 100 || timeoutMs > 300000) throw new Error(`TIMEOUT_MS 需在 100-300000 之间，当前值: ${timeoutMs}`)
  return {
    baseUrl: validateBaseUrl(raw.baseUrl),
    timeoutMs,
    allowUndeployed: raw.allowUndeployed,
    help: raw.help,
    expect: {
      email: parseBoolEnv(env, 'EXPECT_EMAIL', true),
      qq: parseBoolEnv(env, 'EXPECT_QQ', false),
      alipay: parseBoolEnv(env, 'EXPECT_ALIPAY', false),
      inviteRequired: parseBoolEnv(env, 'EXPECT_INVITE_REQUIRED', false),
      requireVerifiedContact: parseBoolEnv(env, 'EXPECT_REQUIRE_VERIFIED_CONTACT', true),
    },
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function truncate(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? value.slice(0, max) + '…' : value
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

function describeError(error) {
  if (!error) return '未知错误'
  if (error.name === 'TimeoutError') return '请求超时'
  const cause = error.cause
  if (cause && (cause.code || cause.message)) return [cause.code, cause.message].filter(Boolean).join(' ')
  return error.message || String(error)
}

async function main() {
  let options
  try {
    options = parseSmokeOptions(process.argv.slice(2))
  } catch (error) {
    console.error(`[auth-smoke] 参数错误: ${error.message}`)
    console.error(USAGE)
    return 2
  }
  if (options.help) {
    console.log(USAGE)
    return 0
  }

  const { baseUrl, timeoutMs, allowUndeployed, expect } = options
  const startedAt = new Date()
  const startedMs = Date.now()
  const results = []
  const runTag = crypto.randomBytes(4).toString('hex')
  const randomUsername = 'smoke_' + crypto.randomBytes(5).toString('hex')
  const randomPassword = 'Sm0ke-' + crypto.randomBytes(6).toString('hex') + 'aZ'
  const invalidEmail = `smoke-${runTag}@invalid`
  let providers = null

  function addResult(name, status, detail) {
    results.push({ name, status, detail })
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

  async function request(pathname, { method = 'GET', body, headers = {} } = {}) {
    const url = baseUrl + pathname
    const init = {
      method,
      redirect: 'manual',
      headers: {
        accept: 'application/json',
        'cache-control': 'no-store',
        'user-agent': USER_AGENT,
        ...headers,
      },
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
    return { status: response.status, headers: response.headers, text, json }
  }

  function bodyMessage(response) {
    if (response.json && typeof response.json === 'object') {
      const message = response.json.error || response.json.message
      if (message) return truncate(message, 100)
    }
    return truncate(response.text, 100) || '(空响应)'
  }

  function rateLimited(response, label) {
    const retryAfter = response.headers.get('retry-after') || '?'
    return { status: 'SKIP', detail: `${label} 被限流（HTTP 429，Retry-After=${retryAfter}s），本次未验证，稍后重跑` }
  }

  // 1. health
  await runCheck('health: GET /api/health → 200 且 ok=true', async () => {
    const response = await request('/api/health')
    if (response.status !== 200) throw new Error(`HTTP ${response.status}，期望 200`)
    if (!isPlainObject(response.json) || response.json.ok !== true) throw new Error(`ok 不是 true: ${truncate(response.text, 120)}`)
    return { detail: `HTTP 200 ok=true${response.json.version ? ` version=${response.json.version}` : ''}` }
  })

  // 2. providers 结构与预期值
  await runCheck('providers: 结构合法且符合预期（仅 email/qq/alipay）', async () => {
    const response = await request('/api/auth/providers')
    if (response.status !== 200) throw new Error(`HTTP ${response.status}，期望 200`)
    const body = response.json
    const problem = validateProvidersShape(body)
    if (problem) throw new Error(`结构不合法: ${problem}`)
    providers = body
    const actual = {
      email: body.email,
      qq: body.oauth.qq,
      alipay: body.oauth.alipay,
      inviteRequired: body.inviteRequired,
      requireVerifiedContact: body.requireVerifiedContact,
    }
    const mismatches = []
    for (const [key, expectedValue] of Object.entries(expect)) {
      if (actual[key] !== expectedValue) mismatches.push(`${key}: 期望 ${expectedValue}，实际 ${actual[key]}`)
    }
    if (mismatches.length > 0) {
      throw new Error(`预期不符（可用 EXPECT_* 环境变量覆盖预期）: ${mismatches.join('; ')}`)
    }
    return {
      detail: `email=${actual.email} qq=${actual.qq} alipay=${actual.alipay} inviteRequired=${actual.inviteRequired} requireVerifiedContact=${actual.requireVerifiedContact}`,
    }
  })

  // 3. 微信登录已下线
  await runCheck('微信登录已下线: GET /api/auth/oauth/wechat/start → 404', async () => {
    const response = await request('/api/auth/oauth/wechat/start')
    if (response.status !== 404) throw new Error(`HTTP ${response.status}，期望 404；响应: ${bodyMessage(response)}`)
    return { detail: 'HTTP 404' }
  })

  // 4. 未登录 /api/auth/me
  await runCheck('未登录 GET /api/auth/me → 401', async () => {
    const response = await request('/api/auth/me')
    if (response.status !== 401) throw new Error(`HTTP ${response.status}，期望 401；响应: ${bodyMessage(response)}`)
    return { detail: 'HTTP 401' }
  })

  // 5. 无邮箱注册应被拒绝（仅在可以确保不会创建账号时执行）
  await runCheck('无邮箱注册被拒: POST /api/auth/register → 400/403（不创建账号）', async () => {
    if (!providers) {
      return { status: 'SKIP', detail: 'providers 检查未通过，无法确认邀请制/邮箱验证开关；跳过以免真的创建账号' }
    }
    if (providers.inviteRequired !== true && providers.requireVerifiedContact !== true) {
      return {
        status: 'SKIP',
        detail: '当前未开启邀请制或强制邮箱验证，无邮箱注册可能成功；为避免创建真实账号已跳过（不算失败）',
      }
    }
    const response = await request('/api/auth/register', {
      method: 'POST',
      body: { username: randomUsername, password: randomPassword },
    })
    if (response.status === 429) return rateLimited(response, 'register')
    if (response.status === 400 || response.status === 403) {
      return { detail: `HTTP ${response.status} ${bodyMessage(response)}；随机用户名 ${randomUsername}，已拒绝且未创建账号` }
    }
    if (response.status === 200 || response.status === 201) {
      throw new Error(
        `注册未被拒绝（HTTP ${response.status}）！可能已用随机用户名 ${randomUsername}（无邮箱）创建了测试账号，请立即检查 users 表并禁用/清理该账号`,
      )
    }
    throw new Error(`HTTP ${response.status}，期望 400 或 403；响应: ${bodyMessage(response)}`)
  })

  // 6. send-code 非法邮箱
  await runCheck('send-code 非法邮箱被拒: POST /api/auth/send-code → 400（不会发信）', async () => {
    const response = await request('/api/auth/send-code', {
      method: 'POST',
      body: { email: invalidEmail, purpose: 'register' },
    })
    if (response.status === 429) return rateLimited(response, 'send-code')
    if (response.status !== 400) throw new Error(`HTTP ${response.status}，期望 400；响应: ${bodyMessage(response)}`)
    return { detail: `HTTP 400 ${bodyMessage(response)}` }
  })

  // 7. reset-password 非法邮箱
  await runCheck('reset-password 非法邮箱被拒: POST /api/auth/reset-password → 400', async () => {
    const response = await request('/api/auth/reset-password', {
      method: 'POST',
      body: { email: invalidEmail, code: '000000', newPassword: 'Sm0ke-Dummy-Passw0rd' },
    })
    if (response.status === 429) return rateLimited(response, 'reset-password')
    if (response.status !== 400) throw new Error(`HTTP ${response.status}，期望 400；响应: ${bodyMessage(response)}`)
    return { detail: `HTTP 400 ${bodyMessage(response)}` }
  })

  // 8. 未登录访问管理接口
  await runCheck('未登录 GET /api/auth/admin/users → 401', async () => {
    const response = await request('/api/auth/admin/users')
    if (response.status !== 401) throw new Error(`HTTP ${response.status}，期望 401；响应: ${bodyMessage(response)}`)
    return { detail: 'HTTP 401' }
  })

  // 9. 未登录 GET /api/user-data
  await runCheck('未登录 GET /api/user-data → 401', async () => {
    const response = await request('/api/user-data')
    if (response.status === 401) return { detail: 'HTTP 401' }
    if (response.status === 404 && allowUndeployed) {
      return { status: 'SKIP', detail: 'HTTP 404：接口尚未部署（已开启 SMOKE_ALLOW_UNDEPLOYED，上线后应返回 401）' }
    }
    const hint = response.status === 404 ? '（接口尚未部署，待上线后重跑）' : ''
    throw new Error(`HTTP ${response.status}，期望 401${hint}；响应: ${bodyMessage(response)}`)
  })

  // 10. 未登录 PUT /api/user-data
  await runCheck('未登录 PUT /api/user-data → 401', async () => {
    const response = await request('/api/user-data', { method: 'PUT', body: { data: {} } })
    if (response.status === 401) return { detail: 'HTTP 401' }
    if (response.status === 404 && allowUndeployed) {
      return { status: 'SKIP', detail: 'HTTP 404：接口尚未部署（已开启 SMOKE_ALLOW_UNDEPLOYED，上线后应返回 401）' }
    }
    const hint = response.status === 404 ? '（接口尚未部署，待上线后重跑）' : ''
    throw new Error(`HTTP ${response.status}，期望 401${hint}；响应: ${bodyMessage(response)}`)
  })

  const elapsedMs = Date.now() - startedMs
  const failed = results.filter((result) => result.status === 'FAIL')
  const skipped = results.filter((result) => result.status === 'SKIP')
  const passed = results.filter((result) => result.status === 'PASS')
  const width = Math.max(...results.map((result) => result.name.length), 4)

  console.log(
    `xycg auth-smoke | BASE_URL=${baseUrl} | TIMEOUT_MS=${timeoutMs} | 时间=${startedAt.toISOString()}`,
  )
  console.log(
    `预期: email=${expect.email} qq=${expect.qq} alipay=${expect.alipay} inviteRequired=${expect.inviteRequired} requireVerifiedContact=${expect.requireVerifiedContact} | SMOKE_ALLOW_UNDEPLOYED=${allowUndeployed}`,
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
  return failed.length > 0 ? 1 : 0
}

const exitCode = await main()
process.exitCode = exitCode
