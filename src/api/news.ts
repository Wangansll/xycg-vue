import { http, USE_MOCK } from './client'
import { mockNewsRepo } from './mockNews'
import type {
  NewsCategory,
  NewsComment,
  NewsItem,
  NewsListParams,
  NewsListResult,
  NewsPayload,
  NewsViewResult,
} from './types'

const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms))

export const newsApi = {
  async list(params: NewsListParams = {}): Promise<NewsListResult> {
    if (USE_MOCK) {
      await wait()
      return mockNewsRepo.list(params)
    }
    const { data } = await http.get<NewsListResult>('/news', { params })
    return data
  },

  async get(id: string): Promise<NewsItem | undefined> {
    if (USE_MOCK) {
      await wait(80)
      return mockNewsRepo.get(id)
    }
    const { data } = await http.get<NewsItem>(`/news/${id}`)
    return data
  },

  async create(payload: NewsPayload): Promise<NewsItem> {
    if (USE_MOCK) {
      await wait()
      return mockNewsRepo.create(payload)
    }
    const { data } = await http.post<NewsItem>('/news', payload)
    return data
  },

  async update(id: string, payload: NewsPayload): Promise<NewsItem | undefined> {
    if (USE_MOCK) {
      await wait()
      return mockNewsRepo.update(id, payload)
    }
    const { data } = await http.put<NewsItem>(`/news/${id}`, payload)
    return data
  },

  async remove(id: string): Promise<boolean> {
    if (USE_MOCK) {
      await wait()
      return mockNewsRepo.remove(id)
    }
    await http.delete(`/news/${id}`)
    return true
  },

  async categories(): Promise<NewsCategory[]> {
    if (USE_MOCK) {
      await wait()
      return mockNewsRepo.categories()
    }
    const { data } = await http.get<NewsCategory[]>('/news/categories')
    return data
  },

  async addCategory(name: string, parentId?: string): Promise<NewsCategory> {
    if (USE_MOCK) {
      await wait()
      return mockNewsRepo.addCategory(name, parentId)
    }
    const { data } = await http.post<NewsCategory>('/news/categories', { name, parentId })
    return data
  },

  async addComment(newsId: string, author: string, content: string, parentId?: string): Promise<NewsItem> {
    if (USE_MOCK) {
      await wait()
      return mockNewsRepo.addComment(newsId, author, content, parentId)
    }
    const { data } = await http.post<NewsItem>(`/news/${newsId}/comments`, {
      author,
      content,
      parentId,
    })
    return data
  },

  /** 记录一次真实浏览；后端可替换为 Redis/MySQL 计数或接入统计平台。 */
  async recordView(newsId: string): Promise<NewsViewResult> {
    if (USE_MOCK) {
      await wait(30)
      return mockNewsRepo.recordView(newsId)
    }
    const { data } = await http.post<NewsViewResult>(`/news/${newsId}/views`)
    return data
  },

  /** 单独拉取评论树，给后续分页/独立评论服务留的接口。 */
  async comments(newsId: string): Promise<NewsComment[]> {
    if (USE_MOCK) {
      await wait(30)
      return mockNewsRepo.comments(newsId)
    }
    const { data } = await http.get<NewsComment[]>(`/news/${newsId}/comments`)
    return data
  },
}
