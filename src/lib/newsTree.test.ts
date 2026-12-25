import { describe, expect, it } from 'vitest'
import type { NewsCategory, NewsComment, NewsItem } from '../api/types'
import {
  categoryIdsInTree,
  countComments,
  filterNews,
  findCategory,
  flattenCategories,
  flattenCommentAuthors,
} from './newsTree'
import { localDateString } from './date'

const categories: NewsCategory[] = [
  {
    id: 'campus',
    name: '校园动态',
    slug: 'campus',
    children: [
      {
        id: 'notice',
        name: '通知公告',
        slug: 'notice',
        children: [{ id: 'exam', name: '教务通知', slug: 'exam' }],
      },
    ],
  },
  { id: 'life', name: '生活服务', slug: 'life' },
]

const makeNews = (patch: Partial<NewsItem>): NewsItem => ({
  id: 'n1',
  title: '选课通知',
  summary: '选课轮次与退改选',
  content: '正文',
  author: '站点编辑',
  categoryId: 'exam',
  tags: ['教务'],
  status: 'published',
  featured: false,
  views: 1,
  publishedAt: '2026-11-26',
  updatedAt: '2026-11-26',
  comments: [],
  ...patch,
})

const comments: NewsComment[] = [
  {
    id: 'c1',
    author: '陈同学',
    content: '学分怎么算',
    createdAt: '2026-11-26 10:12',
    replies: [
      {
        id: 'c2',
        author: '站点编辑',
        content: '以教务系统为准',
        createdAt: '2026-11-26 10:40',
        replies: [
          {
            id: 'c3',
            author: '陈同学',
            content: '明白了',
            createdAt: '2026-11-26 11:02',
            replies: [],
          },
        ],
      },
    ],
  },
]

describe('newsTree', () => {
  it('flattens nested categories with depth and path', () => {
    const flat = flattenCategories(categories)
    expect(flat.map((item) => item.id)).toEqual(['campus', 'notice', 'exam', 'life'])
    expect(flat[2]).toMatchObject({
      depth: 2,
      path: '校园动态 / 通知公告 / 教务通知',
    })
  })

  it('finds nested categories', () => {
    expect(findCategory(categories, 'exam')?.name).toBe('教务通知')
    expect(findCategory(categories, 'missing')).toBeUndefined()
  })

  it('collects the whole category subtree', () => {
    expect(categoryIdsInTree(categories, 'campus')).toEqual(['campus', 'notice', 'exam'])
    expect(categoryIdsInTree(categories, 'life')).toEqual(['life'])
  })

  it('counts comment threads recursively', () => {
    expect(countComments(comments)).toBe(3)
    expect(flattenCommentAuthors(comments)).toEqual(['陈同学', '站点编辑', '陈同学'])
  })

  it('filters by parent category, status and search text', () => {
    const items = [
      makeNews({}),
      makeNews({ id: 'n2', categoryId: 'life', title: '食堂菜单', summary: '口味调查', tags: ['食堂'] }),
      makeNews({ id: 'n3', categoryId: 'exam', status: 'draft', title: '草稿' }),
    ]

    expect(filterNews(items, { categoryId: 'campus' }, categories).map((item) => item.id)).toEqual([
      'n1',
      'n3',
    ])
    expect(
      filterNews(items, { categoryId: 'campus', status: 'published' }, categories).map((item) => item.id),
    ).toEqual(['n1'])
    expect(filterNews(items, { q: '口味' }, categories).map((item) => item.id)).toEqual(['n2'])
    expect(filterNews(items, { q: '教务' }, categories).map((item) => item.id)).toEqual(['n1', 'n3'])
    expect(filterNews(items, {}, categories)).toHaveLength(3)
  })

  it('formats the local calendar date without a UTC day shift', () => {
    expect(localDateString(new Date(2026, 11, 1, 0, 30))).toBe('2026-12-01')
  })
})
