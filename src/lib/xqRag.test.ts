import { describe, expect, it } from 'vitest'
import { buildRagContext, retrieveRag, sourceLabel, type RagInputs, type RagSource } from './xqRag'
import type { CampusData, Dish, KbItem, Opportunity, Shop } from '../types/site'

function kbItem(partial: Partial<KbItem> & { id: string; t: string }): KbItem {
  return {
    cat: 'school',
    line: 'school',
    c: '',
    tags: [],
    q: [],
    ...partial,
  }
}

function opp(partial: Partial<Opportunity> & { id: string; title: string }): Opportunity {
  return {
    kind: 'job',
    org: '',
    dirs: [],
    ...partial,
  } as Opportunity
}

function dish(partial: Partial<Dish> & { i: number; n: string }): Dish {
  return {
    shop: 0,
    shopName: '',
    zone: '',
    inside: true,
    cat: '主食',
    sold: '',
    sv: 0,
    img: '',
    sig: false,
    ai: false,
    ...partial,
  } as Dish
}

function shop(partial: Partial<Shop> & { i: number; name: string }): Shop {
  return {
    inside: true,
    zone: '',
    kind: '',
    reviews: [],
    ...partial,
  } as Shop
}

const emptyCampus: CampusData = {
  zones: [],
  canteens: [],
  shuttle: {},
  bike: {},
  phones: [],
  hotlines: [],
  timetable: [],
  library: {},
  buildings: [],
}

function inputs(over: Partial<RagInputs> = {}): RagInputs {
  return {
    kb: [],
    opportunities: [],
    dishes: [],
    shops: [],
    campus: null,
    ...over,
  }
}

describe('xqRag 同义词扩展', () => {
  it('假条能召回请假办事条目', () => {
    const hits = retrieveRag(
      inputs({
        kb: [
          kbItem({
            id: 'doc-leave',
            line: 'docs',
            t: '请假怎么办理（含病假/事假/公假）',
            tags: ['请假', '假条', '辅导员'],
            c: '病假附医院证明，事假提前报备。',
          }),
        ],
      }),
      '假条',
    )
    expect(hits.some((h) => h.id === 'doc-leave' && h.type === 'kb')).toBe(true)
  })

  it('饭堂能召回食堂相关菜品与店铺', () => {
    const hits = retrieveRag(
      inputs({
        shops: [shop({ i: 1, name: 'CV自选餐', zone: '一食堂', kind: '米饭快餐' })],
        dishes: [dish({ i: 10, n: '卤鸡腿饭', shopName: 'CV自选餐', zone: '一食堂' })],
      }),
      '饭堂有什么好吃的',
    )
    expect(hits.some((h) => h.type === 'shop')).toBe(true)
    expect(hits.some((h) => h.type === 'dish')).toBe(true)
  })

  it('驿站能召回快递地点，续借能召回图书馆条目', () => {
    const campus: CampusData = {
      ...emptyCampus,
      zones: [
        {
          k: '1',
          name: '一岭',
          alias: '岭一',
          items: [{ c: '快递', n: '快递服务中心', d: '吉海门停车场旁' }],
        },
      ],
    }
    const hits = retrieveRag(
      inputs({
        campus,
        kb: [
          kbItem({
            id: 'library-borrow',
            t: '图书馆借书、还书与续借',
            tags: ['借书', '还书', '续借'],
            c: '到期前在借阅信息里一键续借。',
          }),
        ],
      }),
      '驿站在哪',
    )
    expect(hits.some((h) => h.type === 'place' && h.title.includes('快递'))).toBe(true)

    const lib = retrieveRag(
      inputs({
        kb: [
          kbItem({
            id: 'library-borrow',
            t: '图书馆借书、还书与续借',
            tags: ['借书', '还书', '续借'],
            c: '到期前在借阅信息里一键续借。',
          }),
        ],
      }),
      '续借',
    )
    expect(lib.some((h) => h.id === 'library-borrow')).toBe(true)
  })

  it('维修能召回报修条目，秋招能召回校招岗位，gpa 能召回成绩条目', () => {
    const repair = retrieveRag(
      inputs({
        kb: [
          kbItem({
            id: 'svc-repair',
            t: '宿舍设施报修',
            tags: ['报修', '维修', '空调'],
            c: '易校园提交工单。',
          }),
        ],
      }),
      '维修',
    )
    expect(repair.some((h) => h.id === 'svc-repair')).toBe(true)

    const career = retrieveRag(
      inputs({
        opportunities: [
          opp({ id: 'geely-2026', title: '吉利汽车 2026 秋招', org: '吉利汽车', dirs: ['研发岗'] }),
        ],
      }),
      '校招',
    )
    expect(career.some((h) => h.type === 'opportunity' && h.id === 'geely-2026')).toBe(true)

    const grade = retrieveRag(
      inputs({
        kb: [
          kbItem({
            id: 'grade-rule',
            t: '成绩复核申请',
            tags: ['成绩', '绩点', '排名'],
            c: '复核只核查加总。',
          }),
        ],
      }),
      'GPA',
    )
    expect(grade.some((h) => h.id === 'grade-rule')).toBe(true)
  })
})

