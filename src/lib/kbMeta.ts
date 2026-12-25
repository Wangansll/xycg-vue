import type { KbItem, KbStatus } from '../types/site'

/** 新近阈值：更新日期距今天数 ≤ 180 天记为 fresh */
export const FRESH_MAX_DAYS = 180
/** 偏旧阈值：181–365 天记为 aging，超过 365 天记为 stale */
export const AGING_MAX_DAYS = 365

const DATE_RE =
  /(\d{4})\s*年\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日?)?|(\d{4})-(\d{1,2})(?!\d)(?:-(\d{1,2}))?(?!\d)/g

/** 补零到两位 */
function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function isValidDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12) return false
  if (day < 1 || day > 31) return false
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

/**
 * 归一化日期为 YYYY-MM-DD。
 * 支持：2025-10-01、2025-10、2025年10月、2025年10月1日；
 * 只到年/月的线索归化为当年/当月 01 日。无法解析时返回 undefined。
 */
export function normalizeDate(input?: string): string | undefined {
  if (!input) return undefined
  const text = input.trim()
  if (!text) return undefined

  const match = DATE_RE.exec(text)
  DATE_RE.lastIndex = 0
  if (!match) return undefined

  let year: number
  let month: number | undefined
  let day: number | undefined
  if (match[1]) {
    year = Number(match[1])
    month = Number(match[2])
    day = match[3] ? Number(match[3]) : undefined
  } else {
    year = Number(match[4])
    month = Number(match[5])
    day = match[6] ? Number(match[6]) : undefined
  }

  if (!year || year < 1970 || year > 2100) return undefined
  month = month ?? 1
  day = day ?? 1
  if (!isValidDate(year, month, day)) return undefined
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/** 从标题/正文等自由文本里抽取第一个可识别日期，归一化为 YYYY-MM-DD。 */
export function extractDate(text?: string): string | undefined {
  if (!text) return undefined
  const match = DATE_RE.exec(text)
  DATE_RE.lastIndex = 0
  if (!match) return undefined
  const hit = match[1] ? match[0] : match[0]
  return normalizeDate(hit)
}

/**
 * 来源渠道映射：学校官网 → 官网；学校下发文件 → 校内文件；其余（公众号、平台、站内整理等）→ 站内整理。
 */
export function sourceFromChannel(ch?: string): string {
  const channel = (ch || '').trim()
  if (channel === '学校官网') return '官网'
  if (channel === '学校下发文件') return '校内文件'
  return '站内整理'
}

/** 适用范围兜底：正文或标题明确涉及信息工程学院时写该院，否则全校。 */
export function scopeFromText(...parts: Array<string | undefined>): string {
  const text = parts.filter(Boolean).join(' ')
  if (text.includes('信息工程学院')) return '信息工程学院'
  return '全校'
}

/** 计算更新日期距今天数；无日期或解析失败返回 undefined。 */
export function daysSince(updatedAt?: string, now: Date = new Date()): number | undefined {
  if (!updatedAt) return undefined
  const target = new Date(`${updatedAt}T00:00:00`)
  if (Number.isNaN(target.getTime())) return undefined
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const diff = Math.round((today.getTime() - target.getTime()) / 86_400_000)
  return diff
}

/**
 * 时效判定：
 * - 无日期 → unknown
 * - ≤ 180 天 → fresh
 * - 181–365 天 → aging
 * - > 365 天 → stale
 * 传入固定 now 便于单测，避免随当前日期漂移。
 */
export function classifyStatus(updatedAt?: string, now: Date = new Date()): KbStatus {
  const days = daysSince(updatedAt, now)
  if (days === undefined) return 'unknown'
  if (days < 0) return 'fresh'
  if (days <= FRESH_MAX_DAYS) return 'fresh'
  if (days <= AGING_MAX_DAYS) return 'aging'
  return 'stale'
}

export interface ResolvedKbMeta {
  source: string
  scope: string
  publishedAt?: string
  updatedAt?: string
  collectedAt?: string
  status: KbStatus
  daysSinceUpdate?: number
}

/**
 * 汇总条目元数据：优先使用条目已带字段；来源、适用范围按规则兜底；
 * 状态以 updatedAt 实时判定为准，条目自带 status 仅作为无日期时的回退。
 */
export function resolveMeta(item: KbItem, now: Date = new Date()): ResolvedKbMeta {
  const source = item.source || sourceFromChannel(item.s?.ch)
  const scope = item.scope || scopeFromText(item.t, item.c)
  const status = classifyStatus(item.updatedAt, now)
  const daysSinceUpdate = daysSince(item.updatedAt, now)

  return {
    source,
    scope,
    publishedAt: item.publishedAt,
    updatedAt: item.updatedAt,
    collectedAt: item.collectedAt,
    status: status === 'unknown' ? item.status || 'unknown' : status,
    daysSinceUpdate,
  }
}

/** 日期展示文案：YYYY-MM-DD → 2025-10-01；无日期返回空串。 */
export function formatDateLabel(date?: string): string {
  if (!date) return ''
  return normalizeDate(date) || ''
}

/** 状态对应的弱化标签文案。 */
export function statusChip(status: KbStatus): string {
  switch (status) {
    case 'fresh':
      return '资料较新'
    case 'aging':
      return '信息偏旧'
    case 'stale':
      return '信息可能过期'
    case 'unknown':
      return '时效待核'
  }
}

/** 详情页摘要区的时效提示文案；fresh 返回空串。 */
export function statusNotice(meta: ResolvedKbMeta): string {
  switch (meta.status) {
    case 'aging':
      return `该条目距今已约 ${meta.daysSinceUpdate ?? 0} 天未更新，引用前建议核对原文最新口径。`
    case 'stale':
      return `该条目距今已超过 ${AGING_MAX_DAYS} 天未更新，信息可能过期，办理前务必核对原文与最新通知。`
    case 'unknown':
      return '本站未收录该条目的更新时间，内容请以官网或当期通知为准，引用前先核对原文。'
    case 'fresh':
      return ''
  }
}
