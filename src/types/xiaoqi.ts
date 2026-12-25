import type { KbItem, SourceRef } from './site'
import type { RouteMode } from '../lib/campusRoute'

export interface AiModel {
  id: string
  name: string
  local?: boolean
  disabled?: boolean
}

export interface KbSource extends Pick<KbItem, 'id' | 't' | 'c' | 'line' | 'cat'> {
  s?: SourceRef
  score?: number
  norm?: number
}

export interface WebRef {
  u?: string
  t?: string
  src?: string
}

export interface ChatAction {
  n: string
  u: string
}

export type ChatRole = 'user' | 'assistant'

export interface FollowUp {
  n: string
  u?: string
}

const FOLLOW_UP_RULES: { re: RegExp; ups: FollowUp[] }[] = [
  { re: /图书馆|借书|还书|续借|自习/, ups: [{ n: '续借规则', u: '/campus' }, { n: '研讨间预约' }] },
  {
    re: /食堂|档口|吃什么|螺蛳粉|米粉|奶茶|咖啡|外卖/,
    ups: [{ n: '看今日菜单', u: '/food' }, { n: '口碑怎么看' }],
  },
  { re: /选课|教务|课表|成绩|学分|考试/, ups: [{ n: '退改选边界' }, { n: '课表冲突' }] },
  { re: /报修|宿舍|漏水|跳闸|门锁|空调坏/, ups: [{ n: '报修怎么提交' }, { n: '急修场景' }] },
  { re: /招聘|实习|校招|求职|简历|岗位/, ups: [{ n: '简历怎么写' }, { n: '截止时间管理' }] },
]

export function followUpFor(text: string): FollowUp[] {
  const source = String(text || '')
  const output: FollowUp[] = []
  const seen = new Set<string>()
  for (const rule of FOLLOW_UP_RULES) {
    if (!rule.re.test(source)) continue
    for (const up of rule.ups) {
      if (seen.has(up.n) || output.length >= 3) continue
      seen.add(up.n)
      output.push(up)
    }
  }
  return output
}

export interface ChatMessage {
  id: string
  role: ChatRole
  text: string
  ts?: number
  img?: string
  fullImg?: string
  hasImage?: boolean
  pending?: boolean
  status?: string
  error?: boolean
  stopped?: boolean
  sources?: KbSource[]
  refs?: WebRef[]
  acts?: ChatAction[]
  /** 用户问句中提取出的连续地点，用于在回答下画多站路线 */
  mapStops?: string[]
  /** 问句里指定的路网：步行 / 共享电动车 / 轿车 */
  mapMode?: RouteMode
  /** 问句里提到的所有出行方式，按提到先后；界面上据此给切换按钮 */
  mapModes?: RouteMode[]
  model?: string
  modelName?: string
  provider?: string
  web?: boolean
}

export interface ChatSession {
  id: string
  title: string
  ts: number
  model: string
  messages: ChatMessage[]
}

export interface ChatImage {
  data: string
  thumb: string
  name: string
  size: number
}

export interface LlmPayload {
  model: string
  messages: Array<{ role: string; content: string | Array<Record<string, unknown>> }>
  temperature: number
  web: boolean
}

export interface LlmResponse {
  ok?: boolean
  error?: string
  content?: string
  delta?: string
  provider?: string
  model?: string
  refs?: WebRef[]
}

export interface LlmStatus {
  provider?: string
  configured?: boolean
  models?: AiModel[]
}
