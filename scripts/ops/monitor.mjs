#!/usr/bin/env node
// scripts/ops/monitor.mjs —— xycg-vue 线上可用性巡检（零依赖，Node 22+ 原生 fetch）
//
// 用法：
//   node scripts/ops/monitor.mjs
//   BASE_URL=https://xycg.online WEBHOOK_URL=https://example.invalid/hook TIMEOUT_MS=8000 node scripts/ops/monitor.mjs
//   node scripts/ops/monitor.mjs --base-url http://127.0.0.1:4173 --timeout-ms 5000
//
// 退出码：0 = 全部通过；1 = 有检查失败；2 = 参数/配置错误。
// 只发 GET 请求，不登录、不写入任何数据；失败时可选向 WEBHOOK_URL POST 一条 { text } 告警。
// 详细说明见 docs/ops/MONITORING.md。

import process from 'node:process'

const DEFAULT_BASE_URL = 'https://xycg.online'
const DEFAULT_TIMEOUT_MS = 8000
const USER_AGENT = 'xycg-monitor/1.0'

const USAGE = [
  'xycg-vue 可用性巡检（零依赖，Node 22+）',
  '',
  '用法：node scripts/ops/monitor.mjs [选项]',
  '',
  '选项（优先级：命令行 > 环境变量 > 默认值）：',
  '  --base-url <url>        站点根地址，环境变量 BASE_URL，默认 https://xycg.online',
  '  --timeout-ms <ms>       单次请求超时（100-300000），环境变量 TIMEOUT_MS，默认 8000',
  '  --webhook-url <url>     失败时 POST 告警的地址，环境变量 WEBHOOK_URL；不设置则不发告警',
  '  --webhook-format <fmt>  text（默认，发送 {text}）| wecom | dingtalk | feishu；环境变量 WEBHOOK_FORMAT',
  '  -h, --help              显示本帮助',
  '',
  '检查项：',
  '  1. GET /api/health            HTTP 200 且 JSON ok=true',
  '  2. GET /api/auth/providers    HTTP 200 且结构合法（email 布尔；oauth 仅 qq/alipay 布尔；无 sms/wechat 字段）',
  '  3. GET /                      HTTP 200 且返回 HTML 页面',
  '  4. GET /login                 HTTP 200 且返回 HTML 页面',
].join('\n')

