import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'
import type { IncomingMessage } from 'node:http'
import { createRequire } from 'node:module'
import { aiApiPlugin } from './server/vite-api.ts'
// 生产构建默认关闭 Mock；/api 由 Vite 开发中间件与 server/index.cjs 共用。

const require = createRequire(import.meta.url)
const { startZxProxy } = require('./server/zx-proxy.cjs') as {
  startZxProxy: (port?: number) => { close: () => void }
}

function zxProxyPlugin() {
  let proxy: { close: () => void } | undefined
  const start = () => {
    proxy = startZxProxy(5175)
  }
  return {
    name: 'zx-proxy',
    configureServer(server: { httpServer?: { once: (event: string, cb: () => void) => void } | null }) {
      start()
      server.httpServer?.once('close', () => proxy?.close())
    },
    configurePreviewServer(server: {
      httpServer?: { once: (event: string, cb: () => void) => void } | null
    }) {
      start()
      server.httpServer?.once('close', () => proxy?.close())
    },
  }
}

// 小栖 AI 已并入本工程：开发时由 vite-api 中间件直接处理 /api/llm/*，
// 生产时用 node server/index.cjs 同时托管 dist 和 API。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const useMock = env.VITE_USE_MOCK ?? process.env.VITE_USE_MOCK
  const jwProxy = {
    // 教务系统挂到本站同源路径下，避免 iframe 内第三方 Cookie 被浏览器拦截。
    '/gxmzdxxshxy_jsxsd': {
      target: 'https://49.234.155.183',
      changeOrigin: true,
      secure: false,
      cookieDomainRewrite: '',
      autoRewrite: true,
      headers: {
        Origin: 'https://49.234.155.183',
        Referer: 'https://49.234.155.183/',
      },
      configure: (proxy: {
        on: (event: 'proxyRes', listener: (proxyRes: IncomingMessage, req: IncomingMessage) => void) => void
      }) => {
        proxy.on('proxyRes', (proxyRes, req) => {
          const cookies = proxyRes.headers['set-cookie']
          if (cookies) {
            const list = Array.isArray(cookies) ? cookies : [cookies]
            const isHttps = req.headers['x-forwarded-proto'] === 'https'
            proxyRes.headers['set-cookie'] = list.map((cookie) => {
              let next = cookie.replace(/;\s*Domain=[^;]+/gi, '')
              if (!isHttps) {
                next = next.replace(/;\s*Secure/gi, '').replace(/;\s*SameSite=None/gi, '')
              }
              return next
            })
          }
          delete proxyRes.headers['x-frame-options']
          delete proxyRes.headers['content-security-policy']
          delete proxyRes.headers['content-security-policy-report-only']
          if (typeof proxyRes.headers.location === 'string') {
            proxyRes.headers.location = proxyRes.headers.location
              .replace(/^https?:\/\/49\.234\.155\.183/i, '')
              .replace(/^\/\/49\.234\.155\.183/i, '')
          }
        })
      },
    },
  }

  if (mode === 'production' && useMock === 'true') {
    throw new Error('Refusing to build production with VITE_USE_MOCK=true')
  }

  return {
    plugins: [vue(), aiApiPlugin(), zxProxyPlugin()],
    server: {
      host: '127.0.0.1',
      port: 5174,
      proxy: jwProxy,
    },
    preview: {
      proxy: jwProxy,
    },
  }
})
