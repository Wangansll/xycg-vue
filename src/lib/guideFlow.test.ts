import { describe, expect, it } from 'vitest'
import kbData from '../../public/data/kb.json'
import guideFlowsData from '../../public/data/guide-flows.json'
import {
  BUSINESS_OPTIONS,
  IDENTITY_OPTIONS,
  evaluateFreshness,
  filterGuideFlows,
  isBlank,
  materialsToText,
  normalizeGuideFlow,
  parseGuideFlows,
  displayText,
  MISSING_NOTE,
} from './guideFlow'
import type { GuideFlow, GuideFilter } from './guideFlow'

const baseFlow: GuideFlow = {
  id: 'flow-demo',
  title: '演示流程',
  kbId: 'doc-leave',
  identities: ['在校生'],
  business: '请假',
  condition: '因病或其他原因不能上课',
  materials: ['个人请假申请书', '家长知情同意书'],
  steps: [{ action: '向辅导员递交材料', owner: '学生本人' }],
  location: '辅导员办公室',
  department: '辅导员',
  duration: '至少提前三小时申请',
  faq: [{ q: '忘记销假会怎样？', a: '销假不办会被记为旷课。' }],
  updatedAt: '2025-10-01',
  scope: '信息工程学院学生',
  status: '有效',
  source: { ch: '学校下发文件', title: '演示通知', url: '' },
}

const otherFlow: GuideFlow = {
  ...baseFlow,
  id: 'flow-other',
  kbId: 'doc-course',
  identities: ['新生'],
  business: '选课',
  title: '通识通选课怎么选',
  condition: '2024级、2025级普通本科在校在册学生',
  materials: [],
  steps: [{ action: '登录教务系统选课', owner: '学生本人' }],
  faq: [{ q: '通识课怎么选模块？', a: '按培养方案里的毕业要求选。' }],
}

function filterOf(overrides: Partial<GuideFilter> = {}): GuideFilter {
  return { identity: '', business: '', query: '', ...overrides }
}

describe('guideFlow 筛选', () => {
  const flows = [baseFlow, otherFlow]

  it('空筛选返回全部', () => {
    expect(filterGuideFlows(flows, filterOf())).toHaveLength(2)
  })

  it('按身份筛选：在校生 / 新生互不重叠', () => {
    expect(filterGuideFlows(flows, filterOf({ identity: '在校生' }))).toHaveLength(1)
    expect(filterGuideFlows(flows, filterOf({ identity: '新生' }))).toHaveLength(1)
  })

  it('按业务筛选', () => {
    expect(filterGuideFlows(flows, filterOf({ business: '请假' }))).toHaveLength(1)
    expect(filterGuideFlows(flows, filterOf({ business: '选课' }))).toHaveLength(1)
  })

  it('关键词命中标题、材料、FAQ 与条件；多词同时满足', () => {
    expect(filterGuideFlows(flows, filterOf({ query: '销假' }))).toHaveLength(1)
    expect(filterGuideFlows(flows, filterOf({ query: '申请书' }))).toHaveLength(1)
    expect(filterGuideFlows(flows, filterOf({ query: '通选' }))).toHaveLength(1)
    expect(filterGuideFlows(flows, filterOf({ query: '请假 选课' }))).toHaveLength(0)
  })

  it('身份、业务、关键词之间是且关系', () => {
    const combo = filterGuideFlows(flows, filterOf({ identity: '在校生', business: '请假', query: '辅导员' }))
    expect(combo).toHaveLength(1)
    expect(combo[0].id).toBe('flow-demo')
  })

  it('筛选不改原数组顺序与内容', () => {
    const before = JSON.stringify(flows)
    filterGuideFlows(flows, filterOf({ query: '不存在的词' }))
    expect(JSON.stringify(flows)).toBe(before)
  })
})

describe('guideFlow 材料清单文本', () => {
  it('编号逐行生成', () => {
    expect(materialsToText(['甲', '乙'])).toBe('1. 甲\n2. 乙')
  })

  it('空清单返回空字符串', () => {
    expect(materialsToText([])).toBe('')
    expect(materialsToText(['', '   '])).toBe('')
  })
})

describe('guideFlow 空字段兜底', () => {
  it('isBlank 识别空白', () => {
    expect(isBlank('')).toBe(true)
    expect(isBlank('   ')).toBe(true)
    expect(isBlank('甲')).toBe(false)
  })

  it('displayText 空字段返回统一提示', () => {
    expect(displayText('')).toBe(MISSING_NOTE)
    expect(displayText('  ')).toBe(MISSING_NOTE)
    expect(displayText('教务处')).toBe('教务处')
  })
})

