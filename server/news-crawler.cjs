// server/news-crawler.cjs —— 学校官网公开新闻抓取器
// 设计目标：快照文件可替换、定时任务可开关、抓取失败不破坏现有数据。
const fs = require('fs')
const path = require('path')

const ORIGIN = 'https://www.gxxshxy.edu.cn'
const OWNER = '1645930910'
const DATA_FILE = process.env.NEWS_DATA_FILE
  ? path.resolve(process.env.NEWS_DATA_FILE)
  : path.join(__dirname, 'data', 'news.json')
const COLUMNS = [
  { key: 'xxyw', label: '学校要闻', path: '/xwzx/xxyw.htm' },
  { key: 'zhxw', label: '综合新闻', path: '/xwzx/zhxw.htm' },
  { key: 'jyjx', label: '教育教学', path: '/xwzx/jyjx.htm' },
  { key: 'tzgg', label: '通知公告', path: '/xwzx/tzgg.htm' },
  { key: 'mtgz', label: '媒体关注', path: '/xwzx/mtgz.htm' },
  { key: 'xsdt', label: '学术动态', path: '/xwzx/xsdt.htm' },
]
const KEYWORD_TAGS = [
  ['人工智能', 'AI'],
  ['AI', 'AI'],
  ['吉利', '吉利'],
  ['极氪', '极氪'],
  ['宝腾', '宝腾'],
  ['东盟', '东盟'],
  ['中泰', '中泰'],
  ['产教融合', '产教融合'],
  ['项目制', '项目制教学'],
  ['教学', '教学'],
  ['招聘', '招聘'],
  ['就业', '就业'],
  ['实习', '实习'],
  ['大赛', '竞赛'],
  ['论坛', '论坛'],
  ['研学', '研学'],
  ['转专业', '转专业'],
  ['通知', '通知'],
  ['学术', '学术'],
  ['数字艺术', '数字艺术'],
]

const state = {
  running: false,
  lastRun: '',
  lastError: '',
  lastResult: null,
}

function intervalMinutes() {
  const raw = process.env.NEWS_CRAWL_INTERVAL_MINUTES
  if (raw === undefined || raw === '') return 360
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : 360
}

function maxArticles() {
  const value = Number(process.env.NEWS_CRAWL_MAX_ARTICLES)
  return Number.isFinite(value) && value > 0 ? Math.min(200, value) : 96
}

function perColumnLimit() {
  const value = Number(process.env.NEWS_CRAWL_PER_COLUMN)
  return Number.isFinite(value) && value > 0 ? Math.min(50, value) : 16
}

function pageLimit() {
  const value = Number(process.env.NEWS_CRAWL_PAGES)
  return Number.isFinite(value) && value > 0 ? Math.min(20, value) : 6
}

function decodeEntities(input = '') {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
}

