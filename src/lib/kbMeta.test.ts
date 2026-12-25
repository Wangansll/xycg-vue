import { describe, expect, it } from 'vitest'
import {
  AGING_MAX_DAYS,
  classifyStatus,
  daysSince,
  extractDate,
  formatDateLabel,
  normalizeDate,
  resolveMeta,
  scopeFromText,
  sourceFromChannel,
  statusChip,
  statusNotice,
} from './kbMeta'
import type { KbItem } from '../types/site'

/** 固定参照时间，避免测试随当前日期漂移：2026-12-05（本地零点）。 */
const NOW = new Date(2026, 11, 5)

function makeItem(partial: Partial<KbItem> = {}): KbItem {
  return {
    id: 'test-item',
    cat: 'school',
    line: 'school',
    t: '测试条目',
    c: '测试正文',
    tags: [],
    q: [],
    ...partial,
  }
}

describe('normalizeDate', () => {
  it('识别 YYYY-MM-DD', () => {
    expect(normalizeDate('2025-10-01')).toBe('2025-10-01')
  })

  it('只到月的写法归化为当月 01 日', () => {
    expect(normalizeDate('2025-10')).toBe('2025-10-01')
  })

  it('识别中文“年/月/日”写法', () => {
    expect(normalizeDate('2025年10月')).toBe('2025-10-01')
    expect(normalizeDate('2025年10月1日')).toBe('2025-10-01')
  })

  it('不把学年区间误判为日期', () => {
    expect(normalizeDate('2025-2026学年第一学期')).toBeUndefined()
  })

  it('非法日期与空值返回 undefined', () => {
    expect(normalizeDate('')).toBeUndefined()
    expect(normalizeDate('abc')).toBeUndefined()
    expect(normalizeDate('2025-13-01')).toBeUndefined()
    expect(normalizeDate('2025-02-30')).toBeUndefined()
    expect(normalizeDate(undefined)).toBeUndefined()
  })
})

describe('extractDate', () => {
  it('从标题括号里抽取月份日期', () => {
    expect(extractDate('请假流程及材料（2025年10月）')).toBe('2025-10-01')
  })

  it('从正文抽取完整日期', () => {
    expect(extractDate('校内美团门店数据，2026-11-18')).toBe('2026-11-18')
  })

  it('无日期线索返回 undefined', () => {
    expect(extractDate('没有日期的一段说明')).toBeUndefined()
  })
})

describe('sourceFromChannel', () => {
  it('学校官网映射为官网', () => {
    expect(sourceFromChannel('学校官网')).toBe('官网')
  })

  it('学校下发文件映射为校内文件', () => {
    expect(sourceFromChannel('学校下发文件')).toBe('校内文件')
  })

  it('其余渠道一律兜底为站内整理', () => {
    expect(sourceFromChannel('站点整理')).toBe('站内整理')
    expect(sourceFromChannel('校园管理部公众号')).toBe('站内整理')
    expect(sourceFromChannel('')).toBe('站内整理')
    expect(sourceFromChannel(undefined)).toBe('站内整理')
  })
})

describe('scopeFromText', () => {
  it('涉及信息工程学院时写该院', () => {
    expect(scopeFromText('请假流程', '持《2025信息工程学院请假条》到辅导员办公室')).toBe('信息工程学院')
  })

  it('其余内容兜底为全校', () => {
    expect(scopeFromText('校历与作息时间', '全校统一作息')).toBe('全校')
    expect(scopeFromText(undefined, undefined)).toBe('全校')
  })
})

describe('classifyStatus', () => {
  it('无日期判定为 unknown', () => {
    expect(classifyStatus(undefined, NOW)).toBe('unknown')
    expect(classifyStatus('', NOW)).toBe('unknown')
  })

  it('≤180 天为 fresh', () => {
    expect(classifyStatus('2026-11-01', NOW)).toBe('fresh')
    expect(classifyStatus('2026-06-08', NOW)).toBe('fresh')
  })

  it('181–365 天为 aging', () => {
    expect(classifyStatus('2026-06-07', NOW)).toBe('aging')
    expect(classifyStatus('2026-05-01', NOW)).toBe('aging')
    expect(classifyStatus('2025-12-05', NOW)).toBe('aging')
  })

  it('超过 365 天为 stale', () => {
    expect(classifyStatus('2025-12-04', NOW)).toBe('stale')
    expect(classifyStatus('2025-01-01', NOW)).toBe('stale')
  })

  it('未来日期按 fresh 处理', () => {
    expect(classifyStatus('2026-12-20', NOW)).toBe('fresh')
  })
})

describe('daysSince', () => {
  it('计算自然日差值', () => {
    expect(daysSince('2026-11-05', NOW)).toBe(30)
    expect(daysSince(undefined, NOW)).toBeUndefined()
  })
})

describe('resolveMeta', () => {
  it('缺字段时按渠道与正文兜底', () => {
    const meta = resolveMeta(makeItem({ s: { ch: '学校官网', title: '学校简介' }, c: '面向全校学生' }), NOW)
    expect(meta.source).toBe('官网')
    expect(meta.scope).toBe('全校')
    expect(meta.status).toBe('unknown')
  })

  it('正文涉及信息工程学院时 scope 落该院', () => {
    const meta = resolveMeta(makeItem({ c: '信息工程学院请假条' }), NOW)
    expect(meta.scope).toBe('信息工程学院')
  })

  it('带 updatedAt 时按日期判定状态并回填天数', () => {
    const meta = resolveMeta(makeItem({ updatedAt: '2025-10-01' }), NOW)
    expect(meta.status).toBe('stale')
    expect(meta.daysSinceUpdate).toBeGreaterThan(AGING_MAX_DAYS)
  })

  it('条目自带 source/scope 优先于兜底规则', () => {
    const meta = resolveMeta(makeItem({ source: '校内文件', scope: '2025级', s: { ch: '学校官网' } }), NOW)
    expect(meta.source).toBe('校内文件')
    expect(meta.scope).toBe('2025级')
  })
})

describe('展示文案', () => {
  it('formatDateLabel 归一化并回空串', () => {
    expect(formatDateLabel('2025-10')).toBe('2025-10-01')
    expect(formatDateLabel(undefined)).toBe('')
  })

  it('statusChip 按状态给标签', () => {
    expect(statusChip('stale')).toBe('信息可能过期')
    expect(statusChip('unknown')).toBe('时效待核')
  })

  it('statusNotice：fresh 不提示，其余状态给核对提醒', () => {
    expect(statusNotice(resolveMeta(makeItem({ updatedAt: '2026-11-01' }), NOW))).toBe('')
    expect(statusNotice(resolveMeta(makeItem({ updatedAt: '2025-10-01' }), NOW))).toContain('信息可能过期')
    expect(statusNotice(resolveMeta(makeItem(), NOW))).toContain('更新时间')
  })
})
