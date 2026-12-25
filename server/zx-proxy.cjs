// server/zx-proxy.cjs —— 智圩同站代理
// 智圩是独立 SPA，资源全部走根路径 /assets 与 /api，不能简单挂到 /zx 子路径；
// 这里放到同主机的独立端口，让它保持根路径，同时和主站同 site，iframe 内
// localStorage / Cookie 不会被当成第三方存储拦截。
const http = require('http')
const https = require('https')

const ZX_HOST = 'zx.xshxy.cn'
const ZX_ORIGIN = 'https://' + ZX_HOST

function rewriteLocation(value) {
  return value.replace(/^https?:\/\/zx\.xshxy\.cn/i, '').replace(/^\/\/zx\.xshxy\.cn/i, '')
}

function createZxProxyServer() {
  return http.createServer((req, res) => {
    const headers = { ...req.headers, host: ZX_HOST, origin: ZX_ORIGIN }
    headers.referer = ZX_ORIGIN + (req.url || '/')

    const proxyReq = https.request(
      {
        hostname: ZX_HOST,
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

        if (typeof outHeaders.location === 'string') {
          outHeaders.location = rewriteLocation(outHeaders.location)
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
      res.end('智圩代理暂时不可用')
    })
    req.pipe(proxyReq)
  })
}

function startZxProxy(port = 5175) {
  const server = createZxProxyServer()
  server.on('error', (err) => {
    // 端口被占用时不要拖垮主站，页面会按加载失败给出新窗口入口。
    console.warn('[zx-proxy] ' + err.message)
  })
  server.listen(port)
  return server
}

module.exports = { createZxProxyServer, startZxProxy }
