// server/news.cjs —— 新闻数据 + 后台写接口
// 快照来自学校官网公开新闻（server/data/news.json）；浏览量与评论单独落在
// server/data/news-runtime.json，方便后续换成 MySQL/Redis 时保持同一组 API。
const fs = require('fs')
const path = require('path')
const { crawlNews, getCrawlStatus } = require('./news-crawler.cjs')

const DATA_FILE = path.join(__dirname, 'data', 'news.json')
const RUNTIME_FILE = path.join(__dirname, 'data', 'news-runtime.json')
const MAX_BODY = 4 * 1024 * 1024

const clone = (value) => JSON.parse(JSON.stringify(value))
const today = () => new Date().toISOString().slice(0, 10)

function loadRuntime() {
  try {
    const raw = fs.readFileSync(RUNTIME_FILE, 'utf8')
    const data = JSON.parse(raw)
    return {
      views: data.views && typeof data.views === 'object' ? data.views : {},
      comments: data.comments && typeof data.comments === 'object' ? data.comments : {},
    }
  } catch {
    return { views: {}, comments: {} }
  }
}

const runtime = loadRuntime()

function persistRuntime() {
  try {
    fs.mkdirSync(path.dirname(RUNTIME_FILE), { recursive: true })
    const temp = `${RUNTIME_FILE}.tmp`
    fs.writeFileSync(
      temp,
      JSON.stringify({ ...runtime, updatedAt: new Date().toISOString() }, null, 2),
      'utf8',
    )
    fs.renameSync(temp, RUNTIME_FILE)
  } catch (error) {
    console.error('[news] 保存浏览/评论失败', error.message)
  }
}

function applyRuntime(item) {
  if (!item || !item.id) return item
  if (Number.isFinite(Number(runtime.views[item.id]))) item.views = Number(runtime.views[item.id])
  if (Array.isArray(runtime.comments[item.id])) item.comments = clone(runtime.comments[item.id])
  else item.comments = Array.isArray(item.comments) ? item.comments : []
  return item
}

function loadData() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8')
    const data = JSON.parse(raw)
    return {
      categories: Array.isArray(data.categories) ? data.categories : [],
      items: Array.isArray(data.items) ? data.items.map(applyRuntime) : [],
    }
  } catch (error) {
    console.error('[news] 读取数据失败', error.message)
    return { categories: [], items: [] }
  }
}

const initial = loadData()
const categories = clone(initial.categories)
const items = clone(initial.items)

