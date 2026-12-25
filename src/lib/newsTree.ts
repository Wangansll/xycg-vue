import type { NewsCategory, NewsComment, NewsItem, NewsListParams } from '../api/types'
import { matchesNewsTopic } from './newsTopics'

export interface FlatCategory extends NewsCategory {
  depth: number
  path: string
}

export function flattenCategories(
  categories: NewsCategory[],
  depth = 0,
  parents: NewsCategory[] = [],
): FlatCategory[] {
  return categories.flatMap((category) => {
    const path = [...parents, category]
    return [
      { ...category, depth, path: path.map((item) => item.name).join(' / ') },
      ...flattenCategories(category.children || [], depth + 1, path),
    ]
  })
}

export function findCategory(categories: NewsCategory[], id: string): NewsCategory | undefined {
  for (const category of categories) {
    if (category.id === id) return category
    const found = findCategory(category.children || [], id)
    if (found) return found
  }
  return undefined
}

/** 在评论树里按 id 查一条评论（深度优先）。 */
export function findComment(comments: NewsComment[], id: string): NewsComment | undefined {
  for (const comment of comments) {
    if (comment.id === id) return comment
    const found = findComment(comment.replies || [], id)
    if (found) return found
  }
  return undefined
}

export function countComments(comments: NewsComment[] = []): number {
  return comments.reduce((total, comment) => total + 1 + countComments(comment.replies || []), 0)
}

export function categoryIdsInTree(categories: NewsCategory[], id: string): string[] {
  const root = findCategory(categories, id)
  if (!root) return [id]
  const ids: string[] = []
  const walk = (node: NewsCategory) => {
    ids.push(node.id)
    ;(node.children || []).forEach(walk)
  }
  walk(root)
  return ids
}

export function filterNews(
  items: NewsItem[],
  params: NewsListParams,
  categories: NewsCategory[] = [],
): NewsItem[] {
  const q = String(params.q || '')
    .trim()
    .toLowerCase()
  const categoryIds =
    params.categoryId && categories.length
      ? categoryIdsInTree(categories, params.categoryId)
      : params.categoryId
        ? [params.categoryId]
        : []
  return items.filter((item) => {
    if (params.status && params.status !== 'all' && item.status !== params.status) return false
    if (params.topic && !matchesNewsTopic(item, params.topic)) return false
    if (categoryIds.length && !categoryIds.includes(item.categoryId)) return false
    if (!q) return true
    return [item.title, item.summary, item.content, item.author, ...item.tags]
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
}

export function flattenCommentAuthors(comments: NewsComment[] = []): string[] {
  return comments.flatMap((comment) => [comment.author, ...flattenCommentAuthors(comment.replies || [])])
}
