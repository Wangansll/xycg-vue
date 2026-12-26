// server/index.cjs —— 生产/本地一体化入口
// 同一个 Node 进程托管 dist/ 与 /api/llm/*，不再需要旧 xycg-web/serve.js。
const http = require('http')
const https = require('https')
const fs = require('fs')
const path = require('path')
const { handleApi } = require('./api.cjs')
const { reloadNewsData } = require('./news.cjs')
const mysqlDb = require('./mysql-db.cjs')
const { syncSnapshotToMysql } = require('./news-mysql.cjs')
const { startNewsScheduler } = require('./news-crawler.cjs')
const { startZxProxy } = require('./zx-proxy.cjs')

const HOST = process.env.HOST || '127.0.0.1'
const PORT = Number(process.env.PORT || 4173)
const DIST = path.resolve(__dirname, '../dist')
const JW_PREFIX = '/gxmzdxxshxy_jsxsd'
const JW_HOST = '49.234.155.183'

// 生产启动自检：缺关键配置就直接拒绝启动，别等第一次请求才报 503
if (process.env.NODE_ENV === 'production') {
  const missing = []
  if (!process.env.SESSION_SECRET) missing.push('SESSION_SECRET')
  if (!process.env.DS_KEY && process.env.LLM_CLOUD === '0') missing.push('DS_KEY')
  if (missing.length) {
    console.error('[boot] 缺少必需环境变量：' + missing.join(', ') + '，拒绝启动')
    process.exit(1)
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

// 文本资源构建时预生成 .br / .gz（scripts/ops/precompress.mjs）。
// 响应时按 Accept-Encoding 依次尝试 br → gzip → 原文件；预压缩文件缺失或读取失败也会自动回退。
const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.xml', '.txt', '.webmanifest'])

function preferredEncodings(header) {
  const weights = new Map()
  for (const part of String(header || '').split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';')
    if (!name) continue
    let weight = 1
    for (const param of params) {
      const [key, value] = param.trim().split('=')
      if (key === 'q') {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) weight = parsed
      }
    }
    weights.set(name, weight)
  }
  const accepted = (name) => weights.get(name) ?? weights.get('*') ?? 0
  const out = []
  if (accepted('br') > 0) out.push({ ext: '.br', encoding: 'br' })
  if (accepted('gzip') > 0) out.push({ ext: '.gz', encoding: 'gzip' })
  return out
}

function sendFile(req, res, file, status = 200) {
  const originalExt = path.extname(file).toLowerCase()
  const candidates = COMPRESSIBLE_EXTS.has(originalExt)
    ? preferredEncodings(req.headers['accept-encoding'])
    : []
  // 最后一项永远是普通文件：既是第一层的压缩降级，也是读取失败后的第二层兜底。
  const variants = [...candidates, { ext: '', encoding: null }]
  const content = {
    type: MIME[originalExt] || 'application/octet-stream',
    cache: /-[A-Za-z0-9_-]{8,}\./.test(path.basename(file))
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  }
  let index = 0

  function tryNext() {
    if (index >= variants.length) {
      if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('404')
      return
    }
    const variant = variants[index++]
    const source = variant.ext ? file + variant.ext : file
    fs.stat(source, (statError, stat) => {
      if (statError || !stat.isFile()) {
        tryNext()
        return
      }
      const etag = `"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}-${variant.encoding || 'identity'}"`
      const headers = {
        'content-type': content.type,
        'cache-control': content.cache,
        etag,
        vary: 'Accept-Encoding',
      }
      if (variant.encoding) headers['content-encoding'] = variant.encoding
      const ifNoneMatch = String(req.headers['if-none-match'] || '')
      if (ifNoneMatch.split(',').some((tag) => tag.trim() === '*' || tag.trim() === etag)) {
        res.writeHead(304, headers)
        res.end()
        return
      }
      fs.readFile(source, (readError, buf) => {
        if (readError) {
          if (variant.encoding) {
            tryNext()
            return
          }
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('404')
          return
        }
        res.writeHead(status, { ...headers, 'content-length': String(buf.length) })
        res.end(buf)
      })
    })
  }

  tryNext()
}

