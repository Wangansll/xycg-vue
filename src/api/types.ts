export type NewsStatus = 'published' | 'draft'

export type AuthRole = 'admin' | 'editor' | 'user'

export interface AuthUser {
  id: string
  username: string
  name: string
  role: AuthRole
  /** 已绑定并验证的邮箱（后端 /api/auth/me 与登录响应返回；未绑定为空串）。 */
  email?: string
  /** 是否已绑定已验证邮箱；普通账号为 false 时会被强制带到 /bind-email。 */
  emailVerified?: boolean
}

export interface LoginPayload {
  username: string
  password: string
}

export interface RegisterPayload {
  username: string
  name?: string
  password: string
  inviteCode?: string
  email?: string
  emailCode?: string
}

export interface ChangePasswordPayload {
  currentPassword: string
  newPassword: string
}

export interface SendCodePayload {
  email: string
  purpose?: 'register' | 'reset'
}

export interface ResetPasswordPayload {
  email: string
  code: string
  newPassword: string
  confirmPassword?: string
}

export interface AuthProviders {
  email: boolean
  oauth: {
    qq: boolean
    alipay: boolean
  }
  inviteRequired: boolean
  requireVerifiedContact: boolean
}

export interface AdminUserItem {
  id: string
  username: string
  name: string
  role: AuthRole
  status: number
  lastLoginAt: string
  createdAt: string
}

export interface AuthResponse {
  user: AuthUser
}

/** 管理员已开启两步验证：密码校验通过，但尚未建立会话，需要再提交 6 位动态码或备用码。 */
export interface TwoFactorChallenge {
  need2fa: true
  challengeId: string
  expiresAt?: string
  expiresIn?: number
}

/**
 * POST /api/auth/login 的响应：
 *   - 普通登录：{ ok: true, user }
 *   - 管理员已启用两步验证：{ ok: true, need2fa: true, challengeId, expiresAt, expiresIn }（无 user、无 Cookie）
 */
export interface LoginResponse {
  ok?: boolean
  user?: AuthUser
  need2fa?: boolean
  challengeId?: string
  expiresAt?: string
  expiresIn?: number
}

/** authApi.login / auth.login 的返回值：成功登录的 AuthUser，或待完成两步验证的挑战。 */
export type LoginResult = AuthUser | TwoFactorChallenge

/** 类型守卫：区分「需完成两步验证」与真正登录成功的 AuthUser。 */
export function isTwoFactorChallenge(result: LoginResult | null | undefined): result is TwoFactorChallenge {
  return Boolean(
    result &&
    typeof result === 'object' &&
    'need2fa' in result &&
    (result as TwoFactorChallenge).need2fa === true,
  )
}

export interface TwoFactorStatus {
  enabled: boolean
  pending: boolean
}

export interface TwoFactorSetupResult {
  secret: string
  otpauthUrl: string
  issuer: string
  account?: string
}

export interface TwoFactorEnableResult {
  enabled: true
  backupCodes: string[]
}

export interface TwoFactorDisablePayload {
  password: string
  code: string
}

export interface NewsCategory {
  id: string
  name: string
  slug: string
  description?: string
  children?: NewsCategory[]
}

export interface NewsComment {
  id: string
  author: string
  content: string
  createdAt: string
  replies?: NewsComment[]
}

export interface NewsItem {
  id: string
  title: string
  summary: string
  content: string
  categoryId: string
  author: string
  /** 公开来源名称，例如「融媒体中心 教务处」；后台自建新闻可为空。 */
  sourceName?: string
  /** 公开来源原文链接；为空时详情页不显示「查看原文」。 */
  sourceUrl?: string
  cover?: string
  tags: string[]
  publishedAt: string
  updatedAt: string
  status: NewsStatus
  featured?: boolean
  views: number
  comments: NewsComment[]
}

export interface NewsPayload {
  title: string
  summary: string
  content: string
  categoryId: string
  author: string
  sourceName?: string
  sourceUrl?: string
  cover?: string
  tags: string[]
  publishedAt: string
  status: NewsStatus
  featured?: boolean
}

export interface NewsListParams {
  page?: number
  pageSize?: number
  q?: string
  categoryId?: string
  /** 内容专题：学校、东盟、广西、吉利。与 categoryId 可叠加。 */
  topic?: NewsTopic
  status?: NewsStatus | 'all'
  /** 列表排序：new=按发布时间（默认），hot=按浏览量。服务端未实现时忽略该参数。 */
  sort?: 'new' | 'hot'
}

export type NewsTopic = 'school' | 'asean' | 'guangxi' | 'geely'

export interface NewsListResult {
  items: NewsItem[]
  total: number
  page: number
  pageSize: number
}

export interface NewsViewResult {
  id: string
  views: number
}

export interface NewsCategoryNode extends NewsCategory {
  depth: number
  path: string
}
