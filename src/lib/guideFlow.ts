/**
 * 办事流程引擎的纯逻辑层：类型定义、筛选、材料清单文本生成、时效判定。
 * 本模块不依赖 Vue / Pinia，便于在 vitest 里直接复用。
 */

/** 原文没有写的字段，UI 统一用这句提示，不替原文补事实。 */
export const MISSING_NOTE = '原文未写，需向辅导员确认'

export const IDENTITIES = ['新生', '在校生', '毕业生'] as const
export type GuideIdentity = (typeof IDENTITIES)[number]

export const BUSINESSES = ['学籍', '请假', '证明', '奖助', '毕业', '选课', '其他'] as const
export type GuideBusiness = (typeof BUSINESSES)[number]

export type GuideFlowStatus = '有效' | '可能过期'

export interface GuideStep {
  /** 办理动作描述。 */
  action: string
  /** 负责方（学生本人 / 辅导员 / 教务处 等）；原文未写时为空字符串。 */
  owner: string
}

export interface GuideFaq {
  q: string
  a: string
}

export interface GuideSource {
  /** 出处栏目 / 渠道，如「学校下发文件」。 */
  ch?: string
  /** 原文标题。 */
  title: string
  /** 原文链接；没有则为空字符串。 */
  url?: string
}

export interface GuideFlow {
  /** 流程在本引擎内的唯一 id。 */
  id: string
  title: string
  /** 对应 kb.json 的 id，便于通过 detail.openKb 跳原文。 */
  kbId: string
  identities: GuideIdentity[]
  business: GuideBusiness
  /** 办理条件；原文未写时为空字符串。 */
  condition: string
  materials: string[]
  steps: GuideStep[]
  /** 办理地点；原文未写时为空字符串。 */
  location: string
  /** 负责部门；原文未写时为空字符串。 */
  department: string
  /** 办理时限；原文未写时为空字符串。 */
  duration: string
  faq: GuideFaq[]
  /** 更新时间（YYYY-MM-DD）；原文未写时为空字符串。 */
  updatedAt: string
  /** 适用范围。 */
  scope: string
  status: GuideFlowStatus
  source: GuideSource
}

export const IDENTITY_LABELS: Record<GuideIdentity, string> = {
  新生: '新生',
  在校生: '在校生',
  毕业生: '毕业生',
}

export const BUSINESS_LABELS: Record<GuideBusiness, string> = {
  学籍: '学籍',
  请假: '请假',
  证明: '证明',
  奖助: '奖助',
  毕业: '毕业',
  选课: '选课',
  其他: '其他',
}

export const IDENTITY_OPTIONS: { value: GuideIdentity | ''; label: string }[] = [
  { value: '', label: '全部身份' },
  ...IDENTITIES.map((item) => ({ value: item, label: IDENTITY_LABELS[item] })),
]

export const BUSINESS_OPTIONS: { value: GuideBusiness | ''; label: string }[] = [
  { value: '', label: '全部业务' },
  ...BUSINESSES.map((item) => ({ value: item, label: BUSINESS_LABELS[item] })),
]

export interface GuideFilter {
  identity: GuideIdentity | ''
  business: GuideBusiness | ''
  /** 关键词，在标题、条件、材料、步骤、FAQ、出处标题里做包含匹配。 */
  query: string
}

export function isBlank(value?: string): boolean {
  return String(value ?? '').trim() === ''
}

/** 空字段展示：有原文就展示原文，没有就给统一兜底提示。 */
export function displayText(value?: string): string {
  return isBlank(value) ? MISSING_NOTE : String(value).trim()
}

/** 材料清单转可复制的纯文本：编号逐行列出；清单为空时返回空字符串。 */
export function materialsToText(materials: string[]): string {
  const list = (materials ?? []).map((item) => String(item ?? '').trim()).filter(Boolean)
  if (!list.length) return ''
  return list.map((item, index) => `${index + 1}. ${item}`).join('\n')
}

/** 拼出参与关键词检索的全文（不渲染到页面）。 */
export function flowSearchText(flow: GuideFlow): string {
  const parts = [
    flow.title,
    flow.condition,
    flow.scope,
    flow.location,
    flow.department,
    flow.duration,
    flow.materials.join(' '),
    flow.steps.map((step) => `${step.action} ${step.owner}`).join(' '),
    flow.faq.map((item) => `${item.q} ${item.a}`).join(' '),
    flow.source?.title ?? '',
    flow.source?.ch ?? '',
  ]
  return parts.join(' ').toLowerCase()
}

function matchesIdentity(flow: GuideFlow, identity: GuideIdentity | ''): boolean {
  if (!identity) return true
  return flow.identities.includes(identity)
}

function matchesBusiness(flow: GuideFlow, business: GuideBusiness | ''): boolean {
  if (!business) return true
  return flow.business === business
}

