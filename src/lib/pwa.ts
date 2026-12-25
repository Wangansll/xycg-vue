/**
 * PWA 接入：只在生产构建、非 iframe 且浏览器支持 Service Worker 时注册 /sw.js。
 * 缓存策略与隐私边界见 public/sw.js 与 docs/PWA_SEO.md。
 */

const SW_URL = '/sw.js'

function isEmbedded(): boolean {
  try {
    return window.self !== window.top
  } catch {
    // 跨域 iframe 访问 window.top 可能抛错，按嵌套环境处理
    return true
  }
}

/** 收集本次页面已加载的同源资源 URL（交给 SW 做首次安装后的离线预热，最多 80 条）。 */
function collectLoadedResources(): string[] {
  try {
    if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return []
    const prefix = `${window.location.origin}/`
    const urls: string[] = []
    for (const entry of performance.getEntriesByType('resource')) {
      if (entry.name.startsWith(prefix) && !urls.includes(entry.name)) urls.push(entry.name)
      if (urls.length >= 80) break
    }
    return urls
  } catch {
    return []
  }
}

function setupUpdateFlow(registration: ServiceWorkerRegistration, hadController: boolean): void {
  const container = navigator.serviceWorker
  let reloading = false

  // 只有“页面加载时已有旧 SW 在控制”才在更新接管后刷新一次；
  // 首次安装（hadController=false）由 clients.claim() 接管时不能刷新，否则会造成首次访问多刷一次。
  container.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return
    reloading = true
    window.location.reload()
  })

  const activateWaiting = (worker: ServiceWorker | null): void => {
    // 只有已存在旧 SW 时才跳过等待；首次安装时 controller 为空，由浏览器按默认流程激活。
    if (worker && container.controller) worker.postMessage({ type: 'SKIP_WAITING' })
  }

  registration.addEventListener('updatefound', () => {
    const installing = registration.installing
    if (!installing) return
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed') activateWaiting(installing)
    })
  })

  // 页面加载时就已有等待中的新版本（例如上次关闭前没来得及接管），直接激活并刷新。
  if (registration.waiting) activateWaiting(registration.waiting)

  // 主动检查一次更新；离线或失败时静默忽略，不影响页面使用。
  void registration.update().catch(() => undefined)

  if (hadController) return

  // 首次安装：新 SW 通过 clients.claim() 接管本页后，把本次已加载的公开静态资源交给它预热缓存。
  // 这样首次访问后即使断网，也能重新打开访问过的公开页面（例如 /home），而不是白屏或只能看离线页。
  let warming = false
  let warmed = false
  const warm = (): void => {
    if (warmed) return
    const worker = container.controller
    if (!worker) return
    warmed = true
    try {
      worker.postMessage({
        type: 'CACHE_URLS',
        route: window.location.pathname,
        urls: collectLoadedResources(),
      })
    } catch {
      // 预热只是离线增强，失败不影响页面
    }
  }
  const queueWarm = (): void => {
    if (warming) return
    warming = true
    if (document.readyState === 'complete') {
      warm()
      return
    }
    // 部分浏览器会因懒加载图片推迟 load；最多等 4 秒就预热，避免一直不触发。
    window.setTimeout(warm, 4000)
    window.addEventListener('load', warm, { once: true })
  }

  container.addEventListener('controllerchange', queueWarm)
  queueWarm()
}

/**
 * 注册 /sw.js 并接入更新流程；返回注册对象，条件不满足或失败时返回 null（不抛错）。
 * - 仅生产构建：正常环境下 import.meta.env.PROD 为 true；若构建机 shell 预设了
 *   NODE_ENV=development，`vite build` 时 PROD 会错误地变成 false，但 MODE 仍是 production，
 *   因此用 MODE 兜底。开发服务器（mode=development）与 Vitest（mode=test）都不会注册。
 * - iframe、不支持 Service Worker、非安全上下文：跳过。
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!import.meta.env.PROD && import.meta.env.MODE !== 'production') return null
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null
  if (!('serviceWorker' in navigator)) return null
  if (isEmbedded()) return null

  try {
    const hadController = Boolean(navigator.serviceWorker.controller)
    const registration = await navigator.serviceWorker.register(SW_URL, {
      scope: '/',
      updateViaCache: 'none',
    })
    setupUpdateFlow(registration, hadController)
    return registration
  } catch (error) {
    console.warn('[pwa] Service Worker 注册失败，页面功能不受影响', error)
    return null
  }
}