function stripHtml(input = '') {
  return decodeEntities(
    input
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function fetchText(url, timeout = 20000) {
  const response = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
      accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`)
  return response.text()
}

function parseList(html, columnKey, columnLabel) {
  const chunks = html.split('<div class="newlist-list">').slice(1)
  const out = []
  for (const chunk of chunks) {
    const href = chunk.match(/href="((?:\.\.\/)+info\/\d+\/\d+\.htm)"/)?.[1]
    if (!href) continue
    const title = chunk.match(/<h3><a[^>]*>([\s\S]*?)<\/a><\/h3>/)?.[1]
    const summary = chunk.match(/<p><a[^>]*>([\s\S]*?)<\/a>\s*<br>\s*日期：([\d-]+)/)
    if (!title) continue
    out.push({
      column: columnKey,
      columnLabel,
      url: new URL(href, `${ORIGIN}/xwzx/${columnKey}.htm`).href,
      title: stripHtml(title),
      summary: stripHtml(summary?.[1] || ''),
      date: summary?.[2] || '',
    })
  }
  return out
}

function nextListUrl(html, currentUrl) {
  const match = html.match(/<a[^>]+href="([^"]+)"[^>]*>\s*下页\s*<\/a>/i)
  if (!match) return ''
  try {
    return new URL(match[1], currentUrl).href
  } catch {
    return ''
  }
}

async function crawlColumn(column) {
  const out = []
  const visited = new Set()
  let url = `${ORIGIN}${column.path}`
  for (let page = 0; page < pageLimit() && url && !visited.has(url); page++) {
    visited.add(url)
    let html
    try {
      html = await fetchText(url)
    } catch (error) {
      if (!out.length) throw error
      console.error(`[news-crawler] 列表翻页失败 ${column.key} ${url}`, error.message)
      break
    }
    out.push(...parseList(html, column.key, column.label))
    url = nextListUrl(html, url)
  }
  return out
}

async function getViews(id) {
  try {
    const text = await (
      await fetch(
        `${ORIGIN}/system/resource/code/news/click/dynclicks.jsp?clickid=${id}&owner=${OWNER}&clicktype=wbnews`,
        { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) },
      )
    ).text()
    const value = Number(String(text).replace(/[^\d]/g, ''))
    return Number.isFinite(value) ? value : 0
  } catch {
    return 0
  }
}

function normalizeDate(value, fallback) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return value
  if (/^\d{1,2}月\d{1,2}日$/.test(value || '')) {
    const [month, day] = value.replace('月', '-').replace('日', '').split('-')
    return `${new Date().getFullYear()}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  return fallback
}

function pickCategory(column, title, lead) {
  const text = `${title} ${lead}`
  const geely = /吉利|极氪|领克|沃尔沃|星睿/.test(title)
  const asean = /东盟|中国—东盟|中泰|泰国|马来西亚|越南|印尼|柬埔寨|老挝|缅甸|菲律宾|新加坡|宝腾/.test(title)
  if (asean) {
    return /产业|汽车|AI|人工智能|出海|人才/.test(title) ? 'asean-industry' : 'asean-exchange'
  }
  if (geely) {
    return /招聘|大赛|主播|实习|就业|岗位/.test(title) ? 'geely-job' : 'geely-coop'
  }
  if (column === 'tzgg') return /招聘|人才|应聘/.test(text) ? 'career-campus' : 'campus-notice'
  if (column === 'jyjx') return 'study-teaching'
  if (column === 'xsdt') return 'study-research'
  if (/招聘|就业|人才/.test(title)) return 'career-campus'
  if (/实习|研学|岗位实战/.test(title)) return 'career-intern'
  if (/运动会|比赛|晚会|活动|文化节/.test(title)) return 'life-campus'
  return 'campus-news'
}

function makeTags(item, categoryId) {
  const text = `${item.title} ${item.content}`
  const tags = ['学校官网', item.columnLabel]
  for (const [needle, tag] of KEYWORD_TAGS) {
    if (text.includes(needle) && !tags.includes(tag)) tags.push(tag)
  }
  if (categoryId.startsWith('geely') && !tags.includes('吉利')) tags.push('吉利')
  if (categoryId.startsWith('asean') && !tags.includes('东盟')) tags.push('东盟')
  return [...new Set(tags)].slice(0, 6)
}

function buildItem(raw, index, categoryId) {
  const paragraphs = raw.paragraphs.filter(Boolean)
  const content = paragraphs.join('\n\n')
  if (content.length < 200) return null
  const summary = (paragraphs[0] || raw.summary || '').replace(/\s+/g, ' ').trim()
  const officialId = raw.officialId
  const sourceName = raw.source || '学校官网'
  return {
    id: `n-official-${officialId}`,
    title: raw.title,
    summary: summary.length > 150 ? `${summary.slice(0, 150)}…` : summary,
    content,
    categoryId,
    author: sourceName,
    sourceName,
    sourceUrl: raw.url,
    cover: raw.cover && !/icon_|logo|qr/i.test(raw.cover) ? raw.cover : undefined,
    tags: makeTags({ ...raw, content }, categoryId),
    publishedAt: normalizeDate(raw.date, raw.dateText || new Date().toISOString().slice(0, 10)),
    updatedAt: normalizeDate(raw.date, raw.dateText || new Date().toISOString().slice(0, 10)),
    status: 'published',
    featured: index === 0,
    views: raw.views || 0,
    comments: [],
  }
}

function collectCategoryIds(nodes, out = new Set()) {
  for (const node of nodes || []) {
    out.add(node.id)
    collectCategoryIds(node.children || [], out)
  }
  return out
}

function oldSnapshot() {
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
    return {
      categories: Array.isArray(data.categories) ? data.categories : [],
      items: Array.isArray(data.items) ? data.items : [],
    }
  } catch {
    return { categories: [], items: [] }
  }
}

function pickFeatured(items) {
  const firstNews = items.find((item) => item.categoryId === 'campus-news')
  const target = firstNews || items[0]
  if (target) target.featured = true
}

async function parseArticle(item) {
  const html = await fetchText(item.url)
  const id = item.url.match(/\/(\d+)\.htm/)?.[1] || ''
  const title = stripHtml(html.match(/<div class="articleleft">\s*<h1>([\s\S]*?)<\/h1>/)?.[1] || item.title)
  const bodyHtml = html.match(/<div id="vsb_content">([\s\S]*?)<div id="div_vote_id">/)?.[1] || ''
  const content = stripHtml(bodyHtml)
  const source =
    stripHtml(html.match(/<span>来源：([\s\S]*?)<\/span>/)?.[1] || '')
      .replace(/\s+/g, ' ')
      .trim() || '学校官网'
  const dateText = stripHtml(html.match(/<span class="fbsj">([\s\S]*?)<\/span>/)?.[1] || '').trim()
  const firstImage = bodyHtml.match(/<img[^>]+src="([^"]+)"/i)?.[1] || ''
  const paragraphs = content
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter(
      (paragraph) => paragraph.length > 0 && !/^(校对|编辑|一审一校|二审二校|三审三校)[：:]/.test(paragraph),
    )
  return {
    ...item,
    officialId: id,
    title,
    source,
    dateText,
    paragraphs,
    cover: firstImage ? new URL(firstImage, ORIGIN).href : '',
    views: id ? await getViews(id) : 0,
  }
}

