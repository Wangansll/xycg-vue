/* 数科云栖校园 · Service Worker
 * 仅生产环境由 src/lib/pwa.ts 注册；策略与隐私边界见 docs/PWA_SEO.md。
 *
 * 要点：
 * - 只处理同源 GET；跨域、非 GET、带 Range / Authorization 的请求一律不拦截。
 * - /api、/admin、/me、登录/注册/找回密码、通知中心、带 token 的退订/确认页、教务代理：不读缓存、不写缓存，直接走网络。
 * - 导航 network-first：在线永远拿最新 HTML；只有公开页面的 HTML 才会被写成 /index.html 缓存壳。
 * - /assets/*（带内容哈希）cache-first；/data/*.json network-first；其余公开静态资源
 *   stale-while-revalidate。只缓存 200 的同源 basic 响应，绝不缓存错误或重定向。
 */
const VERSION = 'v2'
const CACHE_PREFIX = 'xycg-'
const SHELL_CACHE = `${CACHE_PREFIX}shell-${VERSION}`
const ASSET_CACHE = `${CACHE_PREFIX}assets-${VERSION}`
const SHELL_URL = '/index.html'
const OFFLINE_URL = '/offline.html'
const VISITED_ROOT = '/__xycg_visited__'

// 安装时预缓存的最小集合；/index.html 及其引用的 /assets/* 会在 install 里另行预热。
const PRECACHE_STATIC = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/img/brand-mark.png',
]

// 私有 / 动态路径：命中即完全放行给网络。
const PRIVATE_PREFIXES = [
  '/api',
  '/admin',
  '/me',
  '/login',
  '/register',
  '/forgot-password',
  '/notifications',
  '/unsubscribe',
  '/newsletter/confirm',
  '/newsletter/unsubscribe',
  '/gxmzdxxshxy_jsxsd',
]

// 首次安装时，页面可以把本次已加载的公开静态资源交给 SW 预热（只接受这些前缀）。
const WARM_PREFIXES = ['/assets/', '/data/', '/img/', '/campus-map/', '/news/', '/media/', '/fonts/']

function isPrivatePath(pathname) {
  const path = String(pathname || '').toLowerCase()
  if (path.includes('/login') || path.includes('/admin') || path.includes('/api/')) return true
  return PRIVATE_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix + '/'))
}

function hasFileExtension(pathname) {
  const value = String(pathname || '')
  const last = value.slice(value.lastIndexOf('/') + 1)
  return last.includes('.')
}

function isCacheableResponse(response) {
  return (
    Boolean(response) &&
    response.ok &&
    response.status === 200 &&
    response.type === 'basic' &&
    !response.redirected
  )
}

function isHtmlResponse(response) {
  return String(response.headers.get('content-type') || '')
    .toLowerCase()
    .includes('text/html')
}

function routeKey(pathname) {
  const path = String(pathname || '/').replace(/\/+$/, '') || '/'
  return (path === '/' ? '/home' : path).toLowerCase()
}

function visitedKey(route) {
  return `${VISITED_ROOT}${route}`
}

async function rememberRoute(shellCache, route) {
  try {
    await shellCache.put(visitedKey(route), new Response('1', { headers: { 'content-type': 'text/plain' } }))
  } catch (_error) {
    // 记录访问过的路由只是离线增强，失败不影响主流程
  }
}

async function wasVisited(shellCache, route) {
  try {
    return Boolean(await shellCache.match(visitedKey(route)))
  } catch (_error) {
    return false
  }
}

function extractShellAssets(html) {
  const found = new Set()
  const pattern = /(?:src|href)=["'](\/assets\/[^"']+)["']/g
  let match
  while ((match = pattern.exec(html))) found.add(match[1])
  return Array.from(found)
}

async function fetchFresh(url) {
  return fetch(new Request(url, { cache: 'no-store', credentials: 'same-origin' }))
}

async function putIfCacheable(cache, key, response) {
  if (!isCacheableResponse(response)) return false
  await cache.put(key, response.clone())
  return true
}

