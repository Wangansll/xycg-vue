import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { newsApi } from '../api/news'
import type { NewsItem, NewsListResult } from '../api/types'
import { useNewsStore } from './news'

vi.mock('../api/news', () => ({
  newsApi: {
    list: vi.fn(),
    get: vi.fn(),
    categories: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    addComment: vi.fn(),
    comments: vi.fn(),
    recordView: vi.fn(),
    addCategory: vi.fn(),
  },
}))

function makeItem(id: string): NewsItem {
  return {
    id,
    title: id,
    summary: '',
    content: '',
    categoryId: 'campus',
    author: 'test',
    tags: [],
    publishedAt: '2026-12-02',
    updatedAt: '2026-12-02',
    status: 'published',
    views: 0,
    comments: [],
  }
}

function result(items: NewsItem[], page = 1): NewsListResult {
  return { items, total: items.length, page, pageSize: 20 }
}

describe('news store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('forwards pagination and filter params to the API', async () => {
    vi.mocked(newsApi.list).mockResolvedValue(result([makeItem('a')], 2))
    const news = useNewsStore()

    await news.fetchList({ page: 2, pageSize: 20, status: 'published', q: '食堂' })

    expect(newsApi.list).toHaveBeenCalledWith({
      pageSize: 20,
      page: 2,
      status: 'published',
      q: '食堂',
    })
    expect(news.total).toBe(1)
  })

  it('ignores stale list responses when a newer request wins', async () => {
    let resolveFirst!: (value: NewsListResult) => void
    let resolveSecond!: (value: NewsListResult) => void
    const first = new Promise<NewsListResult>((resolve) => {
      resolveFirst = resolve
    })
    const second = new Promise<NewsListResult>((resolve) => {
      resolveSecond = resolve
    })
    vi.mocked(newsApi.list).mockReturnValueOnce(first).mockReturnValueOnce(second)
    const news = useNewsStore()

    const firstRequest = news.fetchList({ page: 1 })
    const secondRequest = news.fetchList({ page: 2 })
    resolveFirst(result([makeItem('old')]))
    resolveSecond(result([makeItem('new')], 2))
    await Promise.all([firstRequest, secondRequest])

    expect(news.items.map((item) => item.id)).toEqual(['new'])
    expect(news.total).toBe(1)
  })

  it('uses the normalized API error message', async () => {
    vi.mocked(newsApi.list).mockRejectedValue({ userMessage: '接口不可用' })
    const news = useNewsStore()

    await news.fetchList()

    expect(news.error).toBe('接口不可用')
    expect(news.loading).toBe(false)
  })

  it('writes the latest view count back to current and list items', async () => {
    const item = makeItem('a')
    item.views = 10
    vi.mocked(newsApi.get).mockResolvedValue(item)
    vi.mocked(newsApi.recordView).mockResolvedValue({ id: 'a', views: 11 })
    const news = useNewsStore()

    await news.fetchItem('a')
    await news.recordView('a')

    expect(newsApi.recordView).toHaveBeenCalledWith('a')
    expect(news.current?.views).toBe(11)
  })
})