describe('xqRag 3D 校园地图', () => {
  const mapCampus: CampusData = {
    ...emptyCampus,
    map3d: {
      width: 2047,
      height: 1152,
      anchors: [
        { id: 'a1', name: '光明顶', x: 0.4, y: 0.35, custom: true },
        { id: 'a2', name: '图书馆', x: 0.5, y: 0.6 },
      ],
      routes: [
        {
          id: 'r1',
          name: '路线 1',
          pts: [
            [0.4, 0.35],
            [0.5, 0.6],
          ],
        },
      ],
      areas: [
        {
          id: 'e1',
          name: '电动车P区 1',
          type: 'ebike',
          pts: [
            [0.48, 0.58],
            [0.49, 0.58],
            [0.49, 0.59],
          ],
        },
      ],
    },
  }

  it('自定义锚点、P区和可走路线都能被小栖召回', () => {
    expect(retrieveRag(inputs({ campus: mapCampus }), '光明顶').some((hit) => hit.title === '光明顶')).toBe(
      true,
    )
    expect(
      retrieveRag(inputs({ campus: mapCampus }), '电动车停哪').some((hit) => hit.title.includes('P区')),
    ).toBe(true)
    expect(
      retrieveRag(inputs({ campus: mapCampus }), '可走路线').some((hit) => hit.title.includes('路线')),
    ).toBe(true)
  })
})

describe('xqRag 打分层级', () => {
  it('标题命中排在标签命中之前，标签命中排在正文命中之前', () => {
    const hits = retrieveRag(
      inputs({
        kb: [
          kbItem({ id: 'title-hit', t: '机器人竞赛指南', tags: ['别的'], c: '正文与查询无关' }),
          kbItem({ id: 'tag-hit', t: '普通条目', tags: ['机器人', '竞赛'], c: '正文与查询无关' }),
          kbItem({ id: 'body-hit', t: '普通条目', tags: [], c: '这里提到机器人比赛的安排' }),
        ],
      }),
      '机器人',
      { topK: 3 },
    )
    const order = hits.map((h) => h.id)
    expect(order[0]).toBe('title-hit')
    expect(order[order.length - 1]).toBe('body-hit')
  })
})

describe('xqRag 去重与配额', () => {
  it('同类同 id 只保留一条', () => {
    const hits = retrieveRag(
      inputs({
        opportunities: [
          opp({ id: 'dup', title: '同一条岗位', org: 'A' }),
          opp({ id: 'dup', title: '同一条岗位', org: 'A' }),
        ],
      }),
      '岗位',
    )
    expect(hits.filter((h) => h.id === 'dup')).toHaveLength(1)
  })

  it('每类不超过配额，总数不超过 topK', () => {
    const list: Opportunity[] = Array.from({ length: 5 }, (_, index) =>
      opp({ id: `opp-${index}`, title: `秋季校园招聘岗位 ${index}`, org: '公司' }),
    )
    const hits = retrieveRag(inputs({ opportunities: list }), '招聘', { topK: 6, perType: 3 })
    const oppHits = hits.filter((h) => h.type === 'opportunity')
    expect(oppHits.length).toBeLessThanOrEqual(3)
    expect(hits.length).toBeLessThanOrEqual(6)
  })
})

describe('xqRag 无命中', () => {
  it('乱码查询返回空数组，不编造结果', () => {
    const hits = retrieveRag(
      inputs({
        kb: [kbItem({ id: 'leave', t: '请假怎么办理', tags: ['请假'], c: '材料清单' })],
        opportunities: [opp({ id: 'o1', title: '秋季招聘', org: '公司' })],
      }),
      'zxqwvk 不存在的词',
    )
    expect(hits).toEqual([])
  })

  it('空查询返回空数组', () => {
    expect(retrieveRag(inputs({ kb: [kbItem({ id: 'a', t: '甲' })] }), '   ')).toEqual([])
  })
})

describe('xqRag 上下文拼装', () => {
  const sample: RagSource[] = [
    {
      type: 'kb',
      id: 'doc-leave',
      title: '请假怎么办理',
      t: '请假怎么办理',
      c: '病假附医院证明。',
      line: 'docs',
      cat: 'doc',
      sourceTitle: '请假流程及材料',
    },
    {
      type: 'opportunity',
      id: 'geely-2026',
      title: '吉利汽车 2026 秋招',
      t: '吉利汽车 2026 秋招',
      c: '研发岗若干。',
      line: '',
      cat: '',
      sourceTitle: '吉利汽车',
      updatedAt: '3月26日',
    },
  ]

  it('按类型分组、逐条编号并带来源', () => {
    const context = buildRagContext(sample)
    expect(context).toContain('■ 办事')
    expect(context).toContain('■ 招聘')
    expect(context).toContain('[1] 请假怎么办理（请假流程及材料）')
    expect(context).toContain('[2] 吉利汽车 2026 秋招（吉利汽车 · 更新于 3月26日）')
    expect(context).toContain('不确定就说没查到')
  })

  it('空列表返回空字符串', () => {
    expect(buildRagContext([])).toBe('')
  })

  it('sourceLabel 按类型与线路给中文标签', () => {
    expect(sourceLabel({ type: 'kb', line: 'docs' })).toBe('办事')
    expect(sourceLabel({ type: 'kb', line: 'school' })).toBe('百科')
    expect(sourceLabel({ type: 'opportunity' })).toBe('招聘')
    expect(sourceLabel({ type: 'dish' })).toBe('美食')
    expect(sourceLabel({ type: 'shop' })).toBe('美食')
    expect(sourceLabel({ type: 'place' })).toBe('地点')
  })
})