async function precache() {
  const shellCache = await caches.open(SHELL_CACHE)
  const assetCache = await caches.open(ASSET_CACHE)

  // 1) 离线页进 shell cache；manifest / 图标等公开静态资源进 asset cache。
  await Promise.all(
    PRECACHE_STATIC.map(async (url) => {
      try {
        const response = await fetchFresh(url)
        await putIfCacheable(url === OFFLINE_URL ? shellCache : assetCache, url, response)
      } catch (_error) {
        // 单个文件失败不阻塞安装；运行时用到时会再重试
      }
    }),
  )

  // 2) 预取公开静态壳 /index.html，并把它引用的入口 hashed 资源一并缓存。
  try {
    const response = await fetchFresh(SHELL_URL)
    if (!isCacheableResponse(response)) return
    const html = await response.clone().text()
    await shellCache.put(SHELL_URL, response)
    const assets = extractShellAssets(html)
    await Promise.all(
      assets.map(async (url) => {
        try {
          const assetResponse = await fetchFresh(url)
          await putIfCacheable(assetCache, url, assetResponse)
        } catch (_error) {
          // 单个入口资源失败不阻塞安装；离线兜底会检查 shell 是否齐全
        }
      }),
    )
  } catch (_error) {
    // 离线安装时拿不到 index：仍可只靠 offline.html 兜底
  }
}

// 离线返回缓存壳之前，确认 index.html 引用的入口 /assets/* 全都在缓存里，避免拿到空白页。
async function shellIsComplete(response) {
  try {
    const html = await response.clone().text()
    const assets = extractShellAssets(html)
    if (!assets.length) return false
    const assetCache = await caches.open(ASSET_CACHE)
    const hits = await Promise.all(assets.map((url) => assetCache.match(url)))
    return hits.every(Boolean)
  } catch (_error) {
    return false
  }
}

function offlineFallbackResponse() {
  const html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>暂时无法连接 · 数科云栖校园</title></head>' +
    "<body style=\"margin:0;display:grid;place-items:center;min-height:100vh;background:#f1ebdd;color:#182236;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif\">" +
    '<main style="max-width:420px;padding:32px;text-align:center"><h1 style="font-size:22px">暂时无法连接</h1>' +
    '<p style="color:#66665f;line-height:1.8">请检查网络后重试，或稍后再打开本站。</p>' +
    '<p><a href="/home" style="color:#173f7a;font-weight:600">返回首页</a></p></main></body></html>'
  return new Response(html, {
    status: 503,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  })
}

async function handleNavigation(request, url) {
  const shellCache = await caches.open(SHELL_CACHE)
  const route = routeKey(url.pathname)
  try {
    // network-first：在线永远拿最新 HTML；只有公开页面的 HTML 才会被写成固定键 /index.html。
    const response = await fetch(request)
    if (isCacheableResponse(response) && isHtmlResponse(response)) {
      await shellCache.put(SHELL_URL, response.clone())
      await rememberRoute(shellCache, route)
    }
    return response
  } catch (_error) {
    // 离线：只有“访问过的公开路由”且壳资源齐全时才返回 SPA 壳；否则给离线页，避免未缓存路由白屏。
    const cachedShell = await shellCache.match(SHELL_URL)
    if (cachedShell && (await wasVisited(shellCache, route)) && (await shellIsComplete(cachedShell))) {
      return cachedShell
    }
    const offline = (await shellCache.match(OFFLINE_URL)) || (await caches.match(OFFLINE_URL))
    if (offline) return offline
    return offlineFallbackResponse()
  }
}

async function cacheFirst(request) {
  const assetCache = await caches.open(ASSET_CACHE)
  const cached = await assetCache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (isCacheableResponse(response)) await assetCache.put(request, response.clone())
  return response
}

async function networkFirstJson(request) {
  const assetCache = await caches.open(ASSET_CACHE)
  try {
    const response = await fetch(request)
    if (isCacheableResponse(response)) await assetCache.put(request, response.clone())
    return response
  } catch (_error) {
    const cached = await assetCache.match(request)
    if (cached) return cached
    throw _error
  }
}

