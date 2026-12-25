import { describe, expect, it } from 'vitest'
import {
  aggregateByOrg,
  deadlineInfo,
  dirOptions,
  filterOpportunities,
  kindOptions,
  parseDeadline,
  sortOpportunities,
  targetOptions,
  type CareerFilters,
} from './career'
import type { Opportunity } from '../types/site'

/** 固定基准时间：2026-12-05（周六），避免测试随当天日期漂移。 */
const NOW = new Date(2026, 11, 5)

function opp(partial: Partial<Opportunity> = {}): Opportunity {
  return {
    id: 'x',
    kind: '',
    title: '岗位',
    org: '企业',
    dirs: [],
    ...partial,
  }
}

const noFilters: CareerFilters = {
  kind: '',
  dir: '',
  target: '',
  deadline: '',
  keyword: '',
  org: '',
}

describe('parseDeadline 日期解析', () => {
  it('解析 ISO 与斜杠日期', () => {
    expect(parseDeadline('2026-12-20', NOW)?.getTime()).toBe(new Date(2026, 11, 20).getTime())
    expect(parseDeadline('2026/3/8', NOW)?.getTime()).toBe(new Date(2026, 2, 8).getTime())
  })

  it('今年内的 M月D日 保留当前年份', () => {
    expect(parseDeadline('12月20日', NOW)?.getTime()).toBe(new Date(2026, 11, 20).getTime())
  })

  it('跨年：今年已过的 M月D日 顺延到下一年', () => {
    expect(parseDeadline('1月2日', NOW)?.getTime()).toBe(new Date(2027, 0, 2).getTime())
    expect(parseDeadline('3月12日', NOW)?.getTime()).toBe(new Date(2027, 2, 12).getTime())
  })

  it('空值、常年开放、每年批次等非日期表述返回 null，不抛错', () => {
    expect(parseDeadline('', NOW)).toBeNull()
    expect(parseDeadline(undefined, NOW)).toBeNull()
    expect(parseDeadline('常年开放', NOW)).toBeNull()
    expect(parseDeadline('每年冬季批次', NOW)).toBeNull()
    expect(parseDeadline('随校招批次开放', NOW)).toBeNull()
    expect(parseDeadline('不是日期 abc', NOW)).toBeNull()
  })

  it('非法日历日期返回 null', () => {
    expect(parseDeadline('2025-13-40', NOW)).toBeNull()
    expect(parseDeadline('2月30日', NOW)).toBeNull()
  })
})

describe('deadlineInfo 时效判定', () => {
  it('已截止：过去日期置 closed，剩余天数为负', () => {
    const info = deadlineInfo(opp({ d: '2025-04-27' }), NOW)
    expect(info.status).toBe('closed')
    expect(info.daysLeft).toBeLessThan(0)
    expect(info.label).toBe('已截止')
  })

  it('7 天内截止：soon 状态，标签即将截止', () => {
    const info = deadlineInfo(opp({ d: '2026-12-08' }), NOW)
    expect(info.status).toBe('soon')
    expect(info.daysLeft).toBe(3)
    expect(info.label).toBe('即将截止')
  })

  it('当天截止：标签为今日截止', () => {
    const info = deadlineInfo(opp({ d: '2026-12-05' }), NOW)
    expect(info.status).toBe('soon')
    expect(info.daysLeft).toBe(0)
    expect(info.label).toBe('今日截止')
  })

  it('7 天外：open 状态并显示剩余天数', () => {
    const info = deadlineInfo(opp({ d: '2027-01-20' }), NOW)
    expect(info.status).toBe('open')
    expect(info.daysLeft).toBeGreaterThan(7)
    expect(info.label).toBe(`剩 ${info.daysLeft} 天`)
  })

  it('无日期：unknown 状态，剩余天数为 null，文案截止未标注', () => {
    const info = deadlineInfo(opp({ d: '常年开放' }), NOW)
    expect(info.status).toBe('unknown')
    expect(info.daysLeft).toBeNull()
    expect(info.date).toBeNull()
    expect(info.label).toBe('截止未标注')
  })

  it('d 字段缺失时降级为未标注，不崩溃', () => {
    const info = deadlineInfo(opp(), NOW)
    expect(info.status).toBe('unknown')
    expect(info.label).toBe('截止未标注')
  })
})

