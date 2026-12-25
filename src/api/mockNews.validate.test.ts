import { describe, expect, it } from 'vitest'
import { mockNewsRepo, seedCategories, seedNews } from './mockNews'
import type { NewsCategory } from './types'

function collectIds(nodes: NewsCategory[], out: Set<string> = new Set()): Set<string> {
  for (const node of nodes) {
    out.add(node.id)
    collectIds(node.children || [], out)
  }
  return out
}

describe('mockNews 种子数据合法性', () => {
  const categoryIds = collectIds(seedCategories)

  it('每条新闻的分类都存在于分类树中', () => {
    for (const item of seedNews) {
      expect(categoryIds.has(item.categoryId), `${item.id} 分类缺失: ${item.categoryId}`).toBe(true)
    }
  })

  it('种子内容不再携带演示水印', () => {
    for (const item of seedNews) {
      expect(item.summary.includes('演示'), `${item.id} 摘要仍含「演示」`).toBe(false)
      expect(item.content.includes('演示数据'), `${item.id} 正文仍含「演示数据」`).toBe(false)
      expect(item.tags.includes('演示'), `${item.id} 标签仍含「演示」`).toBe(false)
    }
  })

  it('featured 置顶至多一条且为已发布', () => {
    const featured = seedNews.filter((item) => item.featured)
    expect(featured.length).toBeLessThanOrEqual(1)
    for (const item of featured) expect(item.status).toBe('published')
  })

  it('每条已发布新闻有实质正文（≥200 字）与 2 个以上标签', () => {
    for (const item of seedNews) {
      if (item.status !== 'published') continue
      expect(item.content.length, `${item.id} 正文过短`).toBeGreaterThanOrEqual(200)
      expect(item.tags.length, `${item.id} 标签过少`).toBeGreaterThanOrEqual(2)
    }
  })

  it('官网新闻保留发布时间、原文链接，且不预置伪造评论', () => {
    expect(seedNews.length).toBeGreaterThanOrEqual(20)
    for (const item of seedNews) {
      expect(item.publishedAt, `${item.id} 缺少发布时间`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(item.sourceUrl, `${item.id} 缺少官网原文链接`).toMatch(
        /^https:\/\/www\.gxxshxy\.edu\.cn\/info\//,
      )
      expect(item.comments, `${item.id} 不应预置评论`).toHaveLength(0)
    }
  })

  it('评论树 id 唯一', () => {
    const walk = (
      comments: { id: string; replies?: { id: string; replies?: unknown[] }[] }[],
      out: Set<string>,
    ) => {
      for (const comment of comments) {
        expect(out.has(comment.id), `评论 id 重复: ${comment.id}`).toBe(false)
        out.add(comment.id)
        walk((comment.replies || []) as never, out)
      }
    }
    const seen = new Set<string>()
    for (const item of seedNews) walk(item.comments, seen)
  })

  it('repo.list 支持按浏览量排序', async () => {
    const hot = await mockNewsRepo.list({ status: 'published', sort: 'hot', pageSize: 999 })
    const views = hot.items.map((item) => item.views)
    const sorted = [...views].sort((a, b) => b - a)
    expect(views).toEqual(sorted)
    expect(hot.total).toBeGreaterThan(10)
  })
})
