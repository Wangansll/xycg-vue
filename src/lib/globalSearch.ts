/**
 * 全站搜索的纯函数层：分词、打分、排序、分组、摘要截取与高亮切片。
 * 不依赖 Vue / Pinia / 路由，便于单测；视图层负责把各数据源映射成 SearchDoc。
 */

export type SearchGroupKey = 'docs' | 'wiki' | 'career' | 'food' | 'place'

export const GROUP_ORDER: SearchGroupKey[] = ['docs', 'wiki', 'career', 'food', 'place']

export const GROUP_LABELS: Record<SearchGroupKey, string> = {
  docs: '办事',
  wiki: '百科',
  career: '招聘',
  food: '美食',
  place: '地点',
}

/** 条目可选元数据；源数据缺失时字段为 undefined，视图不展示。 */
export interface SearchMeta {
  source?: string
  updatedAt?: string
}

/** 视图层喂给搜索库的待检索文档。 */
export interface SearchDoc {
  /** 组内稳定唯一键，用于 v-for 与高亮定位。 */
  key: string
  group: SearchGroupKey
  /** 细分子类：kb / opp / shop / dish / zone / canteen / building。 */
  subType: string
  title: string
  /** 正文/摘要候选，用于打分与截取命中上下文。 */
  body: string
  /** 额外可命中字段：标签、机构、岗位方向等。 */
  extra?: string[]
  /** 地点类结果跳转 /campus 时携带的分区名。 */
  zone?: string
  meta?: SearchMeta
  /** 原始记录，视图层按 subType 决定打开方式。 */
  raw: unknown
}

export interface SearchHit {
  key: string
  group: SearchGroupKey
  subType: string
  title: string
  summary: string
  score: number
  zone?: string
  meta?: SearchMeta
  raw: unknown
}

export interface HighlightSeg {
  text: string
  hit: boolean
}

const TITLE_WEIGHT = 12
const EXTRA_WEIGHT = 6
const BODY_WEIGHT = 3

/** 分词：按空白与常见分隔符切开，小写化，去空去重，保留出现顺序。 */
export function tokenize(query: string): string[] {
  const terms: string[] = []
  const seen = new Set<string>()
  for (const part of String(query || '')
    .toLowerCase()
    .split(/[\s,，、;；/\\|·]+/)) {
    const term = part.trim()
    if (!term || seen.has(term)) continue
    seen.add(term)
    terms.push(term)
  }
  return terms
}

function scoreDoc(doc: SearchDoc, terms: string[]): number {
  let score = 0
  const title = doc.title.toLowerCase()
  const body = doc.body.toLowerCase()
  const extra = (doc.extra ?? []).map((item) => item.toLowerCase())
  for (const term of terms) {
    if (title.includes(term)) score += TITLE_WEIGHT
    if (extra.some((item) => item.includes(term))) score += EXTRA_WEIGHT
    if (body.includes(term)) score += BODY_WEIGHT
  }
  return score
}

function clipTail(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return text.slice(0, maxLen).trimEnd() + '…'
}

/**
 * 截取命中上下文：优先围绕最早出现的关键词取窗口；
 * 未命中关键词时退化为正文开头一段；正文为空返回空串。
 */
export function pickSnippet(body: string, terms: string[], maxLen = 80): string {
  const text = String(body || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return ''
  const clean = terms.filter((term) => term.length > 0)
  if (!clean.length) return clipTail(text, maxLen)

  const lower = text.toLowerCase()
  let at = -1
  let matchLen = 0
  for (const term of clean) {
    const idx = lower.indexOf(term.toLowerCase())
    if (idx !== -1 && (at === -1 || idx < at)) {
      at = idx
      matchLen = term.length
    }
  }
  if (at === -1) return clipTail(text, maxLen)

  const lead = Math.max(12, Math.floor((maxLen - matchLen) / 2))
  const start = Math.max(0, at - lead)
  const budget = Math.max(matchLen, maxLen - lead)
  const end = Math.min(text.length, at + matchLen + (budget - matchLen))
  const prefix = start > 0 ? '…' : ''
  const suffix = end < text.length ? '…' : ''
  return prefix + text.slice(start, end).trim() + suffix
}

/** 把文本按命中关键词切成可渲染片段；大小写不敏感，多个关键词任一命中即标红。 */
export function highlightSegments(text: string, terms: string[]): HighlightSeg[] {
  const source = String(text ?? '')
  const clean = terms.filter((term) => term.length > 0)
  if (!source || clean.length === 0) return [{ text: source, hit: false }]

  const lower = source.toLowerCase()
  const segs: HighlightSeg[] = []
  let index = 0
  while (index < source.length) {
    let best = -1
    let bestLen = 0
    for (const term of clean) {
      const at = lower.indexOf(term.toLowerCase(), index)
      if (at !== -1 && (best === -1 || at < best)) {
        best = at
        bestLen = term.length
      }
    }
    if (best === -1) {
      segs.push({ text: source.slice(index), hit: false })
      break
    }
    if (best > index) segs.push({ text: source.slice(index, best), hit: false })
    segs.push({ text: source.slice(best, best + bestLen), hit: true })
    index = best + bestLen
  }
  return segs
}

/**
 * 检索并排序：空查询返回空数组；命中条目按分数降序，
 * 同分按标题、键名稳定排序，不改变入参数组。
 */
export function matchDocs(docs: SearchDoc[], query: string): SearchHit[] {
  const terms = tokenize(query)
  if (terms.length === 0) return []

  const scored: { doc: SearchDoc; score: number }[] = []
  for (const doc of docs) {
    const score = scoreDoc(doc, terms)
    if (score > 0) scored.push({ doc, score })
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const byTitle = a.doc.title.localeCompare(b.doc.title, 'zh-Hans-CN')
    return byTitle !== 0 ? byTitle : a.doc.key.localeCompare(b.doc.key)
  })

  return scored.map(({ doc, score }) => ({
    key: doc.key,
    group: doc.group,
    subType: doc.subType,
    title: doc.title,
    summary: pickSnippet(doc.body, terms),
    score,
    zone: doc.zone,
    meta: doc.meta,
    raw: doc.raw,
  }))
}

/** 按固定分组顺序归集结果，空分组保留为空数组。 */
export function groupHits(hits: SearchHit[]): Record<SearchGroupKey, SearchHit[]> {
  const groups: Record<SearchGroupKey, SearchHit[]> = {
    docs: [],
    wiki: [],
    career: [],
    food: [],
    place: [],
  }
  for (const hit of hits) groups[hit.group].push(hit)
  return groups
}
