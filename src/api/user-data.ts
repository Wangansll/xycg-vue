import { http } from './client'
import type { SavedItem } from '../types/site'
import type { Course } from '../lib/timetable'
import type { GuideProgressMap } from '../stores/guideProgress'

/**
 * 个人数据云同步 API（/api/user-data）。
 *
 * 契约（与 server/user-data.cjs 对齐）：
 * - GET    /user-data -> 200 { ok:true, data:<object|null>, revision:<int>, updatedAt:<string|null> }
 * - PUT    /user-data body { data:<object>, baseRevision?:<number> }
 *          200 { ok:true, data, revision, updatedAt }
 *          409 { ok:false, code:'conflict', error, data, revision, updatedAt }
 * - DELETE /user-data -> 200 { ok:true }
 *
 * 409 用 UserDataRequestError 抛出：status=409、code='conflict'，并保留服务端返回的
 * data / revision / updatedAt，调用方可以直接用最新云端快照回灌本地后更新基准版本，避免无限重试。
 */

export interface UserDataProfile {
  name: string
  klass: string
}

export interface UserDataTimetable {
  list: Course[]
  week: number
}

export interface UserDataFavorites {
  kb: SavedItem[]
  dish: SavedItem[]
  opp: SavedItem[]
}

/** GPA 计算器的一行，与 GpaView 写入 localStorage 的结构一致（均为字符串字段）。 */
export interface GpaRow {
  id: string
  name: string
  credit: string
  score: string
}

/**
 * /api/user-data 的整体快照。gpa、guideProgress 是后端契约里的可选字段；
 * 本客户端始终会带上（空数据发 [] / {}），这样「清空」也能同步到其他设备。
 * 发送前会按后端白名单裁剪字段与长度，见 src/lib/cloudSync.ts。
 */
export interface UserCloudData {
  profile: UserDataProfile
  timetable: UserDataTimetable
  favorites: UserDataFavorites
  history: SavedItem[]
  gpa?: GpaRow[]
  guideProgress?: GuideProgressMap
}

export interface UserDataGetResult {
  ok: true
  data: UserCloudData | null
  revision: number
  updatedAt: string | null
}

export interface UserDataPutResult {
  ok: true
  data: UserCloudData
  revision: number
  updatedAt: string | null
}

export interface UserDataRequestErrorInit {
  message: string
  status?: number
  code?: string
  data?: UserCloudData | null
  revision?: number
  updatedAt?: string | null
  retryable?: boolean
}

/**
 * /api/user-data 的统一错误。
 * 409 冲突时保留服务端最新快照（data / revision / updatedAt）；也可以通过 isConflict 判断。
 */
export class UserDataRequestError extends Error {
  readonly status: number | undefined
  readonly code: string | undefined
  readonly data: UserCloudData | null | undefined
  readonly revision: number | undefined
  readonly updatedAt: string | null | undefined
  /** 网络错误、429、5xx 才值得短暂退避后重试一次；4xx 与本地校验错误不重试。 */
  readonly retryable: boolean

  constructor(init: UserDataRequestErrorInit) {
    super(init.message)
    this.name = 'UserDataRequestError'
    this.status = init.status
    this.code = init.code
    this.data = init.data
    this.revision = init.revision
    this.updatedAt = init.updatedAt
    this.retryable =
      init.retryable ?? (init.status === undefined || init.status === 429 || init.status >= 500)
  }

  get isConflict(): boolean {
    return this.status === 409 || this.code === 'conflict'
  }

  get isUnauthorized(): boolean {
    return this.status === 401
  }
}

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function revisionOf(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : fallback
}

function updatedAtOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** 把响应里的 data 归一成「对象或 null」；既不是对象也不是 null 时按响应异常处理。 */
function dataOf(value: unknown): UserCloudData | null {
  if (value === null || value === undefined) return null
  const record = asRecord(value)
  if (!record) {
    throw new UserDataRequestError({
      message: '云端数据格式异常',
      code: 'invalid_response',
      retryable: false,
    })
  }
  return record as unknown as UserCloudData
}

/** 优先用后端的中文 error/message；没有正文时按状态码给出可读的兜底文案。 */
function failureMessage(
  status: number | undefined,
  body: UnknownRecord | null,
  error: unknown,
  fallback: string,
): string {
  const fromBody = textOf(body?.error) || textOf(body?.message)
  if (fromBody) return fromBody
  if (status === 409) return '云端数据已在其他设备更新'
  if (status === 401) return '登录状态已失效，请重新登录'
  if (status === 403) return '没有权限访问云端数据'
  if (status === 404) return '云同步服务暂不可用，请稍后重试'
  if (status === 413) return '数据过大，无法同步到云端'
  if (status === 429) return '请求过于频繁，请稍后重试'
  if (status !== undefined && status >= 500) return '云端服务暂时不可用，请稍后重试'
  if (status === undefined) {
    // 没有 response 通常是断网、超时或跨域被拦截；不把 axios 的英文 "Network Error" 展示给用户。
    const raw = error instanceof Error ? error.message : ''
    if (/timeout/i.test(raw)) return '云端响应超时，请稍后重试'
    return '网络不可用，请检查网络后重试'
  }
  const candidate =
    error && typeof error === 'object' ? (error as { userMessage?: unknown }).userMessage : undefined
  const fromError = textOf(candidate)
  return fromError || fallback
}

