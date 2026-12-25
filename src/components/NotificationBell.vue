<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { notificationsApi, setUnreadCount, unreadNotifications } from '../api/notifications'
import { useAuthStore } from '../stores/auth'

const POLL_MS = 60 * 1000
const ROUTE_REFRESH_GAP_MS = 3000

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

let timer: number | undefined
let lastFetchAt = 0
let requestSeq = 0
let inFlight = false

const unread = computed(() => unreadNotifications.value)
const badgeText = computed(() => {
  if (unread.value <= 0) return ''
  return unread.value > 99 ? '99+' : String(unread.value)
})
const label = computed(() => {
  if (unread.value <= 0) return '通知中心，没有未读通知'
  if (unread.value > 99) return '通知中心，有超过 99 条未读通知'
  return `通知中心，${unread.value} 条未读通知`
})

async function refresh(force = false): Promise<void> {
  if (!auth.isAuthenticated) {
    setUnreadCount(0)
    return
  }
  const now = Date.now()
  if (!force && now - lastFetchAt < ROUTE_REFRESH_GAP_MS) return
  if (inFlight) return
  inFlight = true
  lastFetchAt = now
  const seq = ++requestSeq
  try {
    const data = await notificationsApi.listNotifications({ limit: 1, offset: 0 })
    if (seq === requestSeq && auth.isAuthenticated) setUnreadCount(data.unread)
  } catch {
    /* 网络/登录态变化时静默：不打断浏览，轮询会再试；401 由全局事件清理登录态 */
  } finally {
    if (seq === requestSeq) inFlight = false
  }
}

function stopPolling(): void {
  if (timer !== undefined) {
    window.clearInterval(timer)
    timer = undefined
  }
}

function startPolling(): void {
  stopPolling()
  if (typeof window === 'undefined') return
  timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void refresh(true)
  }, POLL_MS)
}

function openNotifications(): void {
  void router.push('/notifications')
}

watch(
  () => auth.isAuthenticated,
  (authed) => {
    if (authed) {
      void refresh(true)
      if (timer === undefined) startPolling()
    } else {
      requestSeq += 1
      inFlight = false
      setUnreadCount(0)
      stopPolling()
    }
  },
)

watch(
  () => route.fullPath,
  () => {
    if (auth.isAuthenticated) void refresh(false)
  },
)

onMounted(() => {
  if (auth.isAuthenticated) {
    void refresh(true)
    startPolling()
  }
})

onBeforeUnmount(() => {
  requestSeq += 1
  inFlight = false
  stopPolling()
})
</script>

<template>
  <button
    type="button"
    class="bell"
    :class="{ unread: unread > 0 }"
    :aria-label="label"
    :title="label"
    @click="openNotifications"
  >
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
    <span class="bell-text">通知</span>
    <span v-if="badgeText" class="bell-badge" aria-hidden="true">{{ badgeText }}</span>
  </button>
</template>

<style scoped>
.bell {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: 0 0 auto;
  height: 34px;
  min-width: 34px;
  padding: 0 10px;
  border: 1px solid rgba(23, 63, 122, 0.16);
  border-radius: 999px;
  background: #fffdf8;
  color: var(--blue);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.bell:hover {
  border-color: rgba(23, 63, 122, 0.38);
  background: #fff;
}

.bell.unread {
  border-color: rgba(23, 63, 122, 0.28);
}

.bell svg {
  flex: 0 0 auto;
}

.bell-badge {
  position: absolute;
  top: -6px;
  right: -5px;
  display: inline-grid;
  place-items: center;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: 999px;
  background: #cf4a2b;
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0;
  box-shadow: 0 0 0 2px #f7f1e6;
  pointer-events: none;
}

.bell:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
}

@media (max-width: 1220px) {
  .bell {
    padding: 0 8px;
    font-size: 11px;
  }

  .bell-text {
    display: none;
  }
}

@media (max-width: 980px) {
  .bell {
    height: 36px;
    min-width: 36px;
    padding: 0 8px;
  }

  .bell-text {
    display: none;
  }
}

@media (max-width: 420px) {
  .bell {
    height: 32px;
    min-width: 32px;
  }
}
</style>
