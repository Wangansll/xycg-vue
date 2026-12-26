import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'
import { aiApiPlugin } from './server/vite-api.ts'
// 生产构建默认关闭 Mock；/api 由 Vite 开发中间件与 server/index.cjs 共用。

// 小栖 AI 已并入本工程：开发时由 vite-api 中间件直接处理 /api/llm/*，
// 生产时用 node server/index.cjs 同时托管 dist 和 API。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const useMock = env.VITE_USE_MOCK ?? process.env.VITE_USE_MOCK

  if (mode === 'production' && useMock === 'true') {
    throw new Error('Refusing to build production with VITE_USE_MOCK=true')
  }

  return {
    plugins: [vue(), aiApiPlugin()],
    server: {
      host: '127.0.0.1',
      port: 5174,
    },
  }
})
