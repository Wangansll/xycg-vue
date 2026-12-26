import { createApp } from 'vue'
import { watch } from 'vue'
import { createPinia } from 'pinia'
import './assets/style.css'
import App from './App.vue'
import router from './router'
import { useCloudSyncStore } from './lib/cloudSync'
import { registerServiceWorker } from './lib/pwa'
import { useAuthStore } from './stores/auth'
import { beginPersonalScopeResolution, setPersonalScope } from './lib/personalScope'
import { publishAuthChange, startAuthSync } from './lib/authSync'
import { useGuideProgressStore } from './stores/guideProgress'
import { useSiteStore } from './stores/site'
import { useUserStore } from './stores/user'

/** 页面可见时每 60 秒续期一次；切到后台/离开页面后停止续期，30 分钟后会话失效。 */
function startSessionHeartbeat(auth: ReturnType<typeof useAuthStore>): void {
  const HEARTBEAT_MS = 60 * 1000
  let timer: number | undefined
  let checking = false
  let lastCheck = 0
  let lastActivity = Date.now()
  const markActivity = () => {
    lastActivity = Date.now()
  }
  const activityEvents: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'wheel']
  activityEvents.forEach((name) => window.addEventListener(name, markActivity, { passive: true }))

  function stop(): void {
    if (timer !== undefined) {
      window.clearInterval(timer)
      timer = undefined
    }
  }

  async function check(): Promise<void> {
    if (!auth.isAuthenticated || checking) return
    const now = Date.now()
    if (now - lastCheck < 5000) return
    // 页面可见但长时间无人操作时不再续期，让服务端的空闲会话按 30 分钟正常过期。
    if (now - lastActivity > 2 * 60 * 1000) return
    lastCheck = now
    checking = true
    try {
      await auth.restore(true)
    } finally {
      checking = false
    }
  }

  function start(): void {
    stop()
    if (document.visibilityState !== 'visible') return
    timer = window.setInterval(() => {
      void check()
    }, HEARTBEAT_MS)
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (auth.isAuthenticated) void check()
      start()
    } else {
      stop()
    }
  })
  window.addEventListener('focus', () => {
    if (document.visibilityState === 'visible' && auth.isAuthenticated) void check()
  })
  watch(
    () => auth.isAuthenticated,
    (authed) => {
      if (!authed) {
        stop()
      } else if (document.visibilityState === 'visible') {
        start()
      }
    },
  )
  if (auth.isAuthenticated && document.visibilityState === 'visible') start()
}

async function boot(): Promise<void> {
  beginPersonalScopeResolution()
  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)

  app.config.errorHandler = (error, _instance, info) => {
    console.error('[xycg] unhandled component error', info, error)
  }

  // 先启动数据加载；公共数据不阻塞法律页/登录页，其它页面最多等 2.5 秒后先挂载页面壳。
  const siteLoaded = useSiteStore(pinia)
    .load()
    .catch((error) => {
      console.error('[xycg] data load failed', error)
    })

  app.use(router)

  const auth = useAuthStore(pinia)
  window.addEventListener('xycg:unauthorized', () => {
    auth.clear()
    const current = router.currentRoute.value
    if (current.meta.requiresAuth) {
      void router.replace({ path: '/admin/login', query: { redirect: current.fullPath } })
    }
  })

  // 本机个人数据按登录身份隔离：访客 key 与账号 key 不互通，换号/退出时先切作用域并重载内存，
  // 之后云同步再按新的作用域初始化。必须在 cloudSync.start() 之前注册。
  const userStore = useUserStore(pinia)
  const guideStore = useGuideProgressStore(pinia)
  watch(
    () => (auth.initialized ? (auth.user?.id ?? '') : undefined),
    (id) => {
      if (id === undefined) return
      if (!setPersonalScope(id || null)) return
      userStore.loadFromScope()
      guideStore.loadFromScope()
    },
    { immediate: true },
  )

  // 跨标签登录态：一个标签登录/退出/换号，其它标签立即切换作用域并停止旧账号同步。
  let applyingRemoteAuth = false
  let lastPublishedAuth = ''
  const authSignature = () =>
    `${auth.initialized ? '1' : '0'}|${auth.user?.id ?? ''}|${auth.user?.role ?? ''}|${auth.user?.emailVerified ?? ''}`
  startAuthSync(() => {
    applyingRemoteAuth = true
    // 广播只携带变化通知：先立即停掉旧身份同步，再向服务端核验当前 Cookie 对应的真实会话。
    auth.applyExternalUser(null)
    void auth.restore(true).finally(() => {
      lastPublishedAuth = authSignature()
      applyingRemoteAuth = false
    })
  })
  watch(authSignature, (signature) => {
    if (applyingRemoteAuth || signature === lastPublishedAuth) return
    lastPublishedAuth = signature
    publishAuthChange()
  })

  // 公共页先渲染，不在路由守卫里等待账号服务；会话恢复确认账号仍未绑定邮箱后，再统一送到绑定页。
  watch(
    () => [auth.initialized, auth.user?.role, auth.user?.emailVerified],
    () => {
      if (!auth.initialized || !auth.user || auth.user.role !== 'user' || auth.user.emailVerified !== false) {
        return
      }
      const current = router.currentRoute.value
      if (
        current.path.startsWith('/admin') ||
        current.path === '/bind-email' ||
        current.path === '/login' ||
        current.path === '/register' ||
        current.path === '/forgot-password' ||
        current.path === '/privacy' ||
        current.path === '/terms' ||
        current.path === '/service'
      ) {
        return
      }
      const target = current.fullPath && current.fullPath !== '/' ? current.fullPath : ''
      void router.replace({ path: '/bind-email', query: target ? { redirect: target } : undefined })
    },
  )

  startSessionHeartbeat(auth)
  // 登录（含恢复会话）后自动启动个人数据云同步；退出登录 / 会话失效时自动停止。
  useCloudSyncStore(pinia).start()
  await router.isReady()
  const dataFreeRoutes = new Set([
    '/privacy',
    '/terms',
    '/login',
    '/register',
    '/forgot-password',
    '/bind-email',
    '/admin/login',
  ])
  if (!dataFreeRoutes.has(router.currentRoute.value.path)) {
    await Promise.race([
      siteLoaded,
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, 2500)
      }),
    ])
  }
  app.mount('#app')
  // PWA：仅生产构建注册 Service Worker；开发、iframe、不支持的环境会自动跳过。
  void registerServiceWorker()
}

void boot()
