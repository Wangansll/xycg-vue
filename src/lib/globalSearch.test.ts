import { describe, expect, it } from 'vitest'
import {
  GROUP_LABELS,
  groupHits,
  highlightSegments,
  matchDocs,
  pickSnippet,
  tokenize,
  type SearchDoc,
} from './globalSearch'

function doc(partial: Partial<SearchDoc> & Pick<SearchDoc, 'key' | 'group' | 'title'>): SearchDoc {
  return {
    subType: 'kb',
    body: '',
    raw: null,
    ...partial,
  }
}

describe('tokenize', () => {
  it('splits whitespace and punctuation, lowercases and dedupes', () => {
    expect(tokenize('  请假,补考 补考、图书馆/医保 ')).toEqual(['请假', '补考', '图书馆', '医保'])
  })

  it('returns empty array for blank input', () => {
    expect(tokenize('')).toEqual([])
    expect(tokenize('   ')).toEqual([])
    expect(tokenize('，、；')).toEqual([])
  })
})

describe('matchDocs 打分排序', () => {
  const docs = [
    doc({
      key: 'body-only',
      group: 'wiki',
      title: '校园生活常识',
      body: '图书馆入馆需要遵守相关规定，凭校园证进入借阅区域。',
    }),
    doc({
      key: 'title-hit',
      group: 'wiki',
      title: '图书馆入馆指南',
      body: '介绍开放时间与借阅规则。',
    }),
    doc({
      key: 'no-hit',
      group: 'career',
      title: '吉利百矿校招',
      body: '面向应届毕业生招聘财务与人力岗位。',
    }),
  ]

  it('excludes non-matching entries and ranks title hit above body hit', () => {
    const hits = matchDocs(docs, '图书馆')
    expect(hits.map((hit) => hit.key)).toEqual(['title-hit', 'body-only'])
    expect(hits.every((hit) => hit.score > 0)).toBe(true)
  })

  it('returns empty list for blank query', () => {
    expect(matchDocs(docs, '')).toEqual([])
    expect(matchDocs(docs, '   ')).toEqual([])
  })

  it('keeps raw record and meta attached to the hit', () => {
    const target = doc({
      key: 'with-meta',
      group: 'docs',
      title: '请假流程与材料',
      body: '病假事假申请流程说明。',
      meta: { source: '学工通知', updatedAt: '2026-09-01' },
      raw: { id: 'doc-leave' },
    })
    const [hit] = matchDocs([target], '请假')
    expect(hit?.raw).toEqual({ id: 'doc-leave' })
    expect(hit?.meta).toEqual({ source: '学工通知', updatedAt: '2026-09-01' })
  })

  it('breaks score ties by title then key, without mutating input', () => {
    const tieA = doc({ key: 'k-b', group: 'food', title: '螺蛳粉', body: '老友粉螺蛳粉都有。' })
    const tieB = doc({ key: 'k-a', group: 'food', title: '老友粉', body: '老友粉螺蛳粉都有。' })
    const input = [tieA, tieB]
    const hits = matchDocs(input, '粉')
    expect(hits.map((hit) => hit.key)).toEqual(['k-a', 'k-b'])
    expect(input.map((item) => item.key)).toEqual(['k-b', 'k-a'])
  })
})

describe('groupHits 分组', () => {
  it('collects hits into fixed groups and keeps empty groups', () => {
    const hits = matchDocs(
      [
        doc({ key: 'd1', group: 'docs', title: '请假流程', body: '请假怎么申请。' }),
        doc({ key: 'w1', group: 'wiki', title: '学校简介', body: '学校办学性质介绍。' }),
        doc({ key: 'f1', group: 'food', title: '可乐', body: '冰镇可乐饮品。' }),
      ],
      '请假 学校 可乐',
    )
    const groups = groupHits(hits)
    expect(groups.docs.map((hit) => hit.key)).toEqual(['d1'])
    expect(groups.wiki.map((hit) => hit.key)).toEqual(['w1'])
    expect(groups.career).toEqual([])
    expect(groups.food.map((hit) => hit.key)).toEqual(['f1'])
    expect(groups.place).toEqual([])
    expect(Object.keys(GROUP_LABELS).sort()).toEqual(Object.keys(groups).sort())
  })
})

describe('pickSnippet 摘要截取', () => {
  const body =
    '新生入学后须先完成报到手续，随后到图书馆办理借阅权限，体检安排在报到当日下午进行，请注意携带证件。'

  it('returns context around the earliest hit instead of the plain head', () => {
    const snippet = pickSnippet(body, ['图书馆'])
    expect(snippet).toContain('图书馆')
    expect(snippet.length).toBeLessThanOrEqual(90)
  })

  it('clips head when no term matches', () => {
    const snippet = pickSnippet(body, ['不存在的词'])
    expect(snippet.startsWith('新生入学')).toBe(true)
    expect(snippet.length).toBeLessThanOrEqual(80)
  })

  it('returns empty string for blank body', () => {
    expect(pickSnippet('', ['请假'])).toBe('')
    expect(pickSnippet('   ', ['请假'])).toBe('')
  })

  it('returns head excerpt when terms list is empty', () => {
    const snippet = pickSnippet(body, [])
    expect(snippet.startsWith('新生入学')).toBe(true)
  })
})

describe('highlightSegments 高亮切片', () => {
  it('marks matched terms and keeps plain segments outside', () => {
    const segs = highlightSegments('图书馆入馆指南与借阅规则', ['图书馆'])
    expect(segs).toEqual([
      { text: '图书馆', hit: true },
      { text: '入馆指南与借阅规则', hit: false },
    ])
  })

  it('matches any of multiple terms case-insensitively', () => {
    const segs = highlightSegments('先办请假，再去补考', ['补考', '请假'])
    expect(segs.map((seg) => seg.text)).toEqual(['先办', '请假', '，再去', '补考'])
    expect(segs.filter((seg) => seg.hit).map((seg) => seg.text)).toEqual(['请假', '补考'])
  })

  it('returns one plain segment when terms are empty', () => {
    expect(highlightSegments('任意文本', [])).toEqual([{ text: '任意文本', hit: false }])
    expect(highlightSegments('', ['请假'])).toEqual([{ text: '', hit: false }])
  })
})
