import type { Opportunity } from '../types/site'

/** 截止时效状态：未截止 / 7 天内即将截止 / 已截止 / 无日期或解析失败 */
export type DeadlineStatus = 'open' | 'soon' | 'closed' | 'unknown'

export interface DeadlineInfo {
  status: DeadlineStatus
  /** 剩余天数；无日期或解析失败时为 null */
  daysLeft: number | null
  /** 解析出的本地零点日期；解析失败为 null */
  date: Date | null
  /** 原始截止字符串 */
  raw: string
  /** 卡片与筛选展示文案 */
  label: string
}

export interface CareerFilters {
  /** 类型，匹配 kindName；空串表示不限 */
  kind: string
  /** 方向/地区，匹配 dirs 中的一项；空串表示不限 */
  dir: string
  /** 面向对象，匹配 target 原文；空串表示不限 */
  target: string
  /** 时效状态；空串表示不限 */
  deadline: DeadlineStatus | ''
  /** 关键词，命中标题/企业/摘要 */
  keyword: string
  /** 企业，匹配 org；空串表示不限 */
  org: string
}

export type CareerSortMode = 'deadline' | 'kind'

/** 7 天内截止视为「即将截止」 */
export const SOON_WINDOW_DAYS = 7

export const EMPTY_FILTERS: CareerFilters = {
  kind: '',
  dir: '',
  target: '',
  deadline: '',
  keyword: '',
  org: '',
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function toLocalDate(year: number, month: number, day: number): Date | null {
  if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(year, month - 1, day)
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

/**
 * 解析截止日期。支持：
 * - `YYYY-MM-DD` / `YYYY/M/D` / `YYYY年M月D日`
 * - `M月D日`：今年已过则顺延到下一年；
 * - 常年开放、每年批次、随批次开放等非日期表述，以及空值/乱码，一律返回 null，不抛错。
 */
export function parseDeadline(raw: string | undefined, now: Date = new Date()): Date | null {
  const text = String(raw ?? '').trim()
  if (!text) return null

  const iso = text.match(/^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/)
  if (iso) {
    return toLocalDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  }

  const cn = text.match(/^(\d{1,2})\s*月\s*(\d{1,2})\s*日/)
  if (cn) {
    const month = Number(cn[1])
    const day = Number(cn[2])
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    let year = now.getFullYear()
    const candidate = new Date(year, month - 1, day)
    if (candidate.getMonth() !== month - 1 || candidate.getDate() !== day) return null
    if (candidate.getTime() < startOfDay(now).getTime()) year += 1
    return toLocalDate(year, month, day)
  }

  return null
}

/** 两个本地日期之间相差的整天数；date 晚于 now 为正。 */
export function daysUntil(date: Date, now: Date = new Date()): number {
  return Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86400000)
}

/** 计算单条岗位的时效信息；解析失败降级为「截止未标注」，不崩溃。 */
export function deadlineInfo(opp: Opportunity, now: Date = new Date()): DeadlineInfo {
  const raw = String(opp.d ?? '').trim()
  const date = parseDeadline(raw, now)
  if (!date) {
    return { status: 'unknown', daysLeft: null, date: null, raw, label: '截止未标注' }
  }
  const daysLeft = daysUntil(date, now)
  if (daysLeft < 0) {
    return { status: 'closed', daysLeft, date, raw, label: '已截止' }
  }
  if (daysLeft <= SOON_WINDOW_DAYS) {
    return { status: 'soon', daysLeft, date, raw, label: daysLeft === 0 ? '今日截止' : '即将截止' }
  }
  return { status: 'open', daysLeft, date, raw, label: `剩 ${daysLeft} 天` }
}

/** 多维筛选：各条件之间为「且」关系；空条件不参与过滤；不改原数组。 */
export function filterOpportunities(
  list: Opportunity[],
  filters: CareerFilters,
  now: Date = new Date(),
): Opportunity[] {
  const keyword = filters.keyword.trim().toLowerCase()
  return list.filter((item) => {
    if (filters.kind && (item.kindName || '') !== filters.kind) return false
    if (filters.dir && !(item.dirs || []).includes(filters.dir)) return false
    if (filters.target && (item.target || '') !== filters.target) return false
    if (filters.org && (item.org || '') !== filters.org) return false
    if (filters.deadline && deadlineInfo(item, now).status !== filters.deadline) return false
    if (keyword) {
      const haystack = [item.title, item.org, item.sum]
        .map((value) => String(value ?? '').toLowerCase())
        .join(' ')
      if (!haystack.includes(keyword)) return false
    }
    return true
  })
}

const STATUS_RANK: Record<DeadlineStatus, number> = { soon: 0, open: 1, unknown: 2, closed: 3 }

/**
 * 排序：
 * - deadline（默认）：即将截止 → 未截止 → 未标注 → 已截止；同组内有日期的按截止时间升序，已截止组按关闭时间倒序（最近关闭在前）；
 * - kind：先按类型分组，组内再按时效排序。
 */
export function sortOpportunities(
  list: Opportunity[],
  mode: CareerSortMode = 'deadline',
  now: Date = new Date(),
): Opportunity[] {
  const scored = list.map((item, index) => ({ item, index, info: deadlineInfo(item, now) }))
  scored.sort((a, b) => {
    if (mode === 'kind') {
      const kindA = a.item.kindName || '未标注'
      const kindB = b.item.kindName || '未标注'
      if (kindA !== kindB) return kindA.localeCompare(kindB, 'zh')
    }
    const rank = STATUS_RANK[a.info.status] - STATUS_RANK[b.info.status]
    if (rank !== 0) return rank
    const timeA = a.info.date?.getTime() ?? null
    const timeB = b.info.date?.getTime() ?? null
    if (timeA === null && timeB === null) return a.index - b.index
    if (timeA === null) return 1
    if (timeB === null) return -1
    if (timeA !== timeB) {
      const closed = a.info.status === 'closed'
      return closed ? timeB - timeA : timeA - timeB
    }
    return a.index - b.index
  })
  return scored.map((entry) => entry.item)
}

export interface OrgAggregate {
  org: string
  count: number
  /** 最近一个可解析截止日期的剩余天数；全组无日期为 null */
  minDays: number | null
  nearestDate: Date | null
  nearestLabel: string
}

/** 按企业（org）聚合岗位数量与最近截止时间；同名企业合并。 */
export function aggregateByOrg(list: Opportunity[], now: Date = new Date()): OrgAggregate[] {
  const map = new Map<string, OrgAggregate>()
  for (const item of list) {
    const org = String(item.org || '').trim() || '未标注机构'
    const info = deadlineInfo(item, now)
    const entry = map.get(org)
    if (!entry) {
      map.set(org, {
        org,
        count: 1,
        minDays: info.daysLeft,
        nearestDate: info.date,
        nearestLabel: info.label,
      })
      continue
    }
    entry.count += 1
    if (info.date && (entry.nearestDate === null || info.date.getTime() < entry.nearestDate.getTime())) {
      entry.nearestDate = info.date
      entry.minDays = info.daysLeft
      entry.nearestLabel = info.label
    }
  }
  return [...map.values()].sort(
    (a, b) =>
      b.count - a.count ||
      (a.minDays ?? Number.POSITIVE_INFINITY) - (b.minDays ?? Number.POSITIVE_INFINITY) ||
      a.org.localeCompare(b.org, 'zh'),
  )
}

/** 类型筛选项（含数量），按出现顺序去重。 */
export function kindOptions(list: Opportunity[]): { name: string; count: number }[] {
  const map = new Map<string, number>()
  for (const item of list) {
    const name = item.kindName || '未标注'
    map.set(name, (map.get(name) ?? 0) + 1)
  }
  return [...map.entries()].map(([name, count]) => ({ name, count }))
}

/** 方向/地区筛选项，去重保序。 */
export function dirOptions(list: Opportunity[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of list) {
    for (const dir of item.dirs || []) {
      const value = String(dir || '').trim()
      if (value && !seen.has(value)) {
        seen.add(value)
        result.push(value)
      }
    }
  }
  return result
}

/** 面向对象筛选项（学历/届别等原文），去重保序。 */
export function targetOptions(list: Opportunity[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of list) {
    const value = String(item.target || '').trim()
    if (value && !seen.has(value)) {
      seen.add(value)
      result.push(value)
    }
  }
  return result
}
