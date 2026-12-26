#!/usr/bin/env node
// scripts/e2e/smoke.mjs —— xycg-vue 第四轮：真实浏览器端到端（E2E）点击测试
//
// 设计目标：
//   * 用 playwright-core 驱动本机 Microsoft Edge（或 Chrome）的 headless 独立临时 profile，真实点击/输入/等待 DOM；
//   * 默认只跑公共检查；只有同时提供管理员凭据时才执行管理员用例，并在结束时清理测试反馈、通过 UI 退出登录；
//   * 不输出、不落盘管理员密码；不启用两步验证、不注销账号、不删除云端数据、不改其它生产数据；
//   * 管理员开启 2FA（need2fa）或被登录限流（429）时安全 SKIP，不重试、不绕过。
//
// 用法与文档：node scripts/e2e/smoke.mjs --help / docs/ops/E2E.md

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright-core'

const DEFAULT_BASE_URL = 'https://xycg.online'
const DEFAULT_TIMEOUT_MS = 15000
const FEEDBACK_KIND_LABEL = '功能建议'
const EXPORT_FILENAME_RE = /^xycg-account-export-\d{4}-\d{2}-\d{2}\.json$/u

const USAGE = [
  'xycg-vue 真实浏览器端到端（E2E）冒烟测试（Node 22+ / playwright-core / 本机 Edge 或 Chrome）',
  '',
  '用法：',
  '  node scripts/e2e/smoke.mjs [选项]',
  '  npm run e2e -- [选项]',
  '',
  '选项（优先级：命令行 > 环境变量 > 默认值）：',
  '  --base-url <url>            站点根地址；环境变量 BASE_URL，默认 https://xycg.online',
  '  --timeout <ms>              单步等待/操作超时（1000-300000）；环境变量 TIMEOUT，默认 15000',
  '  --credentials-file <path>   从本地 .env 文件读取 ADMIN_USERNAME / ADMIN_PASSWORD',
  '                              （也接受 E2E_ADMIN_USERNAME / E2E_ADMIN_PASSWORD）。',
  '                              不传时只读环境变量 E2E_ADMIN_USERNAME / E2E_ADMIN_PASSWORD；',
  '                              两者都没有时只跑公共检查并 SKIP 管理员用例（退出码 0）。',
  '  --executable-path <path>    Edge/Chrome 可执行文件路径；环境变量 E2E_BROWSER_PATH。',
  '                              默认依次探测本机 Edge、Chrome，最后尝试 Playwright 自带 Chromium。',
  '  --headed                    有界面运行（默认 headless；无论哪种模式都使用独立临时 profile）。',
  '  --headless                  强制 headless（默认；等价于 HEADLESS=true）。',
  '  --keep-profile              结束后保留临时 profile / 下载目录供排查（默认自动删除）。',
  '  --screenshots-dir <path>    把关键页面截图保存到该目录并保留（默认存系统临时目录，结束自动删除）。',
  '  -h, --help                  显示本帮助。',
  '',
  '覆盖范围：',
  '  公共（无凭据也执行）：/home 渲染与未捕获 JS 报错；从首页页脚点击“隐私政策”跳转并检查 /privacy、/terms 正文；',
  '                       /feedback 表单类型/内容/联系方式控件与字数提示（无凭据只检查不提交）；/login 表单可交互（不提交）。',
  '  管理员（有凭据才执行）：/admin/login 真实登录 → 左侧菜单进入 意见反馈 / 评论审核 / 操作审计 / 登录安全',
  '                       → 公开 /feedback 提交一条唯一测试反馈，在 /admin/feedback 确认后经管理员 API 删除并复查',
  '                       → /me 检查“云端同步”“数据导出与账号注销”，点击“导出账号数据”验证下载文件名',
  '                       → 通过 UI 退出登录并确认会话失效。',
  '',
  '安全约定：',
  '  * 管理员密码只从环境变量或 --credentials-file 读取，不写入脚本/日志/仓库；输出中的密码会被替换为 ***。',
  '  * 不回显管理员账号；不启用 2FA（不点击“生成密钥”）、不注销账号、不删除云端数据、不修改其它生产数据。',
  '  * 管理员开启两步验证（登录返回 need2fa）或被登录限流（HTTP 429）时安全 SKIP，不重试、不绕过。',
  '',
  '退出码：0 = 无 FAIL（允许 SKIP）；1 = 有 FAIL；2 = 参数/配置错误。',
  '详细说明：docs/ops/E2E.md',
].join('\n')

class ConfigError extends Error {}
class CheckFailure extends Error {}

// 运行期把密码加入 secrets，所有输出（含异常摘要）都会经过 redact()。
let secrets = []

function say(line = '') {
  process.stdout.write(`${redact(String(line))}\n`)
}

function redact(text) {
  let out = String(text ?? '')
  for (const secret of secrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join('***')
  }
  return out
}

function describeError(error, maxLength = 420) {
  const message = error && error.message ? String(error.message) : String(error ?? '未知错误')
  const joined = message
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' | ')
  return joined.length > maxLength ? `${joined.slice(0, maxLength)}…` : joined
}