function staleWhileRevalidate(event, request) {
  const cachedPromise = caches.open(ASSET_CACHE).then((cache) => cache.match(request))
  const networkPromise = fetch(request).then(async (response) => {
    if (isCacheableResponse(response)) {
      const cache = await caches.open(ASSET_CACHE)
      await cache.put(request, response.clone())
    }
    return response
  })
  // 后台刷新失败不应产生未处理的 rejection；命中缓存时旧值先返回，未命中时等待网络结果。
  event.waitUntil(
    Promise.all([cachedPromise, networkPromise]).then(
      () => undefined,
      () => undefined,
    ),
  )
  event.respondWith(
    cachedPromise.then((cached) => {
      if (cached) return cached
      return networkPromise
    }),
  )
}

// 首次安装的页面在 SW 接管后把本次加载过的公开静态资源交过来预热，避免“缓存壳有了、页面分包还没有”。
async function warmUrls(message) {
  const assetCache = await caches.open(ASSET_CACHE)
  const shellCache = await caches.open(SHELL_CACHE)
  const route = typeof message.route === 'string' ? message.route : ''
  if (route.startsWith('/') && !hasFileExtension(route) && !isPrivatePath(route)) {
    await rememberRoute(shellCache, routeKey(route))
  }

  const urls = Array.isArray(message.urls) ? message.urls.slice(0, 80) : []
  const origin = self.location.origin
  const targets = new Set()
  for (const raw of urls) {
    if (typeof raw !== 'string') continue
    let url
    try {
      url = new URL(raw, origin)
    } catch (_error) {
      continue
    }
    if (url.origin !== origin) continue
    if (isPrivatePath(url.pathname)) continue
    if (!WARM_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) continue
    targets.add(url.origin + url.pathname + url.search)
  }

  await Promise.all(
    Array.from(targets).map(async (target) => {
      try {
        if (await assetCache.match(target)) return
        const response = await fetchFresh(target)
        await putIfCacheable(assetCache, target, response)
      } catch (_error) {
        // 预热失败不影响页面
      }
    }),
  )
}

self.addEventListener('install', (event) => {
  // 不在这里 skipWaiting：由页面在检测到更新且已有旧 SW 时发 SKIP_WAITING，避免打断首次安装。
  event.waitUntil(precache())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE && key !== ASSET_CACHE)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('message', (event) => {
  const data = event.data || {}
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting()
    return
  }
  if (data.type === 'CACHE_URLS') {
    event.waitUntil(warmUrls(data))
  }
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  let url
  try {
    url = new URL(request.url)
  } catch (_error) {
    return
  }
  if (url.origin !== self.location.origin) return

  // 隐私边界：私有 / 动态路径直接交给网络，不拦截、不缓存。
  if (isPrivatePath(url.pathname)) return
  // 分片媒体、带授权信息的请求不进入缓存。
  if (request.headers.has('range') || request.headers.has('authorization')) return
  // SW 自身和离线页不参与缓存策略（离线页只由导航失败兜底返回）。
  if (url.pathname === '/sw.js' || url.pathname === OFFLINE_URL) return
  // 大体积音视频不写入 Cache Storage，避免挤占配额（海报图仍会缓存）。
  if (request.destination === 'video' || request.destination === 'audio') return

  // 顶层公开导航（以及直接访问 /index.html）才按 SPA 壳处理；
  // iframe 里的 .html 静态页（如 /campus-map/index.html）走普通静态资源策略。
  if (request.mode === 'navigate' && (!hasFileExtension(url.pathname) || url.pathname === SHELL_URL)) {
    event.respondWith(handleNavigation(request, url))
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request))
    return
  }
  if (url.pathname.startsWith('/data/')) {
    event.respondWith(networkFirstJson(request))
    return
  }
  staleWhileRevalidate(event, request)
})