function reloadNewsData() {
  const next = loadData()
  categories.splice(0, categories.length, ...clone(next.categories))
  items.splice(0, items.length, ...clone(next.items))
  return { categories: categories.length, items: items.length }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    ...(res._cors || {}),
  })
  res.end(body)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体太大'), { status: 413 }))
        req.destroy()
        return
      }
      body += chunk
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'))
      } catch {
        reject(Object.assign(new Error('请求不是 JSON'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

function collectCategoryIds(nodes, targetId, out = new Set()) {
  for (const node of nodes || []) {
    if (node.id === targetId) {
      const walk = (current) => {
        out.add(current.id)
        for (const child of current.children || []) walk(child)
      }
      walk(node)
    } else {
      collectCategoryIds(node.children || [], targetId, out)
    }
  }
  return out
}

function findCategory(nodes, id) {
  for (const node of nodes || []) {
    if (node.id === id) return node
    const found = findCategory(node.children || [], id)
    if (found) return found
  }
  return undefined
}

const NEWS_TOPIC_IDS = new Set(['school', 'asean', 'guangxi', 'geely'])
const ASEAN_RE = /东盟|中国—东盟|中国-东盟|中泰|泰国|马来西亚|越南|印尼|柬埔寨|老挝|缅甸|菲律宾|新加坡|宝腾/
const GEELY_RE = /吉利|极氪|领克|沃尔沃|星睿/

function matchesNewsTopic(item, topic) {
  if (!NEWS_TOPIC_IDS.has(topic)) return true
  if (topic === 'school') {
    return item.categoryId === 'campus-news' || item.categoryId === 'campus-notice'
  }
  const text = [item.title, item.summary, item.content, item.author, ...(item.tags || [])].join(' ')
  const headline = [item.title, ...(item.tags || [])].join(' ')
  if (topic === 'asean') {
    return String(item.categoryId).startsWith('asean') || ASEAN_RE.test(headline)
  }
  if (topic === 'guangxi') return text.includes('广西')
  if (topic === 'geely') {
    return String(item.categoryId).startsWith('geely') || GEELY_RE.test(headline)
  }
  return true
}

function filterItems(params) {
  const q = String(params.q || '')
    .trim()
    .toLowerCase()
  const ids = params.categoryId ? collectCategoryIds(categories, params.categoryId) : null
  const status = params.status || 'published'
  const topic = String(params.topic || '')
  return items.filter((item) => {
    if (status !== 'all' && item.status !== status) return false
    if (topic && !matchesNewsTopic(item, topic)) return false
    if (ids && !ids.has(item.categoryId)) return false
    if (!q) return true
    const haystack =
      `${item.title} ${item.summary} ${item.content} ${(item.tags || []).join(' ')} ${item.author || ''} ${item.sourceName || ''}`.toLowerCase()
    return haystack.includes(q)
  })
}

function list(params) {
  const page = Math.max(1, Number(params.page) || 1)
  const pageSize = Math.min(1000, Math.max(1, Number(params.pageSize) || 12))
  const filtered = filterItems(params)
  filtered.sort((a, b) =>
    params.sort === 'hot'
      ? (b.views || 0) - (a.views || 0) || String(b.publishedAt).localeCompare(String(a.publishedAt))
      : String(b.publishedAt).localeCompare(String(a.publishedAt)),
  )
  return {
    items: clone(filtered.slice((page - 1) * pageSize, page * pageSize)),
    total: filtered.length,
    page,
    pageSize,
  }
}

function findItem(id) {
  return items.find((item) => item.id === id)
}

function insertComment(comments, parentId, comment) {
  for (const current of comments || []) {
    if (current.id === parentId) {
      current.replies = [...(current.replies || []), comment]
      return true
    }
    if (insertComment(current.replies || [], parentId, comment)) return true
  }
  return false
}

async function handleNews(req, res, pathname) {
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    const query = Object.fromEntries(url.searchParams.entries())

    if (pathname === '/api/news/categories') {
      if (req.method === 'GET') {
        sendJson(res, 200, clone(categories))
        return
      }
      if (req.method === 'POST') {
        const body = await readJson(req)
        const name = String(body.name || '').trim()
        if (!name) {
          sendJson(res, 400, { ok: false, error: '分类名称不能为空' })
          return
        }
        const category = {
          id: `cat-${Date.now().toString(36)}`,
          name,
          slug: name.toLowerCase().replace(/\s+/g, '-'),
        }
        if (body.parentId) {
          const parent = findCategory(categories, String(body.parentId))
          if (!parent) {
            sendJson(res, 404, { ok: false, error: '父分类不存在' })
            return
          }
          parent.children = [...(parent.children || []), category]
        } else {
          categories.push(category)
        }
        sendJson(res, 201, clone(category))
        return
      }
    }

    if (pathname === '/api/news') {
      if (req.method === 'GET') {
        sendJson(res, 200, list(query))
        return
      }
      if (req.method === 'POST') {
        const body = await readJson(req)
        if (!body.title || !body.content || !body.categoryId) {
          sendJson(res, 400, { ok: false, error: '标题、正文和分类不能为空' })
          return
        }
        const item = {
          ...body,
          id: `n-${Date.now().toString(36)}`,
          author: body.author || '学校官网',
          status: body.status === 'draft' ? 'draft' : 'published',
          views: 0,
          comments: [],
          updatedAt: today(),
        }
        items.unshift(item)
        sendJson(res, 201, clone(item))
        return
      }
    }

    if (pathname === '/api/news/reload') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      const expected = process.env.NEWS_CRAWL_TOKEN
      const supplied = req.headers['x-news-crawl-token'] || url.searchParams.get('token') || ''
      if (expected && supplied !== expected) {
        sendJson(res, 401, { ok: false, error: '爬取令牌不正确' })
        return
      }
      sendJson(res, 200, { ok: true, ...reloadNewsData() })
      return
    }

    if (pathname === '/api/news/crawl/status') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      sendJson(res, 200, getCrawlStatus())
      return
    }

    if (pathname === '/api/news/crawl') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      const expected = process.env.NEWS_CRAWL_TOKEN
      const supplied = req.headers['x-news-crawl-token'] || url.searchParams.get('token') || ''
      if (expected && supplied !== expected) {
        sendJson(res, 401, { ok: false, error: '爬取令牌不正确' })
        return
      }
      if (getCrawlStatus().running) {
        sendJson(res, 409, { ok: false, error: '已有爬取任务在运行' })
        return
      }
      const result = await crawlNews()
      reloadNewsData()
      sendJson(res, result.ok ? 200 : 502, result)
      return
    }

    const viewMatch = pathname.match(/^\/api\/news\/([^/]+)\/views$/)
    if (viewMatch) {
      const id = decodeURIComponent(viewMatch[1])
      const item = findItem(id)
      if (!item) {
        sendJson(res, 404, { ok: false, error: '新闻不存在' })
        return
      }
      if (req.method === 'GET') {
        sendJson(res, 200, { id: item.id, views: item.views || 0 })
        return
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        const body = req.method === 'PUT' ? await readJson(req) : {}
        const nextViews =
          req.method === 'PUT'
            ? Math.max(0, Number(body.views) || 0)
            : Math.max(0, Number(item.views) || 0) + 1
        item.views = nextViews
        runtime.views[item.id] = nextViews
        persistRuntime()
        sendJson(res, 200, { id: item.id, views: item.views })
        return
      }
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return
    }

    const match = pathname.match(/^\/api\/news\/([^/]+)(\/comments)?$/)
    if (match) {
      const id = decodeURIComponent(match[1])
      const item = findItem(id)
      if (!item) {
        sendJson(res, 404, { ok: false, error: '新闻不存在' })
        return
      }
      if (match[2]) {
        if (req.method === 'GET') {
          sendJson(res, 200, clone(item.comments || []))
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
          return
        }
        const body = await readJson(req)
        const content = String(body.content || '').trim()
        if (!content) {
          sendJson(res, 400, { ok: false, error: '评论内容不能为空' })
          return
        }
        const comment = {
          id: `c-${Date.now().toString(36)}`,
          author: String(body.author || '本机访客').trim() || '本机访客',
          content,
          createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
        }
        if (body.parentId) {
          if (!insertComment(item.comments, String(body.parentId), comment)) {
            sendJson(res, 404, { ok: false, error: '回复目标不存在' })
            return
          }
        } else {
          item.comments = item.comments || []
          item.comments.push(comment)
        }
        runtime.comments[item.id] = clone(item.comments || [])
        persistRuntime()
        sendJson(res, 200, clone(item))
        return
      }
      if (req.method === 'GET') {
        sendJson(res, 200, clone(item))
        return
      }
      if (req.method === 'PUT') {
        const body = await readJson(req)
        Object.assign(item, body, {
          id: item.id,
          views: item.views,
          comments: item.comments,
          updatedAt: today(),
        })
        sendJson(res, 200, clone(item))
        return
      }
      if (req.method === 'DELETE') {
        const index = items.findIndex((news) => news.id === id)
        if (index >= 0) items.splice(index, 1)
        delete runtime.views[id]
        delete runtime.comments[id]
        persistRuntime()
        sendJson(res, 200, { ok: true })
        return
      }
    }

    sendJson(res, 404, { ok: false, error: '新闻接口不存在' })
  } catch (error) {
    console.error('[news]', error && (error.message || error))
    if (!res.headersSent)
      sendJson(res, error.status || 500, { ok: false, error: error.message || '新闻服务异常' })
    else res.end()
  }
}

module.exports = { handleNews, reloadNewsData }
