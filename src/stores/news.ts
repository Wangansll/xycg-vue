import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { newsApi } from '../api/news'
import type { NewsCategory, NewsItem, NewsListParams, NewsPayload } from '../api/types'
import { errorMessage } from '../lib/errors'
import { findCategory, flattenCategories } from '../lib/newsTree'

export const useNewsStore = defineStore('news', () => {
  const items = ref<NewsItem[]>([])
  const categories = ref<NewsCategory[]>([])
  const current = ref<NewsItem | null>(null)
  const total = ref(0)
  const loading = ref(false)
  const error = ref('')

  let listRequestId = 0
  let itemRequestId = 0

  const flatCategories = computed(() => flattenCategories(categories.value))
  const published = computed(() => items.value.filter((item) => item.status === 'published'))
  const drafts = computed(() => items.value.filter((item) => item.status === 'draft'))

  const categoryCounts = computed<Record<string, number>>(() => {
    const counts: Record<string, number> = {}
    for (const item of items.value) {
      counts[item.categoryId] = (counts[item.categoryId] || 0) + 1
    }
    return counts
  })

  function categoryName(id: string): string {
    return findCategory(categories.value, id)?.name || '未分类'
  }

  async function fetchCategories() {
    categories.value = await newsApi.categories()
  }

  async function fetchList(params: NewsListParams = {}) {
    // 分页大小由调用方显式传入；统计页临时用 pageSize: 9999，不要依赖隐式默认值。
    const requestId = ++listRequestId
    loading.value = true
    error.value = ''
    try {
      const result = await newsApi.list(params)
      if (requestId === listRequestId) {
        items.value = result.items
        total.value = result.total
      }
      return result
    } catch (err) {
      if (requestId === listRequestId) {
        error.value = errorMessage(err, '新闻加载失败')
      }
      return { items: [], total: 0, page: 1, pageSize: 20 }
    } finally {
      if (requestId === listRequestId) loading.value = false
    }
  }

  async function fetchItem(id: string) {
    const requestId = ++itemRequestId
    loading.value = true
    error.value = ''
    try {
      const item = (await newsApi.get(id)) || null
      if (requestId === itemRequestId) current.value = item
      return item
    } catch (err) {
      if (requestId === itemRequestId) {
        error.value = errorMessage(err, '新闻加载失败')
        current.value = null
      }
      return null
    } finally {
      if (requestId === itemRequestId) loading.value = false
    }
  }

  async function save(payload: NewsPayload, id?: string) {
    const saved = id ? await newsApi.update(id, payload) : await newsApi.create(payload)
    if (!saved) throw new Error('保存失败，新闻不存在')
    const index = items.value.findIndex((item) => item.id === saved.id)
    if (index >= 0) items.value[index] = saved
    else items.value.unshift(saved)
    current.value = saved
    return saved
  }

  async function remove(id: string) {
    const ok = await newsApi.remove(id)
    if (ok) {
      items.value = items.value.filter((item) => item.id !== id)
      if (current.value?.id === id) current.value = null
    }
    return ok
  }

  async function addComment(newsId: string, author: string, content: string, parentId?: string) {
    const updated = await newsApi.addComment(newsId, author, content, parentId)
    current.value = updated
    const index = items.value.findIndex((item) => item.id === updated.id)
    if (index >= 0) items.value[index] = updated
    return updated
  }

  async function fetchComments(newsId: string) {
    const comments = await newsApi.comments(newsId)
    if (current.value?.id === newsId) current.value.comments = comments
    const index = items.value.findIndex((item) => item.id === newsId)
    if (index >= 0) items.value[index].comments = comments
    return comments
  }

  async function recordView(newsId: string) {
    const result = await newsApi.recordView(newsId)
    if (current.value?.id === newsId) current.value.views = result.views
    const index = items.value.findIndex((item) => item.id === newsId)
    if (index >= 0) items.value[index].views = result.views
    return result
  }

  async function addCategory(name: string, parentId?: string) {
    const category = await newsApi.addCategory(name, parentId)
    await fetchCategories()
    return category
  }

  function resetCurrent() {
    current.value = null
    error.value = ''
  }

  return {
    items,
    categories,
    current,
    total,
    loading,
    error,
    flatCategories,
    published,
    drafts,
    categoryCounts,
    categoryName,
    fetchCategories,
    fetchList,
    fetchItem,
    save,
    remove,
    addComment,
    fetchComments,
    recordView,
    addCategory,
    resetCurrent,
  }
})
