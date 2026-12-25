import type {
  NewsCategory,
  NewsComment,
  NewsItem,
  NewsListParams,
  NewsListResult,
  NewsPayload,
  NewsViewResult,
} from './types'
import { filterNews, findCategory, findComment } from '../lib/newsTree'
import { localDateString } from '../lib/date'
import { officialNewsSeed } from './newsSeed'

const NEWS_KEY = 'xycg_news_mock_v4'
const CATEGORY_KEY = 'xycg_news_categories_v3'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const today = () => localDateString()

export const seedCategories: NewsCategory[] = [
  {
    id: 'campus',
    name: '校园动态',
    slug: 'campus',
    description: '学校要闻、通知公告与校园现场',
    children: [
      {
        id: 'campus-news',
        name: '学校要闻',
        slug: 'campus-news',
        description: '学校官网“学校要闻”“综合新闻”同步',
      },
      {
        id: 'campus-notice',
        name: '通知公告',
        slug: 'notice',
        description: '教务处、人事处等公开通知',
      },
    ],
  },
  {
    id: 'study',
    name: '学习资源',
    slug: 'study',
    description: '教育教学、学术动态与学习资源',
    children: [
      {
        id: 'study-teaching',
        name: '教育教学',
        slug: 'teaching',
        description: '项目制教学、课程与课堂改革',
      },
      {
        id: 'study-research',
        name: '学术动态',
        slug: 'research',
        description: '学术活动、赛事与教研成果',
      },
    ],
  },
  {
    id: 'career',
    name: '求职实习',
    slug: 'career',
    description: '校招、实习与职业准备',
    children: [
      {
        id: 'career-campus',
        name: '校园招聘',
        slug: 'campus-recruit',
        description: '校园招聘、人才项目与就业公告',
      },
      {
        id: 'career-intern',
        name: '实习实践',
        slug: 'intern',
        description: '企业研学、岗位实战与实习项目',
      },
    ],
  },
  {
    id: 'life',
    name: '生活服务',
    slug: 'life',
    description: '校园生活与文体活动',
    children: [{ id: 'life-campus', name: '校园生活', slug: 'campus-life' }],
  },
  {
    id: 'geely',
    name: '吉利专栏',
    slug: 'geely',
    description: '吉利产教融合、校企合作与招聘赛事',
    children: [
      {
        id: 'geely-coop',
        name: '产教融合',
        slug: 'coop',
        description: '吉利汽车研究院、智慧工厂与繁星项目',
      },
      {
        id: 'geely-job',
        name: '招聘与赛事',
        slug: 'geely-job',
        description: '吉利系招聘、极氪主播大赛等',
      },
    ],
  },
  {
    id: 'asean',
    name: '东盟',
    slug: 'asean',
    description: '面向东盟的国际交流与产业合作',
    children: [
      {
        id: 'asean-exchange',
        name: '东盟交流',
        slug: 'exchange',
        description: '中泰交换、丝路青年与人文交流',
      },
      {
        id: 'asean-industry',
        name: '产业合作',
        slug: 'industry',
        description: '中国—东盟 AI、汽车产业出海与人才培养',
      },
    ],
  },
]

export const seedNews: NewsItem[] = officialNewsSeed

function readNews(): NewsItem[] {
  try {
    const raw = localStorage.getItem(NEWS_KEY)
    if (raw) return JSON.parse(raw) as NewsItem[]
  } catch {
    /* ignore */
  }
  return clone(seedNews)
}

function writeNews(items: NewsItem[]) {
  localStorage.setItem(NEWS_KEY, JSON.stringify(items))
}

function readCategories(): NewsCategory[] {
  try {
    const raw = localStorage.getItem(CATEGORY_KEY)
    if (raw) return JSON.parse(raw) as NewsCategory[]
  } catch {
    /* ignore */
  }
  return clone(seedCategories)
}

function writeCategories(categories: NewsCategory[]) {
  localStorage.setItem(CATEGORY_KEY, JSON.stringify(categories))
}