function normalizeBaseUrl(value) {
  const text = String(value ?? '').trim()
  let url
  try {
    url = new URL(text)
  } catch {
    throw new ConfigError(`BASE_URL 不是合法 URL：${JSON.stringify(text)}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConfigError(`BASE_URL 只支持 http/https：${url.protocol}`)
  }
  if (url.search || url.hash) throw new ConfigError('BASE_URL 不能带查询参数或锚点')
  return url.href.replace(/\/+$/u, '')
}

function parseTimeout(value) {
  const text = String(value ?? '').trim()
  if (!/^\d+$/u.test(text)) throw new ConfigError(`TIMEOUT 必须是整数毫秒，当前值：${JSON.stringify(value)}`)
  const ms = Number(text)
  if (ms < 1000 || ms > 300000) throw new ConfigError(`TIMEOUT 需在 1000-300000 之间，当前值：${ms}`)
  return ms
}

/** 解析 .env 文本：KEY=VALUE，忽略空行与 # 注释，支持 export 前缀与成对引号；不做变量展开。 */
function parseEnvText(text) {
  const out = {}
  const source = String(text ?? '').replace(/^\uFEFF/u, '')
  for (const rawLine of source.split(/\r?\n/u)) {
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
          .replace(/\\n/gu, '\n')
          .replace(/\\r/gu, '\r')
          .replace(/\\t/gu, '\t')
          .replace(/\\"/gu, '"')
          .replace(/\\\\/gu, '\\')
      }
    }
    if (key) out[key] = value
  }
  return out
}

function detectBrowserPath() {
  const candidates = []
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const local = process.env.LOCALAPPDATA || ''
    candidates.push(path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    candidates.push(path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    if (local) candidates.push(path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    candidates.push(path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    candidates.push(path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    if (local) candidates.push(path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'))
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    )
  } else {
    candidates.push(
      '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    )
  }
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch {
      /* 忽略无法访问的候选路径 */
    }
  }
  return ''
}

function parseOptions(argv, env) {
  const opts = {
    baseUrl: env.BASE_URL || DEFAULT_BASE_URL,
    timeout: env.TIMEOUT || String(DEFAULT_TIMEOUT_MS),
    headless: true,
    credentialsFile: '',
    executablePath: env.E2E_BROWSER_PATH || '',
    keepProfile: false,
    screenshotsDir: '',
    help: false,
  }
  if (env.HEADLESS !== undefined && String(env.HEADLESS).trim() !== '') {
    opts.headless = !/^(0|false|no|off)$/iu.test(String(env.HEADLESS).trim())
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--') continue
    let name = token
    let inline
    const eq = token.indexOf('=')
    if (eq > 0 && token.startsWith('--')) {
      name = token.slice(0, eq)
      inline = token.slice(eq + 1)
    }
    const readValue = () => {
      if (inline !== undefined) return inline
      i += 1
      if (i >= argv.length) throw new ConfigError(`参数 ${name} 缺少取值`)
      return argv[i]
    }
    switch (name) {
      case '--base-url':
        opts.baseUrl = readValue()
        break
      case '--timeout':
        opts.timeout = readValue()
        break
      case '--credentials-file':
        opts.credentialsFile = readValue()
        break
      case '--executable-path':
        opts.executablePath = readValue()
        break
      case '--screenshots-dir':
        opts.screenshotsDir = readValue()
        break
      case '--headed':
        opts.headless = false
        break
      case '--headless':
        opts.headless = true
        break
      case '--keep-profile':
        opts.keepProfile = true
        break
      case '-h':
      case '--help':
        opts.help = true
        break
      default:
        throw new ConfigError(`未知参数：${token}`)
    }
  }
  return {
    ...opts,
    baseUrl: normalizeBaseUrl(opts.baseUrl),
    timeoutMs: parseTimeout(opts.timeout),
    credentialsFile: opts.credentialsFile ? path.resolve(opts.credentialsFile) : '',
    executablePath: opts.executablePath ? path.resolve(opts.executablePath) : '',
    screenshotsDir: opts.screenshotsDir ? path.resolve(opts.screenshotsDir) : '',
  }
}

function resolveCredentials(opts, env) {
  if (opts.credentialsFile) {
    let text
    try {
      text = fs.readFileSync(opts.credentialsFile, 'utf8')
    } catch (error) {
      const reason = error && error.code ? String(error.code) : '读取失败'
      throw new ConfigError(`无法读取凭据文件 ${opts.credentialsFile}（${reason}）`)
    }
    const vars = parseEnvText(text)
    const username = String(vars.ADMIN_USERNAME || vars.E2E_ADMIN_USERNAME || '').trim()
    const password = String(vars.ADMIN_PASSWORD || vars.E2E_ADMIN_PASSWORD || '')
    if (!username || !password) {
      throw new ConfigError('凭据文件缺少 ADMIN_USERNAME / ADMIN_PASSWORD（或 E2E_ADMIN_USERNAME / E2E_ADMIN_PASSWORD）')
    }
    return { provided: true, username, password, source: '--credentials-file' }
  }
  const username = String(env.E2E_ADMIN_USERNAME || '').trim()
  const password = String(env.E2E_ADMIN_PASSWORD || '')
  if (!username && !password) return { provided: false, username: '', password: '', source: '' }
  if (!username || !password) {
    throw new ConfigError('管理员凭据不完整：需要同时设置 E2E_ADMIN_USERNAME 和 E2E_ADMIN_PASSWORD')
  }
  return { provided: true, username, password, source: '环境变量 E2E_ADMIN_*' }
}

async function main() {
  let opts
  try {
    opts = parseOptions(process.argv.slice(2), process.env)
  } catch (error) {
    say(`[配置错误] ${error.message}`)
    say('使用 node scripts/e2e/smoke.mjs --help 查看用法。')
    return 2
  }
  if (opts.help) {
    say(USAGE)
    return 0
  }

  let creds
  try {
    if (opts.executablePath && !fs.existsSync(opts.executablePath)) {
      throw new ConfigError(`浏览器可执行文件不存在：${opts.executablePath}`)
    }
    creds = resolveCredentials(opts, process.env)
  } catch (error) {
    say(`[配置错误] ${error.message}`)
    say('使用 node scripts/e2e/smoke.mjs --help 查看用法。')
    return 2
  }
  secrets = creds.provided ? [creds.password] : []

  const base = opts.baseUrl
  const timeoutMs = opts.timeoutMs
  const headless = opts.headless
  const startedAt = Date.now()

  // ---------- 结果记录 ----------
  const results = []
  let printed = 0

  function record(status, id, detail = '') {
    results.push({ status, id, detail })
    say(`[${status}] ${id}${detail ? ` — ${detail}` : ''}`)
  }

  /** 执行一个检查：返回字符串 = PASS 说明；返回 { skip } = SKIP；抛错 = FAIL。 */
  async function check(id, fn) {
    try {
      const detail = await fn()
      if (detail && typeof detail === 'object' && detail.skip) {
        record('SKIP', id, detail.skip)
        return 'skip'
      }
      record('PASS', id, detail ? String(detail) : '')
      return 'pass'
    } catch (error) {
      record('FAIL', id, describeError(error))
      return 'fail'
    }
  }

  function assert(condition, message) {
    if (!condition) throw new CheckFailure(message)
  }

  function fail(message) {
    throw new CheckFailure(message)
  }

  function norm(text) {
    return String(text ?? '')
      .replace(/\s+/gu, ' ')
      .trim()
  }

  say('xycg-vue 真实浏览器 E2E 冒烟测试')
  say(
    `站点：${base}    超时：${timeoutMs}ms    模式：${headless ? 'headless' : 'headed'}    管理员用例：${
      creds.provided ? `启用（凭据来源：${creds.source}，账号信息已隐藏）` : '跳过（未提供凭据）'
    }`,
  )
  say('')

  // ---------- 临时目录 ----------
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xycg-e2e-'))
  const profileDir = path.join(tempRoot, 'profile')
  const downloadsDir = path.join(tempRoot, 'downloads')
  fs.mkdirSync(profileDir, { recursive: true })
  fs.mkdirSync(downloadsDir, { recursive: true })
  let shotDir = path.join(tempRoot, 'screenshots')
  let customShotDir = false
  try {
    if (opts.screenshotsDir) {
      fs.mkdirSync(opts.screenshotsDir, { recursive: true })
      shotDir = opts.screenshotsDir
      customShotDir = true
    } else {
      fs.mkdirSync(shotDir, { recursive: true })
    }
  } catch (error) {
    say(`[配置错误] 无法创建截图目录：${describeError(error, 160)}`)
    return 2
  }

  // ---------- 浏览器状态 ----------
  let context = null
  let page = null
  let screenshotErrors = []
  const shots = []
  const pageErrors = []
  const cloudWrites = []
  let phase = 'boot'
  let loggedIn = false
  // 测试反馈清理状态：{ id, content } 非空表示「可能已写入生产、尚未确认删除」。
  let feedbackPending = null
  let feedbackContent = ''
  let feedbackState = 'none'

  const executablePath = opts.executablePath || detectBrowserPath()
  const launchLabel = executablePath ? path.basename(executablePath) : 'Playwright 默认 Chromium'

  // ---------- 页面工具（依赖 page / context） ----------
  async function screenshot(name) {
    try {
      if (!page) return
      const file = path.join(shotDir, `${name}.png`)
      await page.screenshot({ path: file, fullPage: false, timeout: timeoutMs })
      const size = fs.statSync(file).size
      if (size > 0) shots.push({ name: `${name}.png`, size })
    } catch (error) {
      screenshotErrors.push(`${name}: ${describeError(error, 120)}`)
    }
  }

  async function mustSee(locator, label) {
    try {
      await locator.first().waitFor({ state: 'visible', timeout: timeoutMs })
    } catch {
      fail(`未在页面上找到${label}`)
    }
  }

  async function safeGoto(urlPath) {
    const target = urlPath.startsWith('http') ? urlPath : `${base}${urlPath}`
    let resp
    try {
      resp = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
    } catch (error) {
      fail(`打开 ${urlPath} 失败：${describeError(error, 240)}`)
    }
    if (resp && resp.status() >= 400) fail(`打开 ${urlPath} 返回 HTTP ${resp.status()}`)
    return resp
  }

  async function waitPath(pathname) {
    try {
      await page.waitForURL((url) => url.pathname === pathname, { timeout: timeoutMs })
    } catch {
      let current
      try {
        current = new URL(page.url()).pathname
      } catch {
        current = page.url()
      }
      fail(`未按预期跳转到 ${pathname}（当前 ${current}）`)
    }
  }

  function waitResp(pathname, method, timeoutOverride) {
    return page
      .waitForResponse(
        (resp) => {
          try {
            return new URL(resp.url()).pathname === pathname && resp.request().method() === method
          } catch {
            return false
          }
        },
        { timeout: timeoutOverride || timeoutMs },
      )
      .catch(() => null)
  }

  function safeMessage(data) {
    if (!data || typeof data !== 'object') return ''
    const value = data.message || data.error
    return value ? String(value).slice(0, 200) : ''
  }

  function apiHeaders(refererPath = '/admin/feedback') {
    return { Accept: 'application/json', Origin: base, Referer: `${base}${refererPath}` }
  }

  // ---------- 管理员 API（复用浏览器 context 的 cookie；仅用于清理测试反馈 / 复查会话） ----------
  async function listFeedbackFromApi(limit = 100) {
    const resp = await context.request.get(`${base}/api/feedback/admin?status=all&limit=${limit}&offset=0`, {
      headers: apiHeaders(),
      timeout: timeoutMs,
      failOnStatusCode: false,
    })
    if (resp.status() !== 200) return { ok: false, status: resp.status(), items: [] }
    let data
    try {
      data = await resp.json()
    } catch {
      data = null
    }
    return {
      ok: true,
      status: 200,
      items: data && Array.isArray(data.items) ? data.items : [],
      total: data ? Number(data.total) || 0 : 0,
    }
  }

  /**
   * 删除本次测试反馈并复查后台列表。
   * 即便没拿到编号，也会按唯一内容在最新的后台列表中查找后删除，避免残留。
   */
  async function deletePendingFeedback(pending) {
    let id = pending && pending.id ? String(pending.id) : ''
    let initial
    if (!id) {
      initial = await listFeedbackFromApi(100)
      if (!initial.ok) return { ok: false, detail: `无法读取后台反馈列表（HTTP ${initial.status}）` }
      const hit = initial.items.find((item) => item.content === pending.content)
      id = hit ? String(hit.id) : ''
      if (!id) {
        const stillThere = initial.items.some((item) => item.content === pending.content)
        return stillThere
          ? { ok: false, detail: '后台列表仍存在同内容的测试反馈，但未能取得其编号' }
          : { ok: true, detail: '后台反馈列表中未发现本次测试反馈，无需删除（可能未成功写入）' }
      }
    }
    const del = await context.request.delete(`${base}/api/feedback/admin/${encodeURIComponent(id)}`, {
      headers: apiHeaders(),
      timeout: timeoutMs,
      failOnStatusCode: false,
    })
    let delData
    try {
      delData = await del.json()
    } catch {
      delData = null
    }
    if (del.status() !== 200 && del.status() !== 404) {
      const msg = safeMessage(delData)
      return {
        ok: false,
        id,
        detail: `管理员 API 删除测试反馈失败（HTTP ${del.status()}${msg ? `：${msg}` : ''}）`,
      }
    }
    const after = await listFeedbackFromApi(100)
    if (!after.ok) {
      return { ok: false, id, detail: `删除请求已发送（HTTP ${del.status()}），但复查后台列表失败（HTTP ${after.status}）` }
    }
    const stillThere = after.items.some(
      (item) => (item.id && String(item.id) === String(id)) || item.content === pending.content,
    )
    if (stillThere) {
      return { ok: false, id, detail: `管理员 API 返回 HTTP ${del.status()}，但后台列表仍能查到该测试反馈（编号 ${id}）` }
    }
    return {
      ok: true,
      id,
      detail: `已通过管理员 API 删除测试反馈（编号 ${id}，HTTP ${del.status()}），复查后台列表已不存在`,
    }
  }

  // ---------- 启动浏览器 ----------
  try {
    const launchOptions = {
      headless,
      viewport: { width: 1440, height: 1000 },
      locale: 'zh-CN',
      acceptDownloads: true,
      downloadsPath: downloadsDir,
      args: [
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-mode',
        '--disable-features=msEdgeFirstRunExperience,msEdgeSidebarV2',
      ],
    }
    if (executablePath) launchOptions.executablePath = executablePath
    context = await chromium.launchPersistentContext(profileDir, launchOptions)
    context.setDefaultTimeout(timeoutMs)
    context.setDefaultNavigationTimeout(timeoutMs)
    page = context.pages()[0] || (await context.newPage())
  } catch (error) {
    record(
      'FAIL',
      'browser/launch',
      `无法启动真实浏览器（${launchLabel}）：${describeError(error, 320)}。可安装 Edge/Chrome，或用 --executable-path / E2E_BROWSER_PATH 指定浏览器路径；也可运行 npx playwright-core install chromium 后重试。`,
    )
    // 无浏览器时不继续；仍走统一收尾与摘要
  }

  if (context && page) {
    let browserVersion = ''
    try {
      const browser = context.browser()
      if (browser) browserVersion = browser.version()
    } catch {
      browserVersion = ''
    }
    if (!browserVersion) {
      try {
        const cdp = await context.newCDPSession(page)
        const version = await cdp.send('Browser.getVersion')
        browserVersion = String(version.product || '')
      } catch {
        browserVersion = ''
      }
    }
    record(
      'PASS',
      'browser/launch',
      `真实启动 ${launchLabel}${browserVersion ? `（${browserVersion}）` : ''} · ${headless ? 'headless' : 'headed'} · 独立临时 profile`,
    )

    page.on('pageerror', (error) => {
      const message = String(error && error.message ? error.message : error)
        .split(/\r?\n/u)[0]
        .slice(0, 240)
      pageErrors.push({ phase, message })
    })

    page.on('request', (request) => {
      try {
        const url = new URL(request.url())
        if (url.origin !== new URL(base).origin) return
        const method = request.method()
        if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return
        const p = url.pathname
        if (
          p.startsWith('/api/user-data') ||
          p.startsWith('/api/account/delete') ||
          p.startsWith('/api/auth/2fa') ||
          p.startsWith('/api/auth/password') ||
          p.startsWith('/api/auth/admin/')
        ) {
          cloudWrites.push(`${method} ${p}`)
        }
      } catch {
        /* 忽略无法解析的请求地址 */
      }
    })

    // ================= 公共流程（无凭据也执行） =================
    phase = 'home'
    await check('public/home', async () => {
      const errStart = pageErrors.length
      await safeGoto('/home')
      await page.waitForFunction(
        () => {
          const app = document.querySelector('#app')
          return Boolean(app && app.children.length > 0)
        },
        null,
        { timeout: timeoutMs },
      )
      await mustSee(page.locator('h1', { hasText: '校园的事' }).first(), '首页主标题')
      const info = await page.evaluate(() => {
        const app = document.querySelector('#app')
        const h1 = document.querySelector('h1')
        const brand = document.querySelector('.brand b') || document.querySelector('.brand')
        return {
          title: document.title,
          mounted: Boolean(app && app.children.length > 0),
          text: app ? app.innerText || '' : '',
          h1: h1 ? h1.innerText || '' : '',
          brand: brand ? brand.textContent || '' : '',
        }
      })
      assert(info.mounted, '#app 未渲染任何内容')
      assert(String(info.title).includes('数科云栖'), `document.title 缺少品牌名：「${info.title}」`)
      const brand = norm(info.brand)
      assert(brand.includes('数科云栖'), `页头品牌文字异常：「${brand.slice(0, 40)}」`)
      const h1 = norm(info.h1)
      assert(h1.includes('校园的事') && h1.includes('一页查完'), `首页主标题异常：「${h1.slice(0, 60)}」`)
      assert(norm(info.text).length > 200, '首页 #app 渲染文本过少，可能未完整渲染')
      // 给异步 chunk / 接口回调留出暴露未捕获异常的时间
      await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 5000) }).catch(() => {})
      await page.waitForTimeout(300)
      const errors = pageErrors.slice(errStart)
      assert(errors.length === 0, `首页出现 ${errors.length} 个未捕获 JS 报错：${errors.slice(0, 3).map((e) => e.message).join(' | ')}`)
      await screenshot('01-home')
      return `#app 已渲染，品牌“${brand}” / 主标题“${h1}”，未捕获 JS 报错 0 个`
    })

    phase = 'privacy'
    await check('public/privacy-footer', async () => {
      const link = page.locator('footer a', { hasText: '隐私政策' }).first()
      await mustSee(link, '页脚“隐私政策”链接')
      await link.click({ timeout: timeoutMs })
      await waitPath('/privacy')
      await mustSee(page.locator('h1', { hasText: '隐私政策' }).first(), '隐私政策标题')
      const h1 = norm(await page.locator('h1', { hasText: '隐私政策' }).first().innerText())
      assert(h1.includes('数科云栖校园隐私政策'), `隐私政策标题异常：「${h1}」`)
      await mustSee(page.locator('.legal-page h2').first(), '隐私政策正文小节')
      const text = norm(await page.locator('.legal-page').first().innerText())
      assert(text.length > 800, `隐私政策正文过短（${text.length} 字）`)
      assert(text.includes('适用范围与运营者') && text.includes('我们收集哪些信息'), '隐私政策正文缺少关键小节')
      await screenshot('02-privacy')
      return `从首页页脚点击“隐私政策”跳转到 /privacy，标题“${h1}”与正文（${text.length} 字）已渲染`
    })

    phase = 'terms'
    await check('public/terms', async () => {
      const tab = page.locator('.legal-tabs a', { hasText: '用户协议' }).first()
      if ((await tab.count()) > 0) {
        await tab.click({ timeout: timeoutMs })
      } else {
        await safeGoto('/terms')
      }
      await waitPath('/terms')
      await mustSee(page.locator('h1', { hasText: '用户协议' }).first(), '用户协议标题')
      const h1 = norm(await page.locator('h1', { hasText: '用户协议' }).first().innerText())
      assert(h1.includes('数科云栖校园用户协议'), `用户协议标题异常：「${h1}」`)
      await mustSee(page.locator('.legal-page h2').first(), '用户协议正文小节')
      const text = norm(await page.locator('.legal-page').first().innerText())
      assert(text.length > 800, `用户协议正文过短（${text.length} 字）`)
      assert(text.includes('服务说明') && text.includes('账号注册、登录与安全'), '用户协议正文缺少关键小节')
      await screenshot('03-terms')
      return `进入 /terms，标题“${h1}”与正文（${text.length} 字）已渲染`
    })

    phase = 'feedback-ui'
    await check('public/feedback-ui', async () => {
      const footerLink = page.locator('footer a', { hasText: '意见反馈' }).first()
      if ((await footerLink.count()) > 0) {
        await footerLink.click({ timeout: timeoutMs })
      } else {
        await safeGoto('/feedback')
      }
      await waitPath('/feedback')
      await mustSee(page.locator('h1', { hasText: '意见反馈' }).first(), '意见反馈标题')
      await mustSee(page.locator('.fb-form'), '反馈表单')
      const kinds = await page.locator('.fb-kind b').allInnerTexts()
      const kindLabels = kinds.map((item) => norm(item))
      assert(kindLabels.length === 4, `反馈类型数量应为 4，实际 ${kindLabels.length}`)
      for (const label of ['功能问题', '内容纠错', '功能建议', '其他']) {
        assert(kindLabels.includes(label), `缺少反馈类型「${label}」`)
      }
      const textarea = page.locator('#fb-content').first()
      const contact = page.locator('#fb-contact').first()
      await mustSee(textarea, '反馈内容输入框')
      await mustSee(contact, '联系方式输入框')
      assert(await textarea.isEnabled(), '反馈内容输入框不可用')
      assert(await contact.isEnabled(), '联系方式输入框不可用')
      const count0 = norm(await page.locator('#fb-content-count').first().innerText())
      assert(count0.includes('/ 2000'), `字数提示缺失：「${count0}」`)

      // 真实点击类型按钮、真实输入再清空：验证控件可交互与字数提示，不提交。
      const contentKind = page.locator('.fb-kind', { hasText: '内容纠错' }).first()
      await contentKind.click({ timeout: timeoutMs })
      assert((await contentKind.getAttribute('aria-pressed')) === 'true', '点击“内容纠错”后未选中')
      await textarea.fill('E2E核对')
      const count5 = norm(await page.locator('#fb-content-count').first().innerText())
      assert(count5.includes('5 / 2000'), `输入 5 字后字数提示异常：「${count5}」`)
      await textarea.fill('abc')
      const count3 = norm(await page.locator('#fb-content-count').first().innerText())
      assert(count3.includes('3 / 2000') && count3.includes('至少 5 字'), `不足 5 字时提示异常：「${count3}」`)
      await textarea.fill('')
      const countCleared = norm(await page.locator('#fb-content-count').first().innerText())
      assert(countCleared.includes('0 / 2000'), `清空后字数提示异常：「${countCleared}」`)
      await contact.fill('e2e-check@example.invalid')
      assert((await contact.inputValue()) === 'e2e-check@example.invalid', '联系方式输入框无法输入')
      await contact.fill('')
      const submitBtn = page.locator('.fb-submit').first()
      await mustSee(submitBtn, '“提交反馈”按钮')
      assert(norm(await submitBtn.innerText()).includes('提交反馈'), '提交按钮文字异常')
      await screenshot('04-feedback')
      return `表单类型 4 个（${kindLabels.join('/')}）、内容/联系方式输入、字数提示（0 / 2000，不足 5 字会提示）均可交互；未提交`
    })

    phase = 'login-ui'
    await check('public/login-ui', async () => {
      await safeGoto('/login')
      await mustSee(page.locator('.auth-form'), '登录表单')
      await mustSee(page.locator('.auth-card h2', { hasText: '登录账号' }).first(), '“登录账号”标题')
      const username = page.locator('.auth-form input[name="username"]').first()
      const password = page.locator('.auth-form input[name="password"]').first()
      await mustSee(username, '用户名输入框')
      await mustSee(password, '密码输入框')
      assert(await username.isEnabled(), '用户名输入框不可用')
      assert(await password.isEnabled(), '密码输入框不可用')
      assert((await password.getAttribute('type')) === 'password', '密码输入框不是 password 类型')
      const probeUser = `e2e-probe-${Date.now()}`
      await username.fill(probeUser)
      assert((await username.inputValue()) === probeUser, '用户名输入框无法输入')
      await username.fill('')
      await password.fill('not-submitted')
      assert((await password.inputValue()) === 'not-submitted', '密码输入框无法输入')
      const eye = page.locator('.auth-form .auth-eye').first()
      await eye.click({ timeout: timeoutMs })
      assert((await password.getAttribute('type')) === 'text', '点击“显示”后密码框未切换为明文')
      await eye.click({ timeout: timeoutMs })
      assert((await password.getAttribute('type')) === 'password', '再次点击后密码框未恢复掩码')
      await password.fill('')
      const submitBtn = page.locator('.auth-form .auth-submit').first()
      await mustSee(submitBtn, '登录提交按钮')
      assert(await submitBtn.isEnabled(), '登录提交按钮不可用')
      await screenshot('05-login')
      return '登录表单（用户名/密码）真实输入与密码显隐切换可用；未点击提交、未发送登录请求'
    })

    // ================= 管理员流程（仅有凭据时执行） =================
    if (!creds.provided) {
      record(
        'SKIP',
        'admin/*',
        '未提供管理员凭据（E2E_ADMIN_USERNAME/E2E_ADMIN_PASSWORD 或 --credentials-file），跳过管理员登录、后台菜单、测试反馈、/me 导出与退出等全部用例',
      )
    } else {
      phase = 'admin-login'

      const cardAlertText = async () => {
        try {
          const alerts = page.locator('.admin-login-card .el-alert')
          const count = await alerts.count()
          for (let i = 0; i < count; i += 1) {
            if (await alerts.nth(i).isVisible()) return norm(await alerts.nth(i).innerText())
          }
        } catch {
          /* 页面可能正在跳转 */
        }
        return ''
      }

      async function adminLogin() {
        try {
          await safeGoto('/admin/login')
          await mustSee(page.locator('.admin-login-card'), '后台登录卡片')
          const title = norm(await page.locator('.admin-login-head h1, #admin-login-title').first().innerText())
          assert(title.includes('登录后台'), `后台登录页标题异常：「${title}」`)
          const userInput = page.locator('.admin-login-form input[autocomplete="username"]').first()
          const passInput = page.locator('.admin-login-form input[autocomplete="current-password"]').first()
          await mustSee(userInput, '后台用户名输入框')
          await mustSee(passInput, '后台密码输入框')
          await userInput.fill(creds.username)
          await passInput.fill(creds.password)
          assert((await userInput.inputValue()) === creds.username, '管理员用户名未成功填入')
          assert((await passInput.inputValue()) === creds.password, '管理员密码未成功填入')
          const respP = waitResp('/api/auth/login', 'POST')
          await page.locator('.admin-login-form button.login-submit').first().click({ timeout: timeoutMs })
          const resp = await respP
          if (!resp) {
            await page.waitForTimeout(300)
            const alertText = await cardAlertText()
            record('FAIL', 'admin/login', `点击登录后未观察到 /api/auth/login 响应${alertText ? `；页面提示：${alertText}` : ''}`)
            return 'fail'
          }
          const status = resp.status()
          let data
          try {
            data = await resp.json()
          } catch {
            data = null
          }
          if (status === 200 && data && data.need2fa === true) {
            record('SKIP', 'admin/login', '管理员账号已开启两步验证（need2fa）；不输入动态码、不绕过，跳过全部管理员用例')
            return 'need2fa'
          }
          if (status === 200 && data && data.user) {
            const deadline = Date.now() + timeoutMs
            let landed = false
            while (Date.now() < deadline) {
              if (new URL(page.url()).pathname === '/admin/dashboard') {
                landed = true
                break
              }
              const alertText = await cardAlertText()
              if (alertText) {
                record('FAIL', 'admin/login', `登录请求返回 200，但页面提示：${alertText}`)
                return 'fail'
              }
              await page.waitForTimeout(150)
            }
            if (!landed) {
              record('FAIL', 'admin/login', `登录请求返回 200，但 ${timeoutMs}ms 内未跳转到 /admin/dashboard`)
              return 'fail'
            }
            await mustSee(page.locator('.admin-main h1', { hasText: '后台概览' }).first(), '“后台概览”标题')
            await mustSee(page.locator('.admin-menu'), '后台左侧菜单')
            await screenshot('06-admin-dashboard')
            record('PASS', 'admin/login', `已真实输入用户名和密码并点击登录，跳转到 /admin/dashboard（角色 ${data.user.role}）`)
            return 'ok'
          }
          if (status === 429) {
            const retryAfter = resp.headers()['retry-after'] || ''
            record(
              'SKIP',
              'admin/login',
              `管理员登录被限流（HTTP 429${retryAfter ? `，retry-after=${retryAfter}s` : ''}）；不重试，跳过全部管理员用例`,
            )
            return 'ratelimited'
          }
          const serverMsg = safeMessage(data)
          record('FAIL', 'admin/login', `管理员登录失败（HTTP ${status}${serverMsg ? `：${serverMsg}` : ''}）；不重试`)
          return 'fail'
        } catch (error) {
          record('FAIL', 'admin/login', `后台登录流程失败：${describeError(error)}`)
          return 'fail'
        }
      }

      const loginState = await adminLogin()
      if (loginState !== 'ok') {
        record(
          'SKIP',
          'admin/*',
          loginState === 'need2fa'
            ? '管理员开启了两步验证（need2fa），按约定不绕过，跳过其余管理员用例'
            : loginState === 'ratelimited'
              ? '管理员登录被限流（HTTP 429），按约定不重试，跳过其余管理员用例'
              : '管理员登录未成功，跳过其余管理员用例',
        )
      } else {
        loggedIn = true
        phase = 'admin'

        async function clickAdminMenu(label, expectedPath, title) {
          const item = page.locator('.admin-menu .el-menu-item', { hasText: label }).first()
          await mustSee(item, `后台左侧菜单“${label}”`)
          await item.click({ timeout: timeoutMs })
          await waitPath(expectedPath)
          await mustSee(page.locator('.admin-main h1', { hasText: title }).first(), `“${title}”页面标题`)
        }

        // ---- 左侧菜单：意见反馈 ----
        await check('admin/menu-feedback', async () => {
          const listP = waitResp('/api/feedback/admin', 'GET')
          await clickAdminMenu('意见反馈', '/admin/feedback', '意见反馈')
          const resp = await listP
          assert(resp && resp.status() === 200, `反馈列表接口未返回 200（${resp ? resp.status() : '无响应'}）`)
          await mustSee(page.locator('.admin-feedback .fb-filters'), '反馈筛选栏')
          await mustSee(page.locator('.admin-feedback .fb-head button', { hasText: '刷新' }).first(), '反馈页“刷新”按钮')
          await mustSee(page.locator('.admin-feedback .el-table').first(), '反馈表格')
          const totalText = norm(await page.locator('.admin-feedback .fb-count-total').first().innerText())
          assert(/共 \d+ 条/u.test(totalText), `反馈总数文案异常：「${totalText}」`)
          await screenshot('07-admin-feedback')
          return `左侧菜单点击进入 /admin/feedback；标题、筛选栏、“${totalText}”、刷新按钮与表格已渲染`
        })

        // ---- 左侧菜单：评论审核 ----
        await check('admin/menu-comments', async () => {
          const listP = waitResp('/api/news/admin/comments', 'GET')
          await clickAdminMenu('评论审核', '/admin/comments', '评论审核')
          const resp = await listP
          assert(resp && resp.status() === 200, `评论列表接口未返回 200（${resp ? resp.status() : '无响应'}）`)
          await mustSee(page.locator('.comments-filters'), '评论筛选栏')
          await mustSee(page.locator('input[placeholder="按新闻 ID 筛选"]').first(), '“按新闻 ID 筛选”输入框')
          await mustSee(page.locator('.comments-filters button', { hasText: '查询' }).first(), '评论“查询”按钮')
          await mustSee(page.locator('.comments-tools button', { hasText: '刷新' }).first(), '评论“刷新”按钮')
          const filterText = norm(await page.locator('.comments-filters .filter-status').first().innerText())
          assert(filterText.includes('全部状态'), `评论状态筛选默认文案异常：「${filterText}」`)
          await screenshot('08-admin-comments')
          return '左侧菜单点击进入 /admin/comments；标题、状态筛选（全部状态）、新闻 ID 筛选、查询/刷新按钮已渲染'
        })

        // ---- 左侧菜单：操作审计 ----
        await check('admin/menu-audit', async () => {
          const listP = waitResp('/api/auth/admin/audit-logs', 'GET')
          await clickAdminMenu('操作审计', '/admin/audit', '操作审计')
          const resp = await listP
          assert(resp && resp.status() === 200, `审计日志接口未返回 200（${resp ? resp.status() : '无响应'}）`)
          await mustSee(page.locator('.audit-tools'), '审计筛选工具栏')
          await mustSee(page.locator('input[placeholder="操作人用户名 / 用户 ID"]').first(), '操作人筛选输入框')
          await mustSee(page.locator('.audit-tools button', { hasText: '查询' }).first(), '审计“查询”按钮')
          await mustSee(page.locator('.audit-tools button', { hasText: '刷新' }).first(), '审计“刷新”按钮')
          await mustSee(page.locator('.audit-card').first(), '审计结果区')
          await screenshot('09-admin-audit')
          return '左侧菜单点击进入 /admin/audit；标题、动作/操作人筛选、查询/刷新按钮与结果区已渲染'
        })

        // ---- 左侧菜单：登录安全（只看，不点“生成密钥”） ----
        await check('admin/menu-security', async () => {
          const statusP = waitResp('/api/auth/2fa/status', 'GET')
          await clickAdminMenu('登录安全', '/admin/security', '登录安全')
          const resp = await statusP
          assert(resp && resp.status() === 200, `两步验证状态接口未返回 200（${resp ? resp.status() : '无响应'}）`)
          await mustSee(page.locator('.security-status h2', { hasText: '两步验证状态' }).first(), '“两步验证状态”标题')
          const deadline = Date.now() + timeoutMs
          let statusText = ''
          while (Date.now() < deadline) {
            statusText = norm(await page.locator('.security-status').first().innerText())
            if (statusText && !statusText.includes('正在读取')) break
            await page.waitForTimeout(120)
          }
          assert(statusText.includes('未启用'), `两步验证状态应为未启用，实际：「${statusText.slice(0, 80)}」`)
          const genBtn = page.locator('.security-actions button', { hasText: '生成密钥' }).first()
          await mustSee(genBtn, '“生成密钥”按钮（只检查存在，不点击）')
          assert((await page.locator('.setup-panel').count()) === 0, '密钥设置面板不应在未点击时出现')
          await screenshot('10-admin-security')
          return '左侧菜单点击进入 /admin/security；状态显示「未启用」，“生成密钥”按钮存在但未点击，未改变安全设置'
        })

        // ---- 提交测试反馈 → 后台确认 → 管理员 API 清理 → 刷新复查 ----
        async function submitFeedback() {
          return check('admin/feedback-submit', async () => {
            const homeItem = page.locator('.admin-menu .el-menu-item', { hasText: '返回前台' }).first()
            await mustSee(homeItem, '后台左侧菜单“返回前台”')
            await homeItem.click({ timeout: timeoutMs })
            await waitPath('/home')
            await mustSee(page.locator('h1', { hasText: '校园的事' }).first(), '首页主标题')
            const footerLink = page.locator('footer a', { hasText: '意见反馈' }).first()
            await mustSee(footerLink, '页脚“意见反馈”链接')
            await footerLink.click({ timeout: timeoutMs })
            await waitPath('/feedback')
            await mustSee(page.locator('.fb-form'), '反馈表单')
            const accountText = norm(await page.locator('.fb-account').first().innerText())
            assert(accountText.includes('当前已登录'), `反馈页未显示已登录状态：「${accountText.slice(0, 50)}」`)
            const kindBtn = page.locator('.fb-kind', { hasText: FEEDBACK_KIND_LABEL }).first()
            await kindBtn.click({ timeout: timeoutMs })
            assert((await kindBtn.getAttribute('aria-pressed')) === 'true', `点击“${FEEDBACK_KIND_LABEL}”后未选中`)
            feedbackContent = `E2E 浏览器测试 ${new Date().toISOString()}（自动清理）`
            const contentInput = page.locator('#fb-content').first()
            await contentInput.fill(feedbackContent)
            const countText = norm(await page.locator('#fb-content-count').first().innerText())
            assert(countText.includes(`${feedbackContent.length} / 2000`), `字数提示未随输入更新：「${countText}」`)
            // 点击前先登记待清理项：即使后续超时/失败，finally 也会按唯一内容找到并删除。
            feedbackPending = { id: '', content: feedbackContent }
            const respP = waitResp('/api/feedback', 'POST')
            await page.locator('.fb-submit').first().click({ timeout: timeoutMs })
            const resp = await respP
            if (!resp) {
              await page.waitForTimeout(300)
              const errText = norm(await page.locator('.fb-error').first().innerText().catch(() => ''))
              fail(`点击“提交反馈”后未观察到 /api/feedback 响应${errText ? `；页面提示：${errText}` : ''}`)
            }
            const status = resp.status()
            let data
            try {
              data = await resp.json()
            } catch {
              data = null
            }
            if (status === 429) {
              // 未创建成功：撤销待清理登记，按跳过处理（不重试）。
              feedbackPending = null
              feedbackState = 'skipped'
              return { skip: `反馈提交被限流（HTTP 429${safeMessage(data) ? `：${safeMessage(data)}` : ''}）；未重试，后续反馈清理用例跳过` }
            }
            assert(status === 201 || status === 200, `反馈提交失败（HTTP ${status}${safeMessage(data) ? `：${safeMessage(data)}` : ''}）`)
            assert(data && data.ok === true, '反馈提交响应缺少 ok:true')
            const id = data && typeof data.id === 'string' ? data.id : ''
            assert(id.length > 0, '反馈提交响应缺少反馈编号 id')
            feedbackPending.id = id
            await mustSee(page.locator('.fb-success'), '“反馈已提交”成功区')
            const successText = norm(await page.locator('.fb-success').first().innerText())
            assert(successText.includes('反馈已提交'), `成功提示异常：「${successText.slice(0, 60)}」`)
            const shownId = norm(await page.locator('.fb-success-id code').first().innerText())
            assert(shownId === id, `页面显示的反馈编号（${shownId}）与接口返回（${id}）不一致`)
            feedbackState = 'created'
            await screenshot('11-feedback-success')
            return `以管理员登录态在 /feedback 提交唯一测试反馈（编号 ${id}，类型 ${FEEDBACK_KIND_LABEL}），成功提示、编号与字数提示已显示`
          })
        }

        const submitOutcome = await submitFeedback()
        if (submitOutcome !== 'pass') {
          record('SKIP', 'admin/feedback-admin-visible', '未成功创建测试反馈，跳过后台确认与清理复查')
          record('SKIP', 'admin/feedback-cleanup', '未成功创建测试反馈，无需清理')
          record('SKIP', 'admin/feedback-cleanup-verified', '未成功创建测试反馈，跳过刷新复查')
        } else {
          const visibleOutcome = await check('admin/feedback-admin-visible', async () => {
            phase = 'admin-feedback'
            const listP = waitResp('/api/feedback/admin', 'GET')
            await safeGoto('/admin/feedback')
            const resp = await listP
            assert(resp && resp.status() === 200, `后台反馈列表接口未返回 200（${resp ? resp.status() : '无响应'}；可能被重定向到登录页）`)
            let data
            try {
              data = await resp.json()
            } catch {
              data = null
            }
            const items = data && Array.isArray(data.items) ? data.items : []
            const hit = items.find(
              (item) => String(item.id) === String(feedbackPending.id) || item.content === feedbackPending.content,
            )
            assert(Boolean(hit), `后台反馈列表第一页（最新 20 条，共 ${data ? data.total : '?'} 条）未找到刚提交的测试反馈`)
            if (hit && hit.id) feedbackPending.id = String(hit.id)
            await mustSee(page.locator('.admin-main h1', { hasText: '意见反馈' }).first(), '意见反馈标题')
            await mustSee(
              page.locator('.admin-feedback .fb-content').filter({ hasText: feedbackContent }).first(),
              '后台反馈表中刚提交的内容',
            )
            await screenshot('12-admin-feedback-test-item')
            return `在 /admin/feedback 的列表接口与表格中均找到刚提交的测试反馈（编号 ${feedbackPending.id}）`
          })

          let cleanupOk = false
          await check('admin/feedback-cleanup', async () => {
            const outcome = await deletePendingFeedback(feedbackPending)
            if (!outcome.ok) fail(outcome.detail)
            cleanupOk = true
            feedbackPending = null
            feedbackState = 'cleaned'
            return outcome.detail
          })

          if (cleanupOk && visibleOutcome === 'pass') {
            await check('admin/feedback-cleanup-verified', async () => {
              const listP = waitResp('/api/feedback/admin', 'GET')
              const refreshBtn = page.locator('.admin-feedback .fb-head button', { hasText: '刷新' }).first()
              await mustSee(refreshBtn, '反馈页“刷新”按钮')
              await refreshBtn.click({ timeout: timeoutMs })
              const resp = await listP
              assert(resp && resp.status() === 200, `点击“刷新”后反馈列表接口未返回 200（${resp ? resp.status() : '无响应'}）`)
              await page.waitForTimeout(400)
              const still = await page.locator('.admin-feedback .fb-content').filter({ hasText: feedbackContent }).count()
              assert(still === 0, '点击“刷新”后页面上仍能看到测试反馈内容')
              return '已点击“刷新”重新加载反馈列表，页面与接口均不再出现该测试反馈'
            })
          } else {
            record('SKIP', 'admin/feedback-cleanup-verified', '测试反馈未在本轮确认删除或后台列表未确认，跳过刷新复查（finally 会再次尝试清理）')
          }
        }

        // ---- /me：云端同步面板、数据导出与账号注销区、导出下载（只读，不改云端数据） ----
        async function mePanels() {
          return check('me/cloud-and-export-panels', async () => {
            phase = 'me'
            await safeGoto('/me')
            await mustSee(page.locator('h1', { hasText: '我的' }).first(), '“我的”页面标题')
            await mustSee(page.locator('.cloud-panel'), '“云端同步”面板')
            await mustSee(page.locator('.account-self'), '“数据导出与账号注销”区')
            const cloudTitle = norm(await page.locator('.cloud-panel h3').first().innerText())
            const selfTitle = norm(await page.locator('.account-self h3').first().innerText())
            assert(cloudTitle.includes('云端同步'), `云端同步面板标题异常：「${cloudTitle}」`)
            assert(selfTitle.includes('数据导出与账号注销'), `数据导出区标题异常：「${selfTitle}」`)
            // 只观察状态徽标，不点击任何同步/恢复/删除按钮
            let badge = ''
            const deadline = Date.now() + timeoutMs
            while (Date.now() < deadline) {
              badge = norm(await page.locator('.cloud-panel .cloud-badge').first().innerText().catch(() => ''))
              if (/已同步|云端为空|同步失败/u.test(badge)) break
              await page.waitForTimeout(150)
            }
            const confirmCount = await page.locator('.account-self button', { hasText: '确认注销账号' }).count()
            assert(confirmCount === 0, '注销确认区意外处于展开状态（不应展开）')
            // 管理员账号按产品设计不支持自助注销（只显示说明文字）；普通用户才渲染“注销账号”按钮。
            const accountSelfText = norm(await page.locator('.account-self').first().innerText())
            assert(accountSelfText.includes('注销账号'), '数据导出区缺少“注销账号”说明')
            let deleteNote
            if ((await page.locator('.account-self button', { hasText: '注销账号' }).count()) > 0) {
              await mustSee(page.locator('.account-self button', { hasText: '注销账号' }).first(), '“注销账号”按钮')
              deleteNote = '“注销账号”按钮存在但未点击'
            } else {
              assert(
                accountSelfText.includes('不支持自助注销'),
                `注销区既没有注销按钮，也没有“不支持自助注销”的说明：「${accountSelfText.slice(0, 80)}」`,
              )
              deleteNote = '管理员账号不支持自助注销（无注销按钮/确认区）'
            }
            await mustSee(page.locator('.cloud-panel button', { hasText: '删除云端数据' }).first(), '“删除云端数据”按钮（只检查存在）')
            const exportBtn = page.locator('.account-self button', { hasText: '导出账号数据' }).first()
            await mustSee(exportBtn, '“导出账号数据”按钮')
            assert(await exportBtn.isEnabled(), '“导出账号数据”按钮不可用（云端账号服务可能未启用）')
            // 给“本地变更 → 1s 防抖自动上传”留出观察窗口；按设计这里不应产生任何写请求。
            await page.waitForTimeout(1400)
            await screenshot('13-me')
            return `已渲染“${cloudTitle}”（同步状态徽标：${badge || '未知'}）与“${selfTitle}”区；${deleteNote}；导出按钮可用；未点击同步/恢复/删除云端数据`
          })
        }

        async function meExport() {
          return check('me/export-download', async () => {
            phase = 'me'
            let btn = page.locator('.account-self button', { hasText: '导出账号数据' }).first()
            if ((await btn.count()) === 0 || !(await btn.isVisible().catch(() => false))) {
              await safeGoto('/me')
              await mustSee(page.locator('.account-self'), '“数据导出与账号注销”区')
              btn = page.locator('.account-self button', { hasText: '导出账号数据' }).first()
            }
            await mustSee(btn, '“导出账号数据”按钮')
            const respP = page
              .waitForResponse(
                (resp) => {
                  try {
                    return new URL(resp.url()).pathname === '/api/account/export' && resp.request().method() === 'GET'
                  } catch {
                    return false
                  }
                },
                { timeout: timeoutMs },
              )
              .catch(() => null)
            const downloadP = page.waitForEvent('download', { timeout: timeoutMs })
            await btn.click({ timeout: timeoutMs })
            // 导出属于敏感操作：点击后先弹“验证本人身份”弹层，输入当前登录密码完成验证才会真正发起导出。
            const stepupModal = page.locator('.stepup-modal').first()
            await mustSee(stepupModal, '本人验证弹层')
            const stepupPwd = stepupModal.locator('#stepup-password').first()
            await mustSee(stepupPwd, '本人验证密码输入框')
            await stepupPwd.fill(creds.password)
            await stepupModal.locator('.stepup-submit').first().click({ timeout: timeoutMs })
            const download = await downloadP
            const filename = download.suggestedFilename()
            let failure
            try {
              failure = await download.failure()
            } catch (error) {
              failure = describeError(error, 160)
            }
            assert(!failure, `账号数据下载失败：${failure}`)
            assert(EXPORT_FILENAME_RE.test(filename), `下载文件名不符合预期：「${filename}」`)
            const filePath = await download.path()
            assert(Boolean(filePath), '未取得下载文件路径')
            const size = fs.statSync(filePath).size
            assert(size > 0, '下载的账号数据文件为空')
            const resp = await respP
            assert(resp && resp.status() === 200, `账号导出接口未返回 200（${resp ? resp.status() : '未观察到响应'}）`)
            let ok
            let hasAccount = false
            try {
              const body = await resp.json()
              ok = Boolean(body && body.ok === true)
              hasAccount = Boolean(body && body.account && body.account.id)
            } catch {
              ok = false
            }
            assert(ok && hasAccount, '账号导出接口响应结构异常（缺少 ok/account.id）')
            return `点击“导出账号数据”→ 本人验证弹层输入登录密码验证通过 → 触发真实下载：${filename}（${size} 字节，GET /api/account/export 返回 200）；仅校验文件名与响应结构，未打印导出内容`
          })
        }

        await mePanels()
        await meExport()

        // ---- 只读守卫：确认整个管理员流程没有向云端数据 / 安全设置发起写请求 ----
        await check('admin/no-cloud-write', async () => {
          assert(
            cloudWrites.length === 0,
            `检测到非预期的云端/安全写请求：${[...new Set(cloudWrites)].slice(0, 5).join('、')}`,
          )
          return '未观察到对云同步数据、账号注销、密码或两步验证设置的写请求（导出仅 GET）'
        })

        // ---- 退出登录（优先 UI；失败时回退管理员 API） ----
        phase = 'logout'
        let uiLogoutDetail
        let uiLogoutOk = false
        try {
          await safeGoto('/admin/dashboard')
          await mustSee(page.locator('.admin-header-actions'), '后台顶栏操作区')
          const respP = waitResp('/api/auth/logout', 'POST')
          const exitBtn = page.locator('.admin-header-actions button', { hasText: '退出' }).first()
          await mustSee(exitBtn, '顶栏“退出”按钮')
          await exitBtn.click({ timeout: timeoutMs })
          const resp = await respP
          await waitPath('/admin/login')
          await mustSee(page.locator('.admin-login-card'), '后台登录页')
          if (!resp || resp.status() !== 200) {
            throw new CheckFailure(`退出请求未返回 200（${resp ? resp.status() : '未观察到响应'}）`)
          }
          uiLogoutOk = true
          uiLogoutDetail = '已点击后台顶栏“退出”，POST /api/auth/logout 返回 200 并跳转 /admin/login'
        } catch (error) {
          uiLogoutDetail = `UI 退出未完成：${describeError(error, 240)}`
        }
        if (uiLogoutOk) {
          loggedIn = false
          record('PASS', 'admin/logout', uiLogoutDetail)
        } else {
          let apiOk = false
          let apiDetail
          try {
            const resp = await context.request.post(`${base}/api/auth/logout`, {
              headers: apiHeaders('/admin/login'),
              timeout: timeoutMs,
              failOnStatusCode: false,
            })
            if (resp.status() !== 200) throw new CheckFailure(`HTTP ${resp.status()}`)
            apiOk = true
            apiDetail = '回退调用管理员 API 退出登录（HTTP 200）'
          } catch (error) {
            apiDetail = `API 回退退出也失败：${describeError(error, 180)}`
          }
          if (apiOk) {
            loggedIn = false
            record('PASS', 'admin/logout', `${uiLogoutDetail}；${apiDetail}`)
          } else {
            record('FAIL', 'admin/logout', `${uiLogoutDetail}；${apiDetail}`)
          }
        }

        await check('admin/logout-verified', async () => {
          const me = await context.request.get(`${base}/api/auth/me`, {
            headers: { Accept: 'application/json' },
            timeout: timeoutMs,
            failOnStatusCode: false,
          })
          assert(me.status() === 401, `退出后 /api/auth/me 仍返回 HTTP ${me.status()}（管理员会话可能仍有效）`)
          await safeGoto('/admin/dashboard')
          await waitPath('/admin/login')
          await mustSee(page.locator('.admin-login-card'), '后台登录页')
          return '退出后 /api/auth/me 返回 401，且访问 /admin/dashboard 被路由守卫重定向回 /admin/login'
        })
      }
    }

    // 非首页页面的 pageerror 只作提示，不计入失败（首页已在 public/home 严格断言 0 个）。
    const strayErrors = pageErrors.filter((item) => item.phase !== 'home')
    if (strayErrors.length > 0) {
      record(
        'WARN',
        'warn/pageerror',
        `${strayErrors.length} 个其它页面的未捕获 JS 报错：${strayErrors.slice(0, 3).map((e) => `[${e.phase}] ${e.message}`).join(' | ')}`,
      )
    }
  }

  // ================= 收尾：兜底清理 → 关闭浏览器 → 删除临时 profile → 摘要 =================
  try {
    if (context) {
      // 1) 最后兜底：若测试反馈仍可能残留，用管理员会话再删一次并复查（需要登录态，必须先于退出）。
      if (feedbackPending) {
        try {
          const outcome = await deletePendingFeedback(feedbackPending)
          if (outcome.ok) {
            record('PASS', 'cleanup/feedback-final', outcome.detail)
            feedbackPending = null
            if (feedbackState === 'created') feedbackState = 'cleaned'
          } else {
            record('FAIL', 'cleanup/feedback-final', outcome.detail)
          }
        } catch (error) {
          record('FAIL', 'cleanup/feedback-final', `兜底清理测试反馈时出错：${describeError(error)}`)
        }
      }
      // 2) 最后兜底：若仍处于登录态，通过管理员 API 退出并确认会话失效。
      if (loggedIn) {
        try {
          const resp = await context.request.post(`${base}/api/auth/logout`, {
            headers: apiHeaders('/admin/login'),
            timeout: timeoutMs,
            failOnStatusCode: false,
          })
          const me = await context.request.get(`${base}/api/auth/me`, {
            headers: { Accept: 'application/json' },
            timeout: timeoutMs,
            failOnStatusCode: false,
          })
          if (resp.status() === 200 && me.status() === 401) {
            loggedIn = false
            record('PASS', 'cleanup/logout-final', '已在收尾阶段通过管理员 API 退出登录，/api/auth/me 返回 401')
          } else {
            record(
              'FAIL',
              'cleanup/logout-final',
              `收尾阶段未能确认管理员会话失效（logout HTTP ${resp.status()}，me HTTP ${me.status()}）`,
            )
          }
        } catch (error) {
          record('FAIL', 'cleanup/logout-final', `收尾阶段退出登录失败：${describeError(error)}`)
        }
      }
    }
  } finally {
    if (context) {
      try {
        await context.close()
      } catch (error) {
        record('WARN', 'cleanup/browser', `关闭浏览器时出错：${describeError(error, 160)}`)
      }
    }
    if (!opts.keepProfile) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      } catch {
        /* 下方统一检查目录是否仍存在 */
      }
      const profileRemoved = !fs.existsSync(tempRoot)
      if (profileRemoved) {
        record('PASS', 'cleanup/profile', '独立临时 profile、下载目录与临时截图目录已删除（未触碰用户已有浏览器 profile）')
      } else {
        record('WARN', 'cleanup/profile', `临时目录未能完全删除（可能被浏览器短暂占用，可手动清理）：${tempRoot}`)
      }
    } else {
      record('WARN', 'cleanup/profile', `按 --keep-profile 保留临时目录供排查：${tempRoot}`)
    }
  }

  // ---------- 摘要 ----------
  const counts = { PASS: 0, FAIL: 0, SKIP: 0, WARN: 0 }
  for (const item of results) counts[item.status] = (counts[item.status] || 0) + 1
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
  say('')
  say('———— E2E 摘要 ————')
  say(`通过 ${counts.PASS} · 失败 ${counts.FAIL} · 跳过 ${counts.SKIP}${counts.WARN ? ` · 提示 ${counts.WARN}` : ''} · 用时 ${seconds}s`)
  if (shots.length > 0) {
    say(
      customShotDir
        ? `截图：${shots.length} 张，保存在 ${shotDir}（由 --screenshots-dir 指定，已保留）`
        : `截图：${shots.length} 张（临时目录，已随 profile 清理）`,
    )
  }
  if (screenshotErrors.length > 0) say(`截图失败 ${screenshotErrors.length} 次（不影响结论）：${screenshotErrors.slice(0, 2).join(' | ')}`)
  let feedbackSummary
  if (feedbackPending) {
    feedbackSummary = '可能已写入且尚未确认清理（请查看上方清理记录并人工处理）'
  } else if (feedbackState === 'cleaned') {
    feedbackSummary = '已提交并通过管理员 API 删除、复查确认'
  } else if (feedbackState === 'skipped') {
    feedbackSummary = '提交被限流，本次未创建'
  } else {
    feedbackSummary = '本次未提交（或提交失败后已确认无残留）'
  }
  say(`测试反馈：${feedbackSummary}`)
  say(`管理员登录态：${loggedIn ? '仍可能有效（请查看上方兜底退出记录）' : creds.provided ? '已退出并确认失效或从未建立' : '未登录'}`)
  const verdict = counts.FAIL > 0 ? 'FAIL' : 'PASS'
  say(`结论：${verdict}${counts.SKIP > 0 ? '（含 SKIP）' : ''}`)
  return counts.FAIL > 0 ? 1 : 0
}

const code = await main()
process.exitCode = code