function matchesQuery(flow: GuideFlow, query: string): boolean {
  const value = query.trim().toLowerCase()
  if (!value) return true
  const terms = value.split(/[\s,，、]+/).filter(Boolean)
  const haystack = flowSearchText(flow)
  return terms.every((term) => haystack.includes(term))
}

/** 多选筛选：身份、业务、关键词之间是「且」关系；不改原数组。 */
export function filterGuideFlows(flows: GuideFlow[], filter: GuideFilter): GuideFlow[] {
  return flows.filter(
    (flow) =>
      matchesIdentity(flow, filter.identity) &&
      matchesBusiness(flow, filter.business) &&
      matchesQuery(flow, filter.query),
  )
}

/** 超过该月数仍未更新的条目，时效判定按「可能过期」处理。 */
export const STALE_MONTHS = 18

export type FreshnessKind = 'fresh' | 'stale' | 'unknown'

export interface Freshness {
  kind: FreshnessKind
  note: string
}

const MONTH_MS = 30.44 * 24 * 60 * 60 * 1000

/**
 * 时效判定：
 * - 更新时间为空 → unknown，提示原文未写；
 * - 数据里标注「可能过期」，或更新时间超过 STALE_MONTHS → stale；
 * - 其余 → fresh。
 * now 留空取当前时间，测试可注入固定时间。
 */
export function evaluateFreshness(
  flow: Pick<GuideFlow, 'status' | 'updatedAt'>,
  now: Date = new Date(),
): Freshness {
  if (isBlank(flow.updatedAt)) {
    return { kind: 'unknown', note: MISSING_NOTE }
  }
  const updated = new Date(`${flow.updatedAt.trim()}T00:00:00`)
  if (Number.isNaN(updated.getTime())) {
    return { kind: 'unknown', note: MISSING_NOTE }
  }
  if (flow.status === '可能过期') {
    return { kind: 'stale', note: '该条目标注为可能过期，办理前请向辅导员或对应部门确认最新口径' }
  }
  const ageMonths = (now.getTime() - updated.getTime()) / MONTH_MS
  if (ageMonths > STALE_MONTHS) {
    return { kind: 'stale', note: '更新时间较早，可能已过期，办理前请向辅导员或对应部门确认最新口径' }
  }
  return { kind: 'fresh', note: '条目口径在有效期内，办理前仍建议核对当期通知' }
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item ?? '').trim()).filter(Boolean)
}

function asStepArray(value: unknown): GuideStep[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      const record = (item ?? {}) as Record<string, unknown>
      return {
        action: String(record.action ?? '').trim(),
        owner: String(record.owner ?? '').trim(),
      }
    })
    .filter((step) => step.action)
}

function asFaqArray(value: unknown): GuideFaq[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      const record = (item ?? {}) as Record<string, unknown>
      return { q: String(record.q ?? '').trim(), a: String(record.a ?? '').trim() }
    })
    .filter((item) => item.q && item.a)
}

function isKnownIdentity(value: string): value is GuideIdentity {
  return (IDENTITIES as readonly string[]).includes(value)
}

function isKnownBusiness(value: string): value is GuideBusiness {
  return (BUSINESSES as readonly string[]).includes(value)
}

/** 单条记录的宽松归一化；结构不合法（缺 id / title / kbId）时返回 null。 */
export function normalizeGuideFlow(raw: unknown): GuideFlow | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  const id = String(record.id ?? '').trim()
  const title = String(record.title ?? '').trim()
  const kbId = String(record.kbId ?? '').trim()
  if (!id || !title || !kbId) return null

  const identities = asStringArray(record.identities).filter(isKnownIdentity)
  const businessRaw = String(record.business ?? '')
  const business: GuideBusiness = isKnownBusiness(businessRaw) ? businessRaw : '其他'
  const sourceRecord = (record.source ?? {}) as Record<string, unknown>
  const status: GuideFlowStatus = record.status === '可能过期' ? '可能过期' : '有效'

  return {
    id,
    title,
    kbId,
    identities,
    business,
    condition: String(record.condition ?? '').trim(),
    materials: asStringArray(record.materials),
    steps: asStepArray(record.steps),
    location: String(record.location ?? '').trim(),
    department: String(record.department ?? '').trim(),
    duration: String(record.duration ?? '').trim(),
    faq: asFaqArray(record.faq),
    updatedAt: String(record.updatedAt ?? '').trim(),
    scope: String(record.scope ?? '').trim(),
    status,
    source: {
      ch: String(sourceRecord.ch ?? '').trim() || undefined,
      title: String(sourceRecord.title ?? '').trim() || title,
      url: String(sourceRecord.url ?? '').trim() || undefined,
    },
  }
}

/** 解析接口 / JSON 原始数据：非法条目直接丢弃，不抛错。 */
export function parseGuideFlows(raw: unknown): GuideFlow[] {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as Record<string, unknown>)?.flows)
      ? ((raw as Record<string, unknown>).flows as unknown[])
      : []
  return list.map((item) => normalizeGuideFlow(item)).filter((item): item is GuideFlow => item !== null)
}