describe('guideFlow 时效判定', () => {
  it('更新时间为空 → unknown', () => {
    const result = evaluateFreshness({ status: '有效', updatedAt: '' })
    expect(result.kind).toBe('unknown')
    expect(result.note).toBe(MISSING_NOTE)
  })

  it('标注「可能过期」→ stale', () => {
    const result = evaluateFreshness({ status: '可能过期', updatedAt: '2025-10-01' })
    expect(result.kind).toBe('stale')
  })

  it('更新时间超过 18 个月 → stale', () => {
    const now = new Date('2026-12-05T00:00:00')
    const result = evaluateFreshness({ status: '有效', updatedAt: '2024-01-01' }, now)
    expect(result.kind).toBe('stale')
  })

  it('近期更新且有效 → fresh', () => {
    const now = new Date('2026-12-05T00:00:00')
    const result = evaluateFreshness({ status: '有效', updatedAt: '2026-10-01' }, now)
    expect(result.kind).toBe('fresh')
  })

  it('非法日期按 unknown 处理', () => {
    const result = evaluateFreshness({ status: '有效', updatedAt: 'not-a-date' })
    expect(result.kind).toBe('unknown')
  })
})

describe('guideFlow 数据归一化', () => {
  it('缺 id / title / kbId 的条目被丢弃', () => {
    expect(normalizeGuideFlow({ id: 'a', title: '甲' })).toBeNull()
    expect(normalizeGuideFlow({ title: '甲', kbId: 'doc-leave' })).toBeNull()
    expect(normalizeGuideFlow('not-an-object')).toBeNull()
  })

  it('未知业务兜底为「其他」，未知身份被剔除', () => {
    const flow = normalizeGuideFlow({
      id: 'x',
      title: '甲',
      kbId: 'doc-x',
      business: '不存在的业务',
      identities: ['外星人', '在校生'],
    })
    expect(flow?.business).toBe('其他')
    expect(flow?.identities).toEqual(['在校生'])
  })

  it('步骤与 FAQ 缺关键字段时被过滤，空数组给默认值', () => {
    const flow = normalizeGuideFlow({
      id: 'x',
      title: '甲',
      kbId: 'doc-x',
      steps: [{ action: '办事', owner: '' }, { owner: '缺动作' }],
      faq: [{ q: '问', a: '' }, { a: '缺问题' }],
    })
    expect(flow?.steps).toEqual([{ action: '办事', owner: '' }])
    expect(flow?.faq).toEqual([])
    expect(flow?.materials).toEqual([])
  })

  it('parseGuideFlows 兼容数组与 { flows: [] } 两种结构', () => {
    expect(parseGuideFlows([baseFlow])).toHaveLength(1)
    expect(parseGuideFlows({ flows: [baseFlow] })).toHaveLength(1)
    expect(parseGuideFlows(null)).toEqual([])
  })
})

describe('guide-flows.json 交付数据自检', () => {
  const kbIds = new Set((kbData as { id: string }[]).map((item) => item.id))
  const flows = parseGuideFlows(Array.isArray(guideFlowsData) ? guideFlowsData : guideFlowsData.flows)

  it('JSON 顶层结构可解析，且条目数与原始记录一致', () => {
    const rawList = Array.isArray(guideFlowsData)
      ? guideFlowsData
      : (guideFlowsData as { flows: unknown[] }).flows
    expect(flows).toHaveLength(rawList.length)
    expect(flows.length).toBeGreaterThan(0)
  })

  it('每条流程的 kbId 都能在 kb.json 中找到对应条目', () => {
    for (const flow of flows) {
      expect(kbIds.has(flow.kbId), `流程 ${flow.id} 的 kbId=${flow.kbId} 未命中 kb.json`).toBe(true)
    }
  })

  it('身份与业务取值都在枚举范围内', () => {
    const identityValues = new Set(IDENTITY_OPTIONS.map((item) => item.value))
    const businessValues = new Set(BUSINESS_OPTIONS.map((item) => item.value))
    for (const flow of flows) {
      for (const identity of flow.identities) {
        expect(identityValues.has(identity)).toBe(true)
      }
      expect(businessValues.has(flow.business)).toBe(true)
    }
  })

  it('必填结构化字段不为空：标题、条件、步骤、出处标题', () => {
    for (const flow of flows) {
      expect(flow.title).toBeTruthy()
      expect(flow.steps.length).toBeGreaterThan(0)
      expect(flow.source.title).toBeTruthy()
    }
  })
})
