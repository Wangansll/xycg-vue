import type { NewsItem, NewsTopic } from '../api/types'

export interface NewsTopicOption {
  id: NewsTopic
  label: string
  hint: string
}

export const NEWS_TOPIC_OPTIONS: NewsTopicOption[] = [
  { id: 'school', label: '学校', hint: '学校要闻与通知公告' },
  { id: 'asean', label: '东盟', hint: '东盟交流与产业合作' },
  { id: 'guangxi', label: '广西', hint: '正文涉及广西的新闻' },
  { id: 'geely', label: '吉利', hint: '吉利产教融合与招聘赛事' },
]

const ASEAN_RE = /东盟|中国—东盟|中国-东盟|中泰|泰国|马来西亚|越南|印尼|柬埔寨|老挝|缅甸|菲律宾|新加坡|宝腾/
const GEELY_RE = /吉利|极氪|领克|沃尔沃|星睿/

function textOf(item: Pick<NewsItem, 'title' | 'summary' | 'content' | 'tags' | 'author'>): string {
  return [item.title, item.summary, item.content, item.author, ...(item.tags || [])].join(' ')
}

/** 话题匹配只做内容归类，不改变新闻原有分类。 */
export function matchesNewsTopic(
  item: Pick<NewsItem, 'categoryId' | 'title' | 'summary' | 'content' | 'tags' | 'author'>,
  topic: NewsTopic,
): boolean {
  if (topic === 'school') {
    return item.categoryId === 'campus-news' || item.categoryId === 'campus-notice'
  }
  const headline = [item.title, ...(item.tags || [])].join(' ')
  if (topic === 'asean') return item.categoryId.startsWith('asean') || ASEAN_RE.test(headline)
  if (topic === 'guangxi') return textOf(item).includes('广西')
  if (topic === 'geely') return item.categoryId.startsWith('geely') || GEELY_RE.test(headline)
  return false
}
