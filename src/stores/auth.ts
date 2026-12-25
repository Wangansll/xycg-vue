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

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const loading = ref(false)
  const initialized = ref(false)

  const isAuthenticated = computed(() => Boolean(user.value))

  async function restore(force = false): Promise<boolean> {
    if (initialized.value && !force) return isAuthenticated.value
    loading.value = true
    try {
      const next = await authApi.me()
      if (!next?.id) throw new Error('会话响应无效')
      user.value = next
      return true
    } catch {
      user.value = null
      return false
    } finally {
      initialized.value = true
      loading.value = false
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
      user.value = null
      initialized.value = true
      loading.value = false
    }
  }

  function clear(): void {
    user.value = null
    initialized.value = true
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
  }
})
