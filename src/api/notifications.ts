import { ref } from 'vue'
import type { AxiosRequestConfig } from 'axios'
import { http } from './client'

export type NotificationKind = 'news' | 'feedback' | 'comment' | 'system'

export interface NotificationItem {
  id: string
  kind: NotificationKind
  title: string
  body: string
  link: string | null
  sourceId: string | null
  readAt: string | null
  createdAt: string
}

export interface SubscriptionSettings {
  newsInApp: boolean
  newsEmail: boolean
  feedbackEmail: boolean
  updatedAt: string | null
}

export interface SubscriptionResponse {
  ok: boolean
  email: string | null
  emailVerified: boolean
  subscription: SubscriptionSettings
}

export interface SubscriptionUpdate {
  newsInApp?: boolean
  newsEmail?: boolean
  feedbackEmail?: boolean
}

export type UnsubscribeType = 'news' | 'feedback' | 'all'

export interface UnsubscribeResult {
  ok: boolean
  subscription: {
    newsInApp: boolean
    newsEmail: boolean
    feedbackEmail: boolean
  }
}

export interface NotificationListResult {
  ok: boolean
  items: NotificationItem[]
  total: number
  unread: number
  limit: number
  offset: number
}

export interface MarkReadResult {
  ok: boolean
  item?: NotificationItem
}

export interface ReadAllResult {
  ok: boolean
  updated: number
}

/**
 * 头部铃铛与通知中心共享的未读数。
 * 通知中心加载列表、标记已读后直接更新这里；铃铛负责定时 / 路由变化时刷新。
 */
export const unreadNotifications = ref(0)

export function setUnreadCount(value: number): void {
  const count = Number(value)
  unreadNotifications.value = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
}

function messageFromPayload(data: unknown): string {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    const text = record.message ?? record.error
    if (typeof text === 'string' && text.trim()) return text.trim()
  }
  return ''
}

/** 同源请求（http 客户端已开启 withCredentials）；优先使用服务端返回的中文 message / error。 */
async function request<T>(config: AxiosRequestConfig): Promise<T> {
  try {
    const { data } = await http.request<T>(config)
    return data
  } catch (error) {
    const response = (error as { response?: { data?: unknown; status?: number } } | null)?.response
    const text = messageFromPayload(response?.data)
    if (text) {
      throw Object.assign(new Error(text), { status: response?.status, userMessage: text })
    }
    throw error
  }
}

export const notificationsApi = {
  /** 当前用户的订阅开关与已验证邮箱。 */
  getSubscription(): Promise<SubscriptionResponse> {
    return request<SubscriptionResponse>({ method: 'GET', url: '/subscriptions/me' })
  },

  /** 更新订阅开关（newsInApp / newsEmail / feedbackEmail 任意子集）。 */
  updateSubscription(payload: SubscriptionUpdate): Promise<SubscriptionResponse> {
    return request<SubscriptionResponse>({ method: 'PUT', url: '/subscriptions/me', data: payload })
  },

  /** 公开退订接口：凭邮件里的随机 token 关闭邮件通知（不自动调用）。 */
  unsubscribe(token: string, type: UnsubscribeType): Promise<UnsubscribeResult> {
    return request<UnsubscribeResult>({
      method: 'POST',
      url: '/subscriptions/unsubscribe',
      data: { token, type },
    })
  },

  /** 当前用户的站内通知（按时间倒序，分页）。 */
  listNotifications(params: { limit?: number; offset?: number } = {}): Promise<NotificationListResult> {
    return request<NotificationListResult>({ method: 'GET', url: '/notifications', params })
  },

  /** 标记单条通知为已读（仅本人）。 */
  markRead(id: string | number): Promise<MarkReadResult> {
    return request<MarkReadResult>({
      method: 'POST',
      url: `/notifications/${encodeURIComponent(String(id))}/read`,
    })
  },

  /** 把当前用户全部未读通知标为已读。 */
  markAllRead(): Promise<ReadAllResult> {
    return request<ReadAllResult>({ method: 'POST', url: '/notifications/read-all' })
  },
}