async function mapLimit(list, limit, worker) {
  const output = new Array(list.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, list.length) }, async () => {
    for (;;) {
      const index = cursor++
      if (index >= list.length) return
      output[index] = await worker(list[index], index)
    }
  })
  await Promise.all(runners)
  return output
}

async function crawlNews({ dryRun = false } = {}) {
  if (state.running) return { ok: false, error: '已有爬取任务在运行' }
  state.running = true
  state.lastError = ''
  const startedAt = Date.now()
  try {
    const listed = []
    for (const column of COLUMNS) {
      try {
        listed.push(...(await crawlColumn(column)))
      } catch (error) {
        console.error(`[news-crawler] 列表抓取失败 ${column.key}`, error.message)
      }
    }
    const seen = new Set()
    const candidates = listed
      .filter((item) => {
        if (seen.has(item.url)) return false
        seen.add(item.url)
        return true
      })
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))

    const perColumn = new Map()
    const selected = []
    for (const item of candidates) {
      const count = perColumn.get(item.column) || 0
      if (count >= perColumnLimit()) continue
      perColumn.set(item.column, count + 1)
      selected.push(item)
      if (selected.length >= maxArticles()) break
    }

    const parsed = await mapLimit(selected, 4, async (item) => {
      try {
        return await parseArticle(item)
      } catch (error) {
        console.error(`[news-crawler] 详情抓取失败 ${item.url}`, error.message)
        return null
      }
    })
    const old = oldSnapshot()
    const validCategoryIds = collectCategoryIds(old.categories)
    const oldById = new Map(old.items.map((item) => [item.id, item]))
    const crawledItems = parsed
      .filter(Boolean)
      .map((raw, index) => {
        let categoryId = pickCategory(
          raw.column,
          raw.title,
          (raw.paragraphs[0] || raw.summary || '').slice(0, 600),
        )
        if (!validCategoryIds.has(categoryId)) categoryId = 'campus-news'
        const item = buildItem(raw, index, categoryId)
        if (!item) return null
        const previous = oldById.get(item.id)
        if (previous?.cover?.startsWith('/news/')) item.cover = previous.cover
        return item
      })
      .filter(Boolean)

    // 多页抓取只覆盖最近一段；旧快照里仍有效的官网新闻继续保留，避免越抓越少。
    const crawledIds = new Set(crawledItems.map((item) => item.id))
    const archivedItems = old.items.filter(
      (item) => item.id?.startsWith('n-official-') && !crawledIds.has(item.id),
    )
    const items = [...crawledItems, ...archivedItems]
      .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))
      .slice(0, maxArticles())

    if (!items.length) throw new Error('未抓到有效新闻，保留旧快照')
    items.forEach((item) => {
      item.featured = false
    })
    pickFeatured(items)
    const snapshot = {
      source: ORIGIN,
      fetchedAt: new Date().toISOString(),
      categories: old.categories,
      items,
    }
    if (!dryRun) {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
      const temp = `${DATA_FILE}.tmp`
      fs.writeFileSync(temp, JSON.stringify(snapshot, null, 2), 'utf8')
      fs.renameSync(temp, DATA_FILE)
    }
    state.lastRun = new Date().toISOString()
    state.lastResult = {
      ok: true,
      fetchedAt: snapshot.fetchedAt,
      items: items.length,
      candidates: candidates.length,
      selected: selected.length,
      categories: old.categories.length,
      columns: Object.fromEntries(
        [...new Set(items.map((item) => item.categoryId))].map((id) => [
          id,
          items.filter((item) => item.categoryId === id).length,
        ]),
      ),
      dryRun,
      durationMs: Date.now() - startedAt,
    }
    return state.lastResult
  } catch (error) {
    state.lastError = error.message || String(error)
    state.lastRun = new Date().toISOString()
    state.lastResult = { ok: false, error: state.lastError, durationMs: Date.now() - startedAt }
    return state.lastResult
  } finally {
    state.running = false
  }
}

function startNewsScheduler({ onUpdate } = {}) {
  const minutes = intervalMinutes()
  if (!Number.isFinite(minutes) || minutes <= 0) return { stop() {} }
  let timer = null
  const run = async () => {
    if (state.running) return
    const result = await crawlNews()
    if (result.ok && typeof onUpdate === 'function') onUpdate()
    return result
  }
  if (/^(1|true|yes)$/i.test(process.env.NEWS_CRAWL_ON_START || '')) {
    setTimeout(() => void run(), 3000).unref?.()
  }
  timer = setInterval(() => void run(), minutes * 60000)
  timer.unref?.()
  return { run, stop: () => timer && clearInterval(timer) }
}

function getCrawlStatus() {
  return {
    ok: true,
    running: state.running,
    intervalMinutes: intervalMinutes(),
    lastRun: state.lastRun,
    lastError: state.lastError,
    lastResult: state.lastResult,
  }
}

if (require.main === module) {
  crawlNews({ dryRun: process.argv.includes('--dry-run') }).then((result) => {
    console.log(JSON.stringify(result, null, 2))
    process.exit(result.ok ? 0 : 1)
  })
}

module.exports = { crawlNews, startNewsScheduler, getCrawlStatus }
