import { describe, expect, it } from 'vitest'
import type { NewsItem } from '../api/types'
import { filterNews } from './newsTree'
import { matchesNewsTopic, NEWS_TOPIC_OPTIONS } from './newsTopics'

function item(overrides: Partial<NewsItem> & { id: string }): NewsItem {
  return {
    title: '',
    summary: '',
    content: '',
    categoryId: 'campus-news',
    author: '学校官网',
    tags: [],
    publishedAt: '2026-12-05',
    updatedAt: '2026-12-05',
    status: 'published',
    views: 0,
    comments: [],
    ...overrides,
  }
}

describe('news topics', () => {
  it('offers the four content topics in order', () => {
    expect(NEWS_TOPIC_OPTIONS.map((option) => option.label)).toEqual(['学校', '东盟', '广西', '吉利'])
  })

  it('matches school, ASEAN, Guangxi and Geely content without changing categories', () => {
    const school = item({ id: 'school', categoryId: 'campus-news' })
    const asean = item({ id: 'asean', categoryId: 'campus-news', title: '中国—东盟青年对话' })
    const guangxi = item({ id: 'guangxi', categoryId: 'study-teaching', title: '广西高校大赛' })
    const geely = item({ id: 'geely', categoryId: 'career-campus', title: '吉利产业学院开课' })

    expect(matchesNewsTopic(school, 'school')).toBe(true)
    expect(matchesNewsTopic(asean, 'asean')).toBe(true)
    expect(matchesNewsTopic(guangxi, 'guangxi')).toBe(true)
    expect(matchesNewsTopic(geely, 'geely')).toBe(true)
    expect(matchesNewsTopic(guangxi, 'school')).toBe(false)
  })

  it('filters a list by topic before pagination', () => {
    const items = [
      item({ id: 'a', categoryId: 'campus-news' }),
      item({ id: 'b', categoryId: 'study-teaching', content: '广西壮族自治区' }),
      item({ id: 'c', categoryId: 'asean-exchange', title: '中泰交流' }),
      item({ id: 'd', categoryId: 'geely-coop', title: '极氪直播' }),
    ]

    expect(filterNews(items, { topic: 'guangxi' }).map((news) => news.id)).toEqual(['b'])
    expect(filterNews(items, { topic: 'asean' }).map((news) => news.id)).toEqual(['c'])
    expect(filterNews(items, { topic: 'geely' }).map((news) => news.id)).toEqual(['d'])
  })
})
