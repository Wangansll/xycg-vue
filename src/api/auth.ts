import { http, USE_MOCK } from './client'
import type {
  AdminUserItem,
  AuthProviders,
  AuthResponse,
  AuthUser,
  ChangePasswordPayload,
  LoginPayload,
  LoginResponse,
  LoginResult,
  RegisterPayload,
  ResetPasswordPayload,
  SendCodePayload,
  TwoFactorChallenge,
  TwoFactorDisablePayload,
  TwoFactorEnableResult,
  TwoFactorSetupResult,
  TwoFactorStatus,
} from './types'

const MOCK_SESSION_KEY = 'xycg_auth_mock_v1'
const MOCK_USERS_KEY = 'xycg_auth_mock_users_v1'
const MOCK_ADMIN_PASSWORD_KEY = 'xycg_auth_mock_admin_password_v1'
const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms))

function mockStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.sessionStorage
}

function demoAdmin(): AuthUser & { password: string } {
  return {
    id: 'demo-admin',
    username: import.meta.env.VITE_DEMO_ADMIN_USER || 'admin',
    name: '演示管理员',
    role: 'admin',
    password:
      mockStorage()?.getItem(MOCK_ADMIN_PASSWORD_KEY) ||
      import.meta.env.VITE_DEMO_ADMIN_PASSWORD ||
      'admin123',
  }
}

function mockAccounts(): Array<AuthUser & { password: string }> {
  const admin = demoAdmin()
  let saved: Array<AuthUser & { password: string }> = []
  try {
    const raw = mockStorage()?.getItem(MOCK_USERS_KEY)
    if (raw) saved = JSON.parse(raw)
  } catch {
    saved = []
  }
  return [admin, ...(Array.isArray(saved) ? saved : [])]
}

function mockPublic(account: AuthUser): AuthUser {
  return { id: account.id, username: account.username, name: account.name, role: account.role }
}

function mockLogin(payload: LoginPayload): AuthUser {
  const account = mockAccounts().find((item) => item.username === payload.username.trim())
  if (!account || account.password !== payload.password) {
    throw new Error('用户名或密码错误')
  }
  mockStorage()?.setItem(MOCK_SESSION_KEY, account.username)
  return mockPublic(account)
}

function mockRegister(payload: RegisterPayload): AuthUser {
  const username = payload.username.trim()
  const name =
    String(payload.name || '')
      .trim()
      .slice(0, 32) || username
  if (!/^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/.test(username)) {
    throw new Error('用户名需为 3-24 位中文、字母、数字或下划线')
  }
  const problem = passwordProblem(payload.password)
  if (problem) {
    throw new Error(problem)
  }
  const accounts = mockAccounts()
  if (accounts.some((item) => item.username === username)) {
    throw new Error('用户名已被注册，请换一个')
  }
  const account = {
    id: 'demo-user-' + Date.now(),
    username,
    name,
    role: 'user' as const,
    password: payload.password,
  }
  mockStorage()?.setItem(
    MOCK_USERS_KEY,
    JSON.stringify([...accounts.filter((item) => item.role === 'user'), account]),
  )
  mockStorage()?.setItem(MOCK_SESSION_KEY, username)
  return mockPublic(account)
}

function passwordProblem(password: string): string {
  if (password.length < 8 || password.length > 72) return '密码长度需为 8-72 位'
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return '密码至少包含字母和数字'
  return ''
}

