import { createRequire } from 'node:module'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'

const require = createRequire(import.meta.url)
const { handleApi } = require('./api.cjs') as {
  handleApi: (req: IncomingMessage, res: ServerResponse) => boolean
}

function apiMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  try {
    if (handleApi(req, res)) return
  } catch (error) {
    console.error('[api]', error)
    if (!res.headersSent) {
      res.statusCode = 500
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: '服务端异常' }))
      return
    }
  }
  next()
}

/** 把 /api/llm/* 挂进 Vite 开发服务器和 vite preview，不再依赖外部 5173。 */
export function aiApiPlugin(): Plugin {
  return {
    name: 'xycg-ai-api',
    configureServer(server) {
      server.middlewares.use(apiMiddleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(apiMiddleware)
    },
  }
}
