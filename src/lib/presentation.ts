import type { SavedType } from '../types/site'

export const LINE_NAMES: Record<string, string> = {
  school: '学校概况',
  campus: '校园生活',
  docs: '办事文件',
  official: '公开资料',
  learn: '学习',
  asean: '东盟',
  geely: '吉利',
}

export const LINE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'school', label: '学校概况' },
  { value: 'campus', label: '校园生活' },
  { value: 'docs', label: '办事文件' },
  { value: 'official', label: '官网' },
  { value: 'learn', label: '学习' },
  { value: 'asean', label: '东盟' },
  { value: 'geely', label: '吉利' },
] as const

export const SAVED_TYPE_NAMES: Record<SavedType, string> = {
  kb: '资料',
  dish: '菜品',
  opp: '岗位',
}

/** 平台评价标签 → 徽标配色类名（好评/差评/中评）。 */
export function reviewTagClass(tag?: string): string {
  return tag === '好评' ? 'good' : tag === '差评' ? 'bad' : 'mid'
}

export const TOOL_ICON_SRC: Record<string, string> = {
  calendar: 'img/svc/calendar.png',
  file: 'img/svc/clipboard.png',
  book: 'img/svc/wiki.png',
  map: 'img/svc/map.png',
  food: 'img/svc/canteen.png',
  case: 'img/svc/briefcase.png',
  search: 'img/svc/search.svg',
  xiaoqi: 'img/brand/xiaoqi-head.png?v=4',
}

export const C1 = ['#E9EFF9', '#E6F3ED', '#FBEFE2', '#F1EAFB', '#FBEAEE', '#E4F0FB']
export const C2 = ['#CBDCF4', '#C6E8D9', '#F6DDBF', '#E1D0F6', '#F7D2DB', '#C9E5F8']

export function lineName(line: string): string {
  return LINE_NAMES[line] || '资料'
}

export function publicSourceLabel(source?: string): string {
  const text = String(source || '')
  if (/请假|病假|事假|公假/.test(text)) return '学工通知'
  if (/通识|选课|教通|教务/.test(text)) return '教务通知'
  if (/学籍|学信网/.test(text)) return '学籍材料'
  if (/体检|新生/.test(text)) return '新生须知'
  if (/实验室|安全承诺/.test(text)) return '实验室安全材料'
  if (/竞赛|大赛/.test(text)) return '竞赛通知'
  if (/入团|团委/.test(text)) return '校团委通知'
  if (/心理|普测/.test(text)) return '心理中心材料'
  return '校内公开文件'
}

export function hashName(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  return hash
}

/** 新闻封面按分类取深色渐变对：同分类稳定同色，不同分类有区分。 */
const NEWS_C1 = ['#173F7A', '#0E5E56', '#8A3D12', '#4A3A78', '#0F5132', '#7A2E3F']
const NEWS_C2 = ['#2E6AA8', '#1E8E7E', '#C4621C', '#7B62B5', '#2C8A5B', '#B45A6E']

export function newsCoverArt(seed: string): { c1: string; c2: string } {
  const hash = hashName(String(seed || 'x'))
  return { c1: NEWS_C1[hash % NEWS_C1.length], c2: NEWS_C2[hash % NEWS_C2.length] }
}

export function placeholder(name: unknown): { c1: string; c2: string; ch: string } {
  const text = String(name || 'x')
  const hash = hashName(text)
  return {
    c1: C1[hash % C1.length],
    c2: C2[hash % C2.length],
    ch: text.slice(0, 1),
  }
}