function mockChangePassword(payload: ChangePasswordPayload): void {
  const session = mockStorage()?.getItem(MOCK_SESSION_KEY)
  if (!session) throw Object.assign(new Error('未登录'), { status: 401 })
  const account = mockAccounts().find(
    (item) => item.username === (session === '1' ? demoAdmin().username : session),
  )
  if (!account) throw Object.assign(new Error('未登录'), { status: 401 })
  if (account.password !== payload.currentPassword) throw new Error('当前密码不正确')
  const problem = passwordProblem(payload.newPassword)
  if (problem) throw new Error(problem)
  if (payload.currentPassword === payload.newPassword) throw new Error('新密码不能与当前密码相同')
  if (account.id === 'demo-admin') {
    mockStorage()?.setItem(MOCK_ADMIN_PASSWORD_KEY, payload.newPassword)
    return
  }
  const next = mockAccounts()
    .filter((item) => item.role === 'user')
    .map((item) => (item.id === account.id ? { ...item, password: payload.newPassword } : item))
  mockStorage()?.setItem(MOCK_USERS_KEY, JSON.stringify(next))
}

function mockAdminUsers(): AdminUserItem[] {
  return mockAccounts().map((item) => ({
    id: item.id,
    username: item.username,
    name: item.name,
    role: item.role,
    status: 1,
    lastLoginAt: '',
    createdAt: '',
  }))
}

function mockMe(): AuthUser {
  const session = mockStorage()?.getItem(MOCK_SESSION_KEY)
  if (!session) throw Object.assign(new Error('未登录'), { status: 401 })
  const account = session === '1' ? demoAdmin() : mockAccounts().find((item) => item.username === session)
  if (!account) throw Object.assign(new Error('未登录'), { status: 401 })
  return mockPublic(account)
}

function toTwoFactorChallenge(data: LoginResponse): TwoFactorChallenge | null {
  if (!data || data.need2fa !== true) return null
  const challengeId = typeof data.challengeId === 'string' ? data.challengeId.trim() : ''
  if (!challengeId) throw new Error('登录响应无效')
  const challenge: TwoFactorChallenge = { need2fa: true, challengeId }
  if (typeof data.expiresAt === 'string' && data.expiresAt) challenge.expiresAt = data.expiresAt
  if (typeof data.expiresIn === 'number' && Number.isFinite(data.expiresIn)) {
    challenge.expiresIn = data.expiresIn
  }
  return challenge
}

