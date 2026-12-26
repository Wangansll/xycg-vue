import type { AuthUser } from '../api/types'

/**
 * 同一浏览器的标签页登录态广播。Cookie 是跨标签共享的，但 Pinia 状态各标签独立：
 * 一个标签登录/退出/换号后，其它标签必须立即切到新身份，停止旧账号云同步并重载本机作用域。
 * 消息只携带用户展示字段（不含 Cookie / 密码 / 令牌）；接收方先用它切换作用域，再以 /api/auth/me 校验。
 */
const CHANNEL_NAME = 'xycg_auth_sync_v1'
const STORAGE_KEY = 'xycg_auth_sync_v1'
const tabId = Math.random().toString(36).slice(2) + Date.now().toString(36)

interface AuthSyncMessage {
  type: 'auth-changed'
  userId: string
  user: AuthUser | null
  tabId: string
  at: number
}

let channel: BroadcastChannel | null = null
let started = false

function safeUser(user: AuthUser | null): AuthUser | null {
  if (!user || !user.id) return null
  return {
    id: String(user.id),
    username: String(user.username || ''),
    name: String(user.name || ''),
    role: user.role,
    ...(user.email !== undefined ? { email: String(user.email || '') } : {}),
    ...(user.emailVerified !== undefined ? { emailVerified: Boolean(user.emailVerified) } : {}),
  }
}

function emit(onRemote: (user: AuthUser | null) => void, raw: unknown): void {
  if (!raw || typeof raw !== 'object') return
  const msg = raw as Partial<AuthSyncMessage>
  if (msg.type !== 'auth-changed' || msg.tabId === tabId) return
  const user = safeUser(msg.user ?? null)
  if (msg.user && !user) return
  onRemote(user)
}

/** 启动跨标签监听；由 main.ts 在应用启动时调用一次。 */
export function startAuthSync(onRemote: (user: AuthUser | null) => void): void {
  if (started || typeof window === 'undefined') return
  started = true
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME)
      channel.onmessage = (event: MessageEvent) => emit(onRemote, event.data)
    } catch {
      channel = null
    }
  }
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return
    try {
      emit(onRemote, JSON.parse(event.newValue))
    } catch {
      /* 忽略损坏的跨标签通知 */
    }
  })
}

/** 发布本标签的登录态变化（登录、退出、恢复会话导致身份变化时）。 */
export function publishAuthChange(user: AuthUser | null): void {
  if (typeof window === 'undefined') return
  const msg: AuthSyncMessage = {
    type: 'auth-changed',
    userId: user && user.id ? String(user.id) : '',
    user: safeUser(user),
    tabId,
    at: Date.now(),
  }
  try {
    channel?.postMessage(msg)
  } catch {
    /* BroadcastChannel 被禁用时仍有 storage 事件兜底 */
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(msg))
  } catch {
    /* 存储不可用时仅本标签生效 */
  }
}