function toRequestError(error: unknown, fallback: string): UserDataRequestError {
  if (error instanceof UserDataRequestError) return error
  const err: UnknownRecord = asRecord(error) ?? {}
  const response = asRecord(err.response)
  const rawStatus = response?.status ?? err.status
  const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : undefined
  const body = asRecord(response?.data)
  const code = textOf(body?.code) || undefined
  const conflict = status === 409 || code === 'conflict'

  let data: UserCloudData | null | undefined
  if (body && Object.prototype.hasOwnProperty.call(body, 'data')) {
    if (body.data === null) data = null
    else if (asRecord(body.data)) data = body.data as unknown as UserCloudData
  }
  const revision = body ? revisionOf(body.revision, Number.NaN) : Number.NaN
  const hasUpdatedAt = Boolean(body && Object.prototype.hasOwnProperty.call(body, 'updatedAt'))

  return new UserDataRequestError({
    message: failureMessage(status, body, error, fallback),
    status,
    code: conflict ? 'conflict' : code,
    data,
    revision: Number.isFinite(revision) ? revision : undefined,
    updatedAt: hasUpdatedAt ? updatedAtOf(body?.updatedAt) : undefined,
    retryable: status === undefined || status === 429 || status >= 500,
  })
}

export const userDataApi = {
  /** 读取当前登录用户的云端快照；云端无记录时 data=null、revision=0、updatedAt=null。 */
  async get(expectedUserId: string): Promise<UserDataGetResult> {
    let payload: UnknownRecord | null
    try {
      const { data } = await http.get<unknown>('/user-data', {
        headers: { 'x-xycg-user': expectedUserId },
      })
      payload = asRecord(data)
    } catch (error) {
      throw toRequestError(error, '读取云端数据失败')
    }
    if (!payload) {
      throw new UserDataRequestError({
        message: '云端响应格式异常',
        code: 'invalid_response',
        retryable: false,
      })
    }
    if (payload.ok === false) {
      throw new UserDataRequestError({
        message: textOf(payload.error) || textOf(payload.message) || '读取云端数据失败',
        code: textOf(payload.code) || undefined,
        retryable: false,
      })
    }
    return {
      ok: true,
      data: dataOf(payload.data),
      revision: revisionOf(payload.revision),
      updatedAt: updatedAtOf(payload.updatedAt),
    }
  },

  /**
   * 保存整体快照。
   * - 传 baseRevision：乐观锁；服务端版本不一致时返回 409（抛 UserDataRequestError，带最新数据）。
   * - 不传 baseRevision：最后写入覆盖（用于“立即同步”强制以本机为准）。
   */
  async put(
    data: UserCloudData,
    baseRevision: number | undefined,
    expectedUserId: string,
  ): Promise<UserDataPutResult> {
    const body: { data: UserCloudData; baseRevision?: number } = { data }
    if (typeof baseRevision === 'number' && Number.isFinite(baseRevision)) {
      body.baseRevision = Math.max(0, Math.floor(baseRevision))
    }
    let payload: UnknownRecord | null
    try {
      const { data: raw } = await http.put<unknown>('/user-data', body, {
        headers: { 'x-xycg-user': expectedUserId },
      })
      payload = asRecord(raw)
    } catch (error) {
      throw toRequestError(error, '保存云端数据失败')
    }
    if (!payload) {
      throw new UserDataRequestError({
        message: '云端响应格式异常',
        code: 'invalid_response',
        retryable: false,
      })
    }
    if (payload.ok === false) {
      throw new UserDataRequestError({
        message: textOf(payload.error) || textOf(payload.message) || '保存云端数据失败',
        code: textOf(payload.code) || undefined,
        retryable: false,
      })
    }
    return {
      ok: true,
      data: dataOf(payload.data) ?? data,
      revision: revisionOf(payload.revision, body.baseRevision === undefined ? 1 : body.baseRevision + 1),
      updatedAt: updatedAtOf(payload.updatedAt),
    }
  },

  /** 删除当前登录用户的云端数据；本机数据不受影响。 */
  async delete(expectedUserId: string, stepUpTicket: string): Promise<void> {
    let payload: UnknownRecord | null
    try {
      const { data } = await http.delete<unknown>('/user-data', {
        headers: { 'x-xycg-user': expectedUserId, 'x-stepup-ticket': stepUpTicket },
      })
      payload = asRecord(data)
    } catch (error) {
      throw toRequestError(error, '删除云端数据失败')
    }
    if (payload && payload.ok === false) {
      throw new UserDataRequestError({
        message: textOf(payload.error) || textOf(payload.message) || '删除云端数据失败',
        code: textOf(payload.code) || undefined,
        retryable: false,
      })
    }
  },
}