describe('filterOpportunities 多维筛选', () => {
  const list = [
    opp({
      id: 'a',
      kindName: '校招批次',
      title: '智能驾驶研发岗',
      org: '吉利汽车集团',
      dirs: ['智能驾驶'],
      target: '2026 届毕业生',
      d: '2026-12-08',
      sum: '整车研发方向',
    }),
    opp({
      id: 'b',
      kindName: '实习批次',
      title: '产线实习',
      org: '极氪',
      dirs: ['制造技术支持'],
      target: '在校学生',
      d: '常年开放',
    }),
    opp({
      id: 'c',
      kindName: '社招通道',
      title: '财务专员',
      org: '吉利控股集团',
      dirs: ['财务金融'],
      target: '在职人员',
      d: '2025-01-01',
    }),
  ]

  it('按类型 kindName 筛选', () => {
    const result = filterOpportunities(list, { ...noFilters, kind: '校招批次' }, NOW)
    expect(result.map((item) => item.id)).toEqual(['a'])
  })

  it('按方向/地区 dir 筛选', () => {
    const result = filterOpportunities(list, { ...noFilters, dir: '制造技术支持' }, NOW)
    expect(result.map((item) => item.id)).toEqual(['b'])
  })

  it('按面向对象 target 筛选', () => {
    const result = filterOpportunities(list, { ...noFilters, target: '在校学生' }, NOW)
    expect(result.map((item) => item.id)).toEqual(['b'])
  })

  it('按企业 org 筛选', () => {
    const result = filterOpportunities(list, { ...noFilters, org: '极氪' }, NOW)
    expect(result.map((item) => item.id)).toEqual(['b'])
  })

  it('按时效状态筛选：即将截止 / 已截止 / 未标注', () => {
    expect(filterOpportunities(list, { ...noFilters, deadline: 'soon' }, NOW).map((i) => i.id)).toEqual(['a'])
    expect(filterOpportunities(list, { ...noFilters, deadline: 'closed' }, NOW).map((i) => i.id)).toEqual([
      'c',
    ])
    expect(filterOpportunities(list, { ...noFilters, deadline: 'unknown' }, NOW).map((i) => i.id)).toEqual([
      'b',
    ])
  })

  it('关键词命中标题、企业、摘要', () => {
    expect(filterOpportunities(list, { ...noFilters, keyword: '智能驾驶' }, NOW).map((i) => i.id)).toEqual([
      'a',
    ])
    expect(filterOpportunities(list, { ...noFilters, keyword: '极氪' }, NOW).map((i) => i.id)).toEqual(['b'])
    expect(filterOpportunities(list, { ...noFilters, keyword: '整车研发' }, NOW).map((i) => i.id)).toEqual([
      'a',
    ])
  })

  it('多条件组合为且关系；不匹配返回空数组', () => {
    const combo = filterOpportunities(list, { ...noFilters, kind: '校招批次', dir: '智能驾驶' }, NOW)
    expect(combo.map((i) => i.id)).toEqual(['a'])

    const mismatch = filterOpportunities(list, { ...noFilters, kind: '校招批次', dir: '财务金融' }, NOW)
    expect(mismatch).toEqual([])
  })
})

describe('sortOpportunities 排序', () => {
  const list = [
    opp({ id: 'closed', d: '2025-01-01' }),
    opp({ id: 'soon', d: '2026-12-08' }),
    opp({ id: 'open', d: '2027-03-01' }),
    opp({ id: 'unknown', d: '常年开放' }),
  ]

  it('默认：即将截止 → 未截止 → 未标注 → 已截止', () => {
    const result = sortOpportunities(list, 'deadline', NOW)
    expect(result.map((i) => i.id)).toEqual(['soon', 'open', 'unknown', 'closed'])
  })

  it('按类型排序时先按 kindName 分组，组内再按时效', () => {
    const mixed = [
      opp({ id: 'x1', kindName: '社招通道', d: '2025-01-01' }),
      opp({ id: 'x2', kindName: '校招批次', d: '2026-12-08' }),
      opp({ id: 'x3', kindName: '校招批次', d: '2027-03-01' }),
    ]
    const result = sortOpportunities(mixed, 'kind', NOW)
    const ids = result.map((i) => i.id)
    // 同类型聚在一起；校招组内即将截止的 x2 排在未截止的 x3 之前。
    expect(ids).toContain('x2')
    expect(ids.indexOf('x2')).toBeLessThan(ids.indexOf('x3'))
    const campusIds = result.filter((i) => i.kindName === '校招批次').map((i) => i.id)
    expect(campusIds).toEqual(['x2', 'x3'])
  })
})

describe('aggregateByOrg 企业专题聚合', () => {
  const list = [
    opp({ id: 'a', org: '吉利汽车集团', d: '2026-12-08' }),
    opp({ id: 'b', org: '吉利汽车集团', d: '2027-03-01' }),
    opp({ id: 'c', org: '极氪', d: '常年开放' }),
  ]

  it('合并同名企业并统计岗位数量与最近截止时间', () => {
    const groups = aggregateByOrg(list, NOW)
    expect(groups.map((g) => g.org)).toEqual(['吉利汽车集团', '极氪'])
    const main = groups[0]
    expect(main.count).toBe(2)
    expect(main.nearestDate?.getTime()).toBe(new Date(2026, 11, 8).getTime())
    expect(main.minDays).toBe(3)

    const zee = groups[1]
    expect(zee.count).toBe(1)
    expect(zee.nearestDate).toBeNull()
    expect(zee.nearestLabel).toBe('截止未标注')
  })
})

describe('选项去重', () => {
  const list = [
    opp({ kindName: '校招批次', dirs: ['智能驾驶', '车辆工程'], target: '2026 届毕业生' }),
    opp({ kindName: '校招批次', dirs: ['车辆工程'], target: '在校学生' }),
    opp({ kindName: '实习批次', dirs: [], target: '2026 届毕业生' }),
  ]

  it('kindOptions 统计数量', () => {
    expect(kindOptions(list)).toEqual([
      { name: '校招批次', count: 2 },
      { name: '实习批次', count: 1 },
    ])
  })

  it('dirOptions / targetOptions 去重保序', () => {
    expect(dirOptions(list)).toEqual(['智能驾驶', '车辆工程'])
    expect(targetOptions(list)).toEqual(['2026 届毕业生', '在校学生'])
  })
})