function proxyJw(req, res) {
  const headers = { ...req.headers, host: JW_HOST }
  headers.origin = 'https://' + JW_HOST
  headers.referer = 'https://' + JW_HOST + (req.url || '/')
  const proxyReq = https.request(
    {
      hostname: JW_HOST,
      port: 443,
      path: req.url || '/',
      method: req.method,
      headers,
      rejectUnauthorized: false,
    },
    (proxyRes) => {
      const outHeaders = { ...proxyRes.headers }
      const isHttps = Boolean(req.socket.encrypted) || req.headers['x-forwarded-proto'] === 'https'
      if (outHeaders['set-cookie']) {
        const cookies = Array.isArray(outHeaders['set-cookie'])
          ? outHeaders['set-cookie']
          : [outHeaders['set-cookie']]
        outHeaders['set-cookie'] = cookies.map((cookie) => {
          let next = cookie.replace(/;\s*Domain=[^;]+/gi, '')
          if (!isHttps) {
            next = next.replace(/;\s*Secure/gi, '').replace(/;\s*SameSite=None/gi, '')
          }
          return next
        })
      }
      if (outHeaders.location) {
        outHeaders.location = outHeaders.location
          .replace(/^https?:\/\/49\.234\.155\.183/i, '')
          .replace(/^\/\/49\.234\.155\.183/i, '')
      }
      delete outHeaders['x-frame-options']
      delete outHeaders['content-security-policy']
      delete outHeaders['content-security-policy-report-only']
      res.writeHead(proxyRes.statusCode || 502, outHeaders)
      proxyRes.pipe(res)
    },
  )
  proxyReq.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
    }
    res.end('教务系统代理暂时不可用')
  })
  req.pipe(proxyReq)
}

function handleStatic(req, res) {
  let pathname
  try {
    pathname = decodeURIComponent((req.url || '/').split('?')[0])
  } catch (e) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('400')
    return
  }
  if (pathname === '/') pathname = '/index.html'
  const file = path.resolve(DIST, '.' + pathname)
  if (!file.startsWith(DIST + path.sep)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('403')
    return
  }
  fs.stat(file, (err, stat) => {
    if (!err && stat.isFile()) {
      sendFile(req, res, file)
      return
    }
    // history 路由回退；带扩展名的资源缺失时保持 404。
    if (path.extname(pathname)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('404')
      return
    }
    sendFile(req, res, path.join(DIST, 'index.html'))
  })
}

const server = http.createServer((req, res) => {
  if ((req.url || '').startsWith(JW_PREFIX)) {
    proxyJw(req, res)
    return
  }
  if (handleApi(req, res)) return
  handleStatic(req, res)
})

server.listen(PORT, HOST, () => {
  console.log('xycg-vue：http://' + (HOST === '0.0.0.0' ? '127.0.0.1' : HOST) + ':' + PORT)
  console.log('静态目录：' + DIST)
  startZxProxy(5175)
  startNewsScheduler({
    onUpdate: () => {
      reloadNewsData()
      if (mysqlDb.enabled()) {
        syncSnapshotToMysql().catch((error) =>
          console.error('[news-mysql] 定时抓取同步失败：' + (error && error.message)),
        )
      }
    },
  })
  // 通知邮件发件箱 worker：延迟约 1 秒执行首次，之后每 30 秒处理到期邮件（timer.unref，不阻止退出）。
  // lazy require + catch：邮件模块加载/启动失败只记错误码，不影响 HTTP 服务启动。
  try {
    const emailOutbox = require('./email-outbox.cjs')
    if (emailOutbox && typeof emailOutbox.startEmailWorker === 'function') {
      emailOutbox.startEmailWorker()
    }
  } catch (error) {
    console.error('[boot] 邮件发件箱 worker 启动失败：' + ((error && error.code) || 'unexpected_error'))
  }
})
