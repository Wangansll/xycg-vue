import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { authApi } from '../api/auth'
import { isTwoFactorChallenge } from '../api/types'
import type {
  AuthUser,
  ChangePasswordPayload,
  LoginPayload,
  LoginResult,
  RegisterPayload,
} from '../api/types'

/**
 * “本机刚退出过登录”的标记（只存浏览器 localStorage，不是登录凭证）：
 * 退出后第三方（支付宝 / QQ）在浏览器里的登录态仍然存在，直接点第三方登录会被静默放行再次登入。
 * 登录页靠这个标记在点第三方登录前先弹确认，登录成功（密码 / 第三方 / 恢复会话）后清除。
 */
const SIGNED_OUT_KEY = 'xycg_signed_out_at'

export function markSignedOut(): void {
  try {
    localStorage.setItem(SIGNED_OUT_KEY, String(Date.now()))
  } catch {
    /* 存储不可用时忽略 */
  }
}

export function hasSignedOutMark(): boolean {
  try {
    return Boolean(localStorage.getItem(SIGNED_OUT_KEY))
  } catch {
    return false
  }
}

export function clearSignedOutMark(): void {
  try {
    localStorage.removeItem(SIGNED_OUT_KEY)
  } catch {
    /* 存储不可用时忽略 */
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const loading = ref(false)
  const initialized = ref(false)

  const isAuthenticated = computed(() => Boolean(user.value))
  let restoreInFlight: Promise<boolean> | null = null
  let authEpoch = 0

  async function restore(force = false): Promise<boolean> {
    if (initialized.value && !force) return isAuthenticated.value
    if (restoreInFlight) return restoreInFlight
    const epoch = authEpoch
    const task = (async () => {
      loading.value = true
      try {
        const next = await authApi.me()
        if (!next?.id) throw new Error('会话响应无效')
        // 跨标签登录态已经变化时，丢弃这个旧会话请求的迟到结果。
        if (epoch !== authEpoch) return isAuthenticated.value
        user.value = next
        clearSignedOutMark()
        return true
      } catch {
        if (epoch !== authEpoch) return isAuthenticated.value
        user.value = null
        return false
      } finally {
        initialized.value = true
        loading.value = false
      }
    })()
    restoreInFlight = task
    try {
      return await task
    } finally {
      if (restoreInFlight === task) restoreInFlight = null
    }
  }

  /**
   * 密码登录。普通登录返回 AuthUser 并写入 user/initialized；
   * 管理员开启两步验证时返回 TwoFactorChallenge（need2fa=true），此时不视为登录成功，
   * 不改动 user/initialized，由页面继续调用 verify2fa 完成第二步。
   */
  async function login(payload: LoginPayload): Promise<LoginResult> {
    loading.value = true
    try {
      const next = await authApi.login(payload)
      if (isTwoFactorChallenge(next)) {
        return next
      }
      if (!next?.id) throw new Error('登录响应无效')
      user.value = next
      initialized.value = true
      clearSignedOutMark()
      return next
    } finally {
      loading.value = false
    }
  }

  /** 两步验证第二步：成功后才写入 user 并标记 initialized，与普通登录一致。 */
  async function verify2fa(challengeId: string, code: string): Promise<AuthUser> {
    loading.value = true
    try {
      const next = await authApi.verify2fa(challengeId, code)
      if (!next?.id) throw new Error('验证响应无效')
      user.value = next
      initialized.value = true
      clearSignedOutMark()
      return next
    } finally {
      loading.value = false
    }
  }

  async function register(payload: RegisterPayload): Promise<AuthUser> {
    loading.value = true
    try {
      const next = await authApi.register(payload)
      if (!next?.id) throw new Error('注册响应无效')
      user.value = next
      initialized.value = true
      clearSignedOutMark()
      return next
    } finally {
      loading.value = false
    }
  }

  async function changePassword(payload: ChangePasswordPayload): Promise<void> {
    loading.value = true
    try {
      await authApi.changePassword(payload)
    } finally {
      loading.value = false
    }
  }

  async function logout(): Promise<void> {
    loading.value = true
    try {
      await authApi.logout()
    } finally {
      authEpoch += 1
      restoreInFlight = null
      user.value = null
      initialized.value = true
      loading.value = false
      markSignedOut()
    }
  }

  function clear(): void {
    authEpoch += 1
    restoreInFlight = null
    user.value = null
    initialized.value = true
  }

  /** 接收其它标签广播的登录态并立即切换；调用方随后用 /api/auth/me 校验。 */
  function applyExternalUser(next: AuthUser | null): void {
    authEpoch += 1
    restoreInFlight = null
    loading.value = false
    initialized.value = true
    user.value = next && next.id ? next : null
    if (user.value) clearSignedOutMark()
    else markSignedOut()
  }

  return {
    user,
    loading,
    initialized,
    isAuthenticated,
    restore,
    login,
    verify2fa,
    register,
    changePassword,
    logout,
    clear,
    applyExternalUser,
  }
})