function parseNumber(value, name) {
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

function validateWebhookUrl(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  let url
  try {
    url = new URL(text)
  } catch {
    throw new Error(`WEBHOOK_URL 不是合法 URL: ${JSON.stringify(value)}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`WEBHOOK_URL 只支持 http/https: ${url.protocol}`)
  }
  return url.href
}

export function parseMonitorOptions(argv = [], env = process.env) {
  const raw = {
    baseUrl: env.BASE_URL || DEFAULT_BASE_URL,
    timeoutMs: env.TIMEOUT_MS || String(DEFAULT_TIMEOUT_MS),
    webhookUrl: env.WEBHOOK_URL || '',
    webhookFormat: (env.WEBHOOK_FORMAT || 'text').toLowerCase(),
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
      case '--webhook-url':
        raw.webhookUrl = readValue()
        break
      case '--webhook-format':
        raw.webhookFormat = readValue().toLowerCase()
        break
      case '-h':
      case '--help':
        raw.help = true
        break
      default:
        throw new Error(`未知参数: ${token}`)
    }
  }
  if (!['text', 'wecom', 'dingtalk', 'feishu'].includes(raw.webhookFormat)) {
    throw new Error(`WEBHOOK_FORMAT 只支持 text / wecom / dingtalk / feishu，当前值: ${raw.webhookFormat}`)
  }
  const timeoutMs = parseNumber(raw.timeoutMs, 'TIMEOUT_MS')
  if (timeoutMs < 100 || timeoutMs > 300000) throw new Error(`TIMEOUT_MS 需在 100-300000 之间，当前值: ${timeoutMs}`)
  return {
    baseUrl: validateBaseUrl(raw.baseUrl),
    timeoutMs,
    webhookUrl: validateWebhookUrl(raw.webhookUrl),
    webhookFormat: raw.webhookFormat,
    help: raw.help,
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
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

function buildWebhookPayload(format, text) {
  switch (format) {
    case 'wecom':
    case 'dingtalk':
      return { msgtype: 'text', text: { content: text } }
    case 'feishu':
      return { msg_type: 'text', content: { text } }
    default:
      return { text }
  }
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
    options = parseMonitorOptions(process.argv.slice(2))
  } catch (error) {
    console.error(`[monitor] 参数错误: ${error.message}`)
    console.error(USAGE)
    return 2
  }
  if (options.help) {
    console.log(USAGE)
    return 0
  }

  const { baseUrl, timeoutMs, webhookUrl, webhookFormat } = options
  const startedAt = new Date()
  const startedMs = Date.now()
  const results = []

  async function request(pathname) {
    const url = baseUrl + pathname
    let response
    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          accept: 'application/json, text/html;q=0.9, */*;q=0.1',
          'cache-control': 'no-cache',
          'user-agent': USER_AGENT,
        },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new Error(`请求失败（${describeError(error)}）`, { cause: error })
    }
    const text = await response.text()
    return { status: response.status, contentType: response.headers.get('content-type') || '', text }
  }

  function parseJsonResponse(response) {
    try {
      return JSON.parse(response.text)
    } catch {
      throw new Error(`HTTP ${response.status} 但响应不是合法 JSON`)
    }
  }

  async function runCheck(name, fn) {
    const checkStarted = Date.now()
    try {
      const detail = await fn()
      results.push({ name, ok: true, detail, ms: Date.now() - checkStarted })
    } catch (error) {
      const detail = error && error.message ? error.message : describeError(error)
      results.push({ name, ok: false, detail, ms: Date.now() - checkStarted })
    }
  }

  await runCheck('health', async () => {
    const response = await request('/api/health')
    if (response.status !== 200) throw new Error(`GET /api/health 返回 HTTP ${response.status}，期望 200`)
    const body = parseJsonResponse(response)
    if (!isPlainObject(body) || body.ok !== true) throw new Error(`GET /api/health 的 ok 不是 true（实际 ${JSON.stringify(body && body.ok)}）`)
    const extra = []
    if (body.version !== undefined) extra.push(`version=${body.version}`)
    if (body.upstream !== undefined) extra.push(`upstream=${body.upstream}`)
    if (body.uptime !== undefined) extra.push(`uptime=${body.uptime}s`)
    return `HTTP 200 ok=true${extra.length ? ` ${extra.join(' ')}` : ''}`
  })

  await runCheck('auth providers', async () => {
    const response = await request('/api/auth/providers')
    if (response.status !== 200) throw new Error(`GET /api/auth/providers 返回 HTTP ${response.status}，期望 200`)
    const body = parseJsonResponse(response)
    const problem = validateProvidersShape(body)
    if (problem) throw new Error(`providers 结构不合法: ${problem}`)
    return `HTTP 200 email=${body.email} qq=${body.oauth.qq} alipay=${body.oauth.alipay} inviteRequired=${body.inviteRequired} requireVerifiedContact=${body.requireVerifiedContact}`
  })

  await runCheck('home page', async () => {
    const response = await request('/')
    if (response.status !== 200) throw new Error(`GET / 返回 HTTP ${response.status}，期望 200`)
    if (!/text\/html/i.test(response.contentType)) throw new Error(`GET / 的 content-type 不是 HTML: ${response.contentType || '(空)'}`)
    if (!/id=["']app["']/.test(response.text)) throw new Error('GET / 返回的 HTML 缺少 #app 挂载点')
    return `HTTP 200 ${response.contentType}`
  })

  await runCheck('login page', async () => {
    const response = await request('/login')
    if (response.status !== 200) throw new Error(`GET /login 返回 HTTP ${response.status}，期望 200`)
    if (!/text\/html/i.test(response.contentType)) throw new Error(`GET /login 的 content-type 不是 HTML: ${response.contentType || '(空)'}`)
    if (!/id=["']app["']/.test(response.text)) throw new Error('GET /login 返回的 HTML 缺少 #app 挂载点')
    return `HTTP 200 ${response.contentType}`
  })

  const elapsedMs = Date.now() - startedMs
  const failed = results.filter((result) => !result.ok)
  const passed = results.length - failed.length
  const width = Math.max(...results.map((result) => result.name.length), 4)

  console.log(`xycg monitor | BASE_URL=${baseUrl} | TIMEOUT_MS=${timeoutMs} | 时间=${startedAt.toISOString()}`)
  console.log('------------------------------------------------------------')
  for (const result of results) {
    console.log(`[${result.ok ? 'PASS' : 'FAIL'}] ${result.name.padEnd(width)}  ${result.detail} (${result.ms}ms)`)
  }
  console.log('------------------------------------------------------------')
  console.log(`摘要: ${passed} 通过 / ${failed.length} 失败 / 共 ${results.length} 项，耗时 ${elapsedMs}ms，退出码 ${failed.length ? 1 : 0}`)

  if (failed.length > 0 && webhookUrl) {
    const lines = [
      `[xycg-vue 监控告警] ${startedAt.toISOString()}`,
      `站点: ${baseUrl}`,
      `失败 ${failed.length}/${results.length} 项:`,
      ...failed.map((result) => `- ${result.name}: ${result.detail}`),
    ]
    const text = lines.join('\n')
    const payload = buildWebhookPayload(webhookFormat, text)
    try {
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8', 'user-agent': USER_AGENT },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      })
      const ok = response.ok
      console.log(`[webhook] 告警${ok ? '已发送' : '发送失败'}（HTTP ${response.status}，格式 ${webhookFormat}）`)
    } catch (error) {
      console.error(`[webhook] 告警发送失败: ${describeError(error)}`)
    }
  } else if (failed.length > 0) {
    console.log('[webhook] 未配置 WEBHOOK_URL，不发送告警。')
  }

  return failed.length > 0 ? 1 : 0
}

const exitCode = await main()
process.exitCode = exitCode