function insertComment(comments: NewsComment[], parentId: string, comment: NewsComment): boolean {
  const parent = findComment(comments, parentId)
  if (!parent) return false
  parent.replies = [...(parent.replies || []), comment]
  return true
}

export const mockNewsRepo = {
  async list(params: NewsListParams = {}): Promise<NewsListResult> {
    const page = Math.max(1, Number(params.page) || 1)
    const pageSize = Math.max(1, Number(params.pageSize) || 20)
    const categories = readCategories()
    const filtered = filterNews(readNews(), params, categories)
    const hot = params.sort === 'hot'
    filtered.sort((a, b) =>
      hot
        ? b.views - a.views || b.publishedAt.localeCompare(a.publishedAt)
        : b.publishedAt.localeCompare(a.publishedAt),
    )
    const start = (page - 1) * pageSize
    return {
      items: clone(filtered.slice(start, start + pageSize)),
      total: filtered.length,
      page,
      pageSize,
    }
  },

  async get(id: string): Promise<NewsItem | undefined> {
    const item = readNews().find((news) => news.id === id)
    return item ? clone(item) : undefined
  },

  async create(payload: NewsPayload): Promise<NewsItem> {
    const items = readNews()
    const item: NewsItem = {
      ...payload,
      id: `n-${Date.now().toString(36)}`,
      updatedAt: today(),
      views: 0,
      comments: [],
    }
    items.unshift(item)
    writeNews(items)
    return clone(item)
  },

  async update(id: string, payload: NewsPayload): Promise<NewsItem | undefined> {
    const items = readNews()
    const index = items.findIndex((news) => news.id === id)
    if (index < 0) return undefined
    const old = items[index]
    const item: NewsItem = {
      ...old,
      ...payload,
      id: old.id,
      views: old.views,
      comments: old.comments,
      updatedAt: today(),
    }
    items[index] = item
    writeNews(items)
    return clone(item)
  },

  async remove(id: string): Promise<boolean> {
    const items = readNews()
    const next = items.filter((news) => news.id !== id)
    if (next.length === items.length) return false
    writeNews(next)
    return true
  },

  async categories(): Promise<NewsCategory[]> {
    return clone(readCategories())
  },

  async addCategory(name: string, parentId?: string): Promise<NewsCategory> {
    const categories = readCategories()
    const category: NewsCategory = {
      id: `cat-${Date.now().toString(36)}`,
      name: name.trim(),
      slug: name.trim().toLowerCase().replace(/\s+/g, '-'),
    }
    if (!parentId) {
      categories.push(category)
    } else {
      const parent = findCategory(categories, parentId)
      if (!parent) throw new Error('分类不存在')
      parent.children = [...(parent.children || []), category]
    }
    writeCategories(categories)
    return clone(category)
  },

  async addComment(newsId: string, author: string, content: string, parentId?: string): Promise<NewsItem> {
    const items = readNews()
    const item = items.find((news) => news.id === newsId)
    if (!item) throw new Error('新闻不存在')
    const comment: NewsComment = {
      id: `c-${Date.now().toString(36)}`,
      author: author.trim() || '本机访客',
      content: content.trim(),
      createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    }
    if (parentId) {
      if (!insertComment(item.comments, parentId, comment)) throw new Error('回复目标不存在')
    } else {
      item.comments.push(comment)
    }
    writeNews(items)
    return clone(item)
  },

  async recordView(newsId: string): Promise<NewsViewResult> {
    const items = readNews()
    const item = items.find((news) => news.id === newsId)
    if (!item) throw new Error('新闻不存在')
    item.views = Math.max(0, Number(item.views) || 0) + 1
    writeNews(items)
    return { id: item.id, views: item.views }
  },

  async comments(newsId: string): Promise<NewsComment[]> {
    const item = readNews().find((news) => news.id === newsId)
    if (!item) throw new Error('新闻不存在')
    return clone(item.comments)
  },
}