export const authApi = {
  async login(payload: LoginPayload): Promise<LoginResult> {
    if (USE_MOCK) {
      await wait()
      return mockLogin(payload)
    }
    const { data } = await http.post<LoginResponse>('/auth/login', payload)
    const challenge = toTwoFactorChallenge(data)
    if (challenge) return challenge
    if (!data || !data.user) throw new Error('登录响应无效')
    return data.user
  },

  /** 两步验证第二步：提交 challengeId + 6 位动态码或 10 位备用码，成功后才建立会话。 */
  async verify2fa(challengeId: string, code: string): Promise<AuthUser> {
    if (USE_MOCK) {
      await wait()
      throw new Error('本地 Mock 未启用两步验证，请连接真实后端测试')
    }
    const { data } = await http.post<AuthResponse>('/auth/2fa/verify', { challengeId, code })
    if (!data || !data.user?.id) throw new Error('验证响应无效')
    return data.user
  },

  async twoFactorStatus(): Promise<TwoFactorStatus> {
    if (USE_MOCK) {
      await wait(30)
      return { enabled: false, pending: false }
    }
    const { data } = await http.get<TwoFactorStatus & { ok?: boolean }>('/auth/2fa/status')
    return {
      enabled: Boolean(data?.enabled),
      pending: Boolean(data?.pending),
    }
  },

  async setupTwoFactor(): Promise<TwoFactorSetupResult> {
    if (USE_MOCK) {
      await wait()
      throw new Error('本地 Mock 未启用两步验证，请连接真实后端测试')
    }
    const { data } = await http.post<TwoFactorSetupResult & { ok?: boolean }>('/auth/2fa/setup', {})
    if (!data || typeof data.secret !== 'string' || !data.secret || typeof data.otpauthUrl !== 'string') {
      throw new Error('生成密钥响应无效')
    }
    return data
  },

  async enableTwoFactor(code: string): Promise<TwoFactorEnableResult> {
    if (USE_MOCK) {
      await wait()
      throw new Error('本地 Mock 未启用两步验证，请连接真实后端测试')
    }
    const { data } = await http.post<TwoFactorEnableResult & { ok?: boolean }>('/auth/2fa/enable', { code })
    if (!data || data.enabled !== true || !Array.isArray(data.backupCodes) || !data.backupCodes.length) {
      throw new Error('启用两步验证响应无效')
    }
    return { enabled: true, backupCodes: data.backupCodes }
  },

  async disableTwoFactor(payload: TwoFactorDisablePayload): Promise<void> {
    if (USE_MOCK) {
      await wait()
      throw new Error('本地 Mock 未启用两步验证，请连接真实后端测试')
    }
    await http.post('/auth/2fa/disable', payload)
  },

  async register(payload: RegisterPayload): Promise<AuthUser> {
    if (USE_MOCK) {
      await wait()
      return mockRegister(payload)
    }
    const { data } = await http.post<AuthResponse>('/auth/register', payload)
    return data.user
  },

  async changePassword(payload: ChangePasswordPayload): Promise<void> {
    if (USE_MOCK) {
      await wait()
      mockChangePassword(payload)
      return
    }
    await http.post('/auth/password', payload)
  },

  async me(): Promise<AuthUser> {
    if (USE_MOCK) {
      await wait(50)
      return mockMe()
    }
    const { data } = await http.get<AuthResponse>('/auth/me')
    return data.user
  },

  async logout(): Promise<void> {
    if (USE_MOCK) {
      mockStorage()?.removeItem(MOCK_SESSION_KEY)
      return
    }
    await http.post('/auth/logout')
  },

  async adminUsers(q = ''): Promise<AdminUserItem[]> {
    if (USE_MOCK) {
      await wait(60)
      const keyword = q.trim().toLowerCase()
      return mockAdminUsers().filter(
        (item) =>
          !keyword ||
          item.username.toLowerCase().includes(keyword) ||
          item.name.toLowerCase().includes(keyword),
      )
    }
    const { data } = await http.get<{ users: AdminUserItem[] }>('/auth/admin/users', {
      params: q.trim() ? { q: q.trim() } : undefined,
    })
    return data.users
  },

  async setUserStatus(id: string, status: number): Promise<void> {
    if (USE_MOCK) {
      await wait(60)
      return
    }
    await http.post(`/auth/admin/users/${encodeURIComponent(id)}/status`, { status })
  },

  async resetUserPassword(id: string): Promise<{ password?: string; generated: boolean }> {
    if (USE_MOCK) {
      await wait(60)
      return { password: 'Xycg-' + Math.random().toString(16).slice(2, 10) + '9', generated: true }
    }
    const { data } = await http.post<{ password?: string; generated: boolean }>(
      `/auth/admin/users/${encodeURIComponent(id)}/reset-password`,
      {},
    )
    return data
  },

  async deleteUser(id: string): Promise<void> {
    if (USE_MOCK) {
      await wait(60)
      return
    }
    await http.delete(`/auth/admin/users/${encodeURIComponent(id)}`)
  },

  async providers(): Promise<AuthProviders> {
    if (USE_MOCK) {
      await wait(30)
      return {
        email: false,
        oauth: { qq: false, alipay: false },
        inviteRequired: false,
        requireVerifiedContact: false,
      }
    }
    const { data } = await http.get<AuthProviders & { ok: boolean }>('/auth/providers')
    return data
  },

  async sendCode(payload: SendCodePayload): Promise<void> {
    if (USE_MOCK) {
      await wait()
      throw new Error('本地 Mock 未配置邮箱发送，请使用真实后端测试')
    }
    await http.post('/auth/send-code', payload)
  },

  async resetPassword(payload: ResetPasswordPayload): Promise<void> {
    if (USE_MOCK) {
      await wait()
      throw new Error('本地 Mock 不支持重置密码，请使用真实后端')
    }
    await http.post('/auth/reset-password', payload)
  },
}
