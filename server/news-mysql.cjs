// server/news-mysql.cjs —— MySQL 版新闻/分类/评论/浏览量接口
// 与 server/news.cjs 保持同一套 JSON 契约，前端 src/api/news.ts 无需改动。
// 启用方式：DB_DRIVER=mysql + MYSQL_*（见 server/mysql-db.cjs）。
const crypto = require('crypto')
const db = require('./mysql-db.cjs')
const { handleNews: handleLegacyNews } = require('./news.cjs')
const { sendJson, readJson, requireUser, sameOrigin } = require('./auth-mysql.cjs')

const NEWS_TOPIC_IDS = new Set(['school', 'asean', 'guangxi', 'geely'])
const ASEAN_RE = /东盟|中国—东盟|中国-东盟|中泰|泰国|马来西亚|越南|印尼|柬埔寨|老挝|缅甸|菲律宾|新加坡|宝腾/
const GEELY_RE = /吉利|极氪|领克|沃尔沃|星睿/

function bad(res, status, message) {
  sendJson(res, status, { ok: false, error: message, message })
}

function newId(prefix) {
  return prefix + '-' + Date.now().toString(36) + '-' + crypto.randomBytes(2).toString('hex')
}

function parseTags(value) {
  if (Array.isArray(value)) return value.map((v) => String(v))
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed.map((v) => String(v)) : []
    } catch (e) {
      return []
    }
  }
  return []
}

function commentNode(row) {
  const node = {
    id: String(row.id),
    author: String(row.author || '本机访客'),
    content: String(row.content || ''),
    createdAt: db.dateTimeText(row.created_at),
  }
  node.replies = []
  return node
}

/** 批量取评论，返回 Map<newsId, 评论树> */
async function loadComments(newsIds) {
  const result = new Map()
  if (!newsIds || !newsIds.length) return result
  const placeholders = newsIds.map(() => '?').join(',')
  const rows = await db.query(
    `SELECT id, news_id, parent_id, author, content, created_at
       FROM news_comments
      WHERE news_id IN (${placeholders}) AND status = 'approved' AND deleted_at IS NULL
      ORDER BY created_at ASC, id ASC`,
    newsIds,
  )
  const byNews = new Map()
  for (const row of rows) {
    const key = String(row.news_id)
    if (!byNews.has(key)) byNews.set(key, [])
    byNews.get(key).push(row)
  }
  for (const [newsId, list] of byNews) {
    const nodes = new Map()
    const roots = []
    list.forEach((row) => nodes.set(String(row.id), commentNode(row)))
    list.forEach((row) => {
      const node = nodes.get(String(row.id))
      const parentId = row.parent_id ? String(row.parent_id) : ''
      if (parentId && nodes.has(parentId)) {
        nodes.get(parentId).replies.push(node)
      } else {
        roots.push(node)
      }
    })
    const clean = (nodesList) => {
      nodesList.forEach((node) => {
        if (node.replies.length) clean(node.replies)
        else delete node.replies
      })
      return nodesList
    }
    result.set(newsId, clean(roots))
  }
  return result
}

function toItem(row, comments) {
  const item = {
    id: String(row.id),
    title: String(row.title || ''),
    summary: String(row.summary || ''),
    content: String(row.content || ''),
    categoryId: String(row.category_id || ''),
    author: String(row.author || ''),
    tags: parseTags(row.tags),
    publishedAt: db.dateOnly(row.published_at),
    updatedAt: db.dateOnly(row.updated_at),
    status: row.status === 'draft' ? 'draft' : 'published',
    featured: Boolean(Number(row.featured)),
    views: Number(row.views) || 0,
    comments: comments || [],
  }
  if (row.source_name) item.sourceName = String(row.source_name)
  if (row.source_url) item.sourceUrl = String(row.source_url)
  if (row.cover_url) item.cover = String(row.cover_url)
  return item
}

async function fetchNewsItem(id) {
  const rows = await db.query('SELECT * FROM news WHERE id = ? LIMIT 1', [String(id)])
  if (!rows[0]) return null
  const comments = await loadComments([String(id)])
  return toItem(rows[0], comments.get(String(id)) || [])
}

async function allCategoryRows() {
  return db.query(
    'SELECT id, parent_id, name, slug, description, sort_order FROM news_categories ORDER BY sort_order ASC, created_at ASC, name ASC',
  )
}

function publicCategory(row, children) {
  const node = {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
  }
  if (row.description) node.description = String(row.description)
  if (children && children.length) node.children = children
  return node
}

function categoryTree(rows) {
  const map = new Map()
  const roots = []
  rows.forEach((row) => {
    map.set(String(row.id), { row, children: [] })
  })
  rows.forEach((row) => {
    const entry = map.get(String(row.id))
    const parentId = row.parent_id ? String(row.parent_id) : ''
    if (parentId && map.has(parentId)) map.get(parentId).children.push(entry)
    else roots.push(entry)
  })
  const build = (entries) => entries.map((entry) => publicCategory(entry.row, build(entry.children)))
  return build(roots)
}

function categorySubtreeIds(rows, targetId) {
  const id = String(targetId || '')
  const children = new Map()
  rows.forEach((row) => {
    const parent = row.parent_id ? String(row.parent_id) : ''
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(String(row.id))
  })
  const out = new Set()
  const walk = (current) => {
    if (out.has(current)) return
    out.add(current)
    ;(children.get(current) || []).forEach(walk)
  }
  walk(id)
  return out
}

function matchesNewsTopic(row, topic) {
  if (!NEWS_TOPIC_IDS.has(topic)) return true
  const categoryId = String(row.category_id || '')
  if (topic === 'school') return categoryId === 'campus-news' || categoryId === 'campus-notice'
  const tags = parseTags(row.tags)
  const text = [row.title, row.summary, row.content, row.author, row.source_name, ...tags].join(' ')
  const headline = [row.title, ...tags].join(' ')
  if (topic === 'asean') return categoryId.startsWith('asean') || ASEAN_RE.test(headline)
  if (topic === 'guangxi') return text.includes('广西')
  if (topic === 'geely') return categoryId.startsWith('geely') || GEELY_RE.test(headline)
  return true
}

async function listNews(query) {
  await db.ensureReady()
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(1000, Math.max(1, Number(query.pageSize) || 12))
  const q = String(query.q || '').trim()
  const topic = String(query.topic || '')
  const status = String(query.status || 'published')
  const categoryId = query.categoryId ? String(query.categoryId) : ''

  const rows = await allCategoryRows()
  const categories = categoryTree(rows)

  const where = []
  const params = []
  if (status !== 'all') {
    where.push('status = ?')
    params.push(status === 'draft' ? 'draft' : 'published')
  }
  if (categoryId) {
    const ids = Array.from(categorySubtreeIds(rows, categoryId))
    if (!ids.length || !rows.some((row) => String(row.id) === categoryId)) {
      return { items: [], total: 0, page, pageSize, categories }
    }
    where.push(`category_id IN (${ids.map(() => '?').join(',')})`)
    params.push(...ids)
  }
  if (q) {
    const like = '%' + q.replace(/%/g, '\\%').replace(/_/g, '\\_') + '%'
    where.push(
      "(title LIKE ? ESCAPE '\\\\' OR summary LIKE ? ESCAPE '\\\\' OR content LIKE ? ESCAPE '\\\\' OR author LIKE ? ESCAPE '\\\\' OR source_name LIKE ? ESCAPE '\\\\' OR CAST(tags AS CHAR) LIKE ? ESCAPE '\\\\')",
    )
    params.push(like, like, like, like, like, like)
  }
  const order =
    query.sort === 'hot'
      ? 'views DESC, published_at DESC, created_at DESC'
      : 'published_at DESC, created_at DESC'
  const sql = `SELECT * FROM news${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY ${order}`
  let list = await db.query(sql, params)
  if (topic && NEWS_TOPIC_IDS.has(topic)) list = list.filter((row) => matchesNewsTopic(row, topic))
  const total = list.length
  const slice = list.slice((page - 1) * pageSize, page * pageSize)
  const comments = await loadComments(slice.map((row) => String(row.id)))
  return {
    items: slice.map((row) => toItem(row, comments.get(String(row.id)) || [])),
    total,
    page,
    pageSize,
    categories,
  }
}

async function ensureCategory(id) {
  const rows = await db.query('SELECT id FROM news_categories WHERE id = ? LIMIT 1', [String(id)])
  return Boolean(rows[0])
}

function cleanText(value, max) {
  return String(value == null ? '' : value)
    .trim()
    .slice(0, max)
}

function normalizeTags(value) {
  if (Array.isArray(value)) {
    return value
      .map((v) => String(v).trim())
      .filter(Boolean)
      .slice(0, 30)
  }
  if (typeof value === 'string') {
    return value
      .split(/[,，]/)
      .map((v) => v.trim())
      .filter(Boolean)
      .slice(0, 30)
  }
  return []
}

function normalizePayload(body, existing, user) {
  const title = cleanText(body.title, 300)
  const summary = cleanText(body.summary, 1000)
  const content = String(body.content == null ? '' : body.content)
  const categoryId = cleanText(body.categoryId, 64)
  const author = cleanText(body.author || (existing && existing.author) || (user && user.name) || '学校官网', 128)
  const sourceName = cleanText(body.sourceName || '', 160)
  const sourceUrl = cleanText(body.sourceUrl || '', 1000)
  const cover = cleanText(body.cover || '', 1000)
  const tags = normalizeTags(body.tags)
  const status = body.status === 'draft' ? 'draft' : 'published'
  const featured = Boolean(body.featured)
  const publishedAt = cleanText(
    body.publishedAt || (existing && db.dateOnly(existing.published_at)) || db.today(),
    32,
  )
  return {
    title,
    summary,
    content,
    categoryId,
    author,
    sourceName,
    sourceUrl,
    cover,
    tags,
    status,
    featured,
    publishedAt,
  }
}

function validatePayload(payload) {
  if (!payload.title) return '标题不能为空'
  if (!payload.content.trim()) return '正文不能为空'
  if (!payload.categoryId) return '请选择分类'
  if (payload.title.length > 300) return '标题不能超过 300 字'
  if (payload.summary.length > 1000) return '摘要不能超过 1000 字'
  return ''
}

/** 发布成功后异步推送订阅通知；通知模块缺失或失败绝不影响新闻保存。 */
function dispatchNewsPublished(item) {
  if (!item || item.status !== 'published') return
  Promise.resolve()
    .then(() => {
      const notifications = require('./notifications.cjs')
      if (notifications && typeof notifications.notifyNewsPublished === 'function') {
        return notifications.notifyNewsPublished({
          id: item.id,
          title: item.title,
          summary: item.summary,
          status: item.status,
        })
      }
    })
    .catch(() => {})
}

async function createNews(req, res, user) {
  const body = await readJson(req)
  const payload = normalizePayload(body, null, user)
  const invalid = validatePayload(payload)
  if (invalid) return bad(res, 400, invalid)
  if (!(await ensureCategory(payload.categoryId))) return bad(res, 400, '分类不存在')
  const now = db.dbNow()
  const id = newId('n')
  await db.execute(
    `INSERT INTO news
      (id, title, summary, content, category_id, author_id, author, source_name, source_url, cover_url,
       tags, status, featured, views, published_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    [
      id,
      payload.title,
      payload.summary,
      payload.content,
      payload.categoryId,
      String(user.id),
      payload.author,
      payload.sourceName || null,
      payload.sourceUrl || null,
      payload.cover || null,
      JSON.stringify(payload.tags),
      payload.status,
      payload.featured ? 1 : 0,
      db.toDatetime(payload.publishedAt, now),
      now,
      now,
    ],
  )
  const item = await fetchNewsItem(id)
  sendJson(res, 201, item)
  dispatchNewsPublished(item)
}

async function updateNews(req, res, id, user) {
  const rows = await db.query('SELECT * FROM news WHERE id = ? LIMIT 1', [String(id)])
  const existing = rows[0]
  if (!existing) return bad(res, 404, '新闻不存在')
  const body = await readJson(req)
  const payload = normalizePayload(body, existing, user)
  const invalid = validatePayload(payload)
  if (invalid) return bad(res, 400, invalid)
  if (!(await ensureCategory(payload.categoryId))) return bad(res, 400, '分类不存在')
  const now = db.dbNow()
  await db.execute(
    `UPDATE news SET title = ?, summary = ?, content = ?, category_id = ?, author = ?, source_name = ?,
       source_url = ?, cover_url = ?, tags = ?, status = ?, featured = ?, published_at = ?, updated_at = ?
     WHERE id = ?`,
    [
      payload.title,
      payload.summary,
      payload.content,
      payload.categoryId,
      payload.author,
      payload.sourceName || null,
      payload.sourceUrl || null,
      payload.cover || null,
      JSON.stringify(payload.tags),
      payload.status,
      payload.featured ? 1 : 0,
      db.toDatetime(payload.publishedAt, db.toDatetime(existing.published_at, now)),
      now,
      String(id),
    ],
  )
  const item = await fetchNewsItem(id)
  sendJson(res, 200, item)
  dispatchNewsPublished(item)
}

async function deleteNews(req, res, id) {
  const rows = await db.query('SELECT id FROM news WHERE id = ? LIMIT 1', [String(id)])
  if (!rows[0]) return bad(res, 404, '新闻不存在')
  await db.execute('DELETE FROM news_comments WHERE news_id = ?', [String(id)])
  await db.execute('DELETE FROM news WHERE id = ?', [String(id)])
  sendJson(res, 200, { ok: true })
}

async function addCategory(req, res) {
  const body = await readJson(req)
  const name = cleanText(body.name, 128)
  if (!name) return bad(res, 400, '分类名称不能为空')
  const parentId = body.parentId ? cleanText(body.parentId, 64) : null
  if (parentId && !(await ensureCategory(parentId))) return bad(res, 404, '父分类不存在')
  let slug = name.toLowerCase().replace(/\s+/g, '-').slice(0, 100) || 'category'
  const occupied = await db.query('SELECT id FROM news_categories WHERE slug = ? LIMIT 1', [slug])
  if (occupied[0]) slug = (slug + '-' + Date.now().toString(36)).slice(0, 120)
  const id = newId('cat')
  const now = db.dbNow()
  const maxRows = await db.query('SELECT COALESCE(MAX(sort_order), -1) AS m FROM news_categories')
  const sortOrder = Number(maxRows[0] && maxRows[0].m) + 1
  await db.execute(
    `INSERT INTO news_categories (id, parent_id, name, slug, description, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, parentId, name, slug, null, sortOrder, now, now],
  )
  sendJson(res, 201, { id, name, slug })
}

/**
 * 公开评论发布时尽量记录当前登录用户：仅用于写入 news_comments.user_id（后续审核通知）。
 * 匿名访问、会话失效或认证模块异常一律按匿名（NULL）处理，绝不影响评论发布。
 */
async function resolveCommentUserId(req) {
  try {
    const auth = require('./auth-mysql.cjs')
    if (!auth || typeof auth.currentSession !== 'function') return null
    const session = await auth.currentSession(req)
    const userId = session && session.user && session.user.id != null ? String(session.user.id).trim() : ''
    return userId ? userId.slice(0, 64) : null
  } catch (error) {
    return null
  }
}

/**
 * 评论回复通知（可选旁路）：被回复的父评论属于某个登录用户，且回复者不是父评论作者时，
 * 发布成功后异步触发。server/notifications.cjs 由并行任务提供 notifyCommentReply：
 * lazy require；模块缺失、同步抛错或异步拒绝全部被吞掉，绝不阻塞/回滚评论发布；
 * 不打印评论正文，也不向公开接口暴露 user_id。匿名回复者同样可以通知被回复的登录用户。
 */
function dispatchReplyNotification({ parent, userId, commentId, newsId, newsTitle, replyContent, replierName }) {
  try {
    if (!parent || parent.user_id == null) return
    const toUserId = String(parent.user_id).trim()
    if (!toUserId) return
    // 自回复不通知；userId 为 NULL（匿名回复者）时比较结果必不相等，照常通知对方。
    if (toUserId === String(userId || '')) return
    Promise.resolve()
      .then(async () => {
        const notifications = require('./notifications.cjs')
        if (!notifications || typeof notifications.notifyCommentReply !== 'function') return
        await notifications.notifyCommentReply({
          toUserId,
          commentId,
          newsId: String(newsId),
          newsTitle: String(newsTitle || ''),
          replyContent,
          replierName,
          parentAuthor: parent.author || '',
        })
      })
      .catch(() => {})
  } catch (error) {
    /* 通知是尽力而为的旁路：失败忽略，不影响评论发布 */
  }
}

async function addComment(req, res, newsId, body) {
  const rows = await db.query('SELECT id, title FROM news WHERE id = ? LIMIT 1', [String(newsId)])
  if (!rows[0]) return bad(res, 404, '新闻不存在')
  const newsRow = rows[0]
  const content = cleanText(body.content, 1000)
  if (!content) return bad(res, 400, '评论内容不能为空')
  const author = cleanText(body.author, 64) || '本机访客'
  const parentId = body.parentId ? cleanText(body.parentId, 64) : null
  let parent = null
  if (parentId) {
    const parentRows = await db.query(
      "SELECT id, user_id, author FROM news_comments WHERE id = ? AND news_id = ? AND status = 'approved' AND deleted_at IS NULL LIMIT 1",
      [parentId, String(newsId)],
    )
    parent = parentRows[0] || null
    if (!parent) return bad(res, 404, '回复目标不存在')
  }
  // 登录用户记录 user_id；匿名/会话异常时存 NULL。公开列表不读取该列，避免泄露。
  const userId = await resolveCommentUserId(req)
  const commentId = newId('c')
  await db.execute(
    `INSERT INTO news_comments (id, news_id, parent_id, user_id, author, content, status, created_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, NULL)`,
    [commentId, String(newsId), parentId, userId, author, content, db.dbNow()],
  )
  const item = await fetchNewsItem(newsId)
  sendJson(res, 200, item)
  // 响应已写出，不等待通知；成功 INSERT 后仅在满足条件时异步通知被回复的登录用户。
  dispatchReplyNotification({
    parent,
    userId,
    commentId,
    newsId,
    newsTitle: newsRow.title,
    replyContent: content,
    replierName: author,
  })
}

async function recordView(req, res, newsId, body) {
  const rows = await db.query('SELECT id, views FROM news WHERE id = ? LIMIT 1', [String(newsId)])
  if (!rows[0]) return bad(res, 404, '新闻不存在')
  if (req.method === 'PUT') {
    const user = await requireUser(req, res, ['admin', 'editor'])
    if (!user) return
    const views = Math.max(0, Math.floor(Number(body.views) || 0))
    await db.execute('UPDATE news SET views = ? WHERE id = ?', [views, String(newsId)])
    sendJson(res, 200, { id: String(newsId), views })
    return
  }
  await db.execute('UPDATE news SET views = views + 1 WHERE id = ?', [String(newsId)])
  const next = await db.query('SELECT views FROM news WHERE id = ? LIMIT 1', [String(newsId)])
  sendJson(res, 200, { id: String(newsId), views: Number(next[0] && next[0].views) || 0 })
}

// ---- 评论审核（后台评论管理，仅 admin） ----
// 说明：
// - 后台列表只展示未软删除的评论（deleted_at IS NULL），deletedAt 字段始终保留在响应里（当前恒为 null）。
//   软删除后的评论会同时从后台列表和所有公开接口消失，但数据库里仍保留记录，便于人工恢复/追溯。
// - 公开接口（GET /api/news、GET /api/news/:id、GET /api/news/:id/comments）统一走 loadComments()，
//   只返回 status='approved' 且 deleted_at IS NULL 的评论；被隐藏的父评论不会带出未通过的子回复，
//   已通过的回复在父评论不可见时会按顶层评论展示（沿用原有建树逻辑）。

const COMMENT_STATUSES = ['pending', 'approved', 'rejected']
const ADMIN_COMMENT_LIMIT_DEFAULT = 30
const ADMIN_COMMENT_LIMIT_MAX = 100

/** 取路径段的安全解码：handleApi 已解码过一次，这里仅兼容直接调用 handleNewsMysql 的场景。 */
function safeDecodeSegment(value) {
  try {
    return decodeURIComponent(value)
  } catch (e) {
    return String(value == null ? '' : value)
  }
}

/** 解析整数查询参数：缺省/非法回落到 fallback，超界则收敛到 [min, max]。 */
function queryInt(value, fallback, min, max) {
  if (value == null || value === '') return fallback
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function adminCommentItem(row) {
  const status = COMMENT_STATUSES.indexOf(String(row.status)) >= 0 ? String(row.status) : 'approved'
  return {
    id: String(row.id),
    newsId: String(row.news_id == null ? '' : row.news_id),
    newsTitle: String(row.news_title == null ? '' : row.news_title),
    parentId: row.parent_id ? String(row.parent_id) : null,
    // 仅后台列表暴露“是否来自登录用户”的标识，不对外公开；值本身不回显在 UI 中。
    userId: row.user_id ? String(row.user_id) : null,
    author: String(row.author || '本机访客'),
    content: String(row.content || ''),
    status,
    createdAt: db.dateTimeText(row.created_at),
    deletedAt: row.deleted_at ? db.dateTimeText(row.deleted_at) : null,
  }
}

/**
 * 审核动作写审计日志（可选能力）：server/audit-log.cjs 由并行任务提供，
 * 未就绪、导出缺失或写入失败都只忽略，绝不影响评论审核主流程。
 */
async function recordCommentAudit(req, admin, action, commentId, detail) {
  try {
    const audit = require('./audit-log.cjs')
    if (!audit || typeof audit.recordAudit !== 'function') return
    await audit.recordAudit(req, {
      actorUserId: admin && admin.id ? String(admin.id) : null,
      actorUsername: admin && admin.username ? String(admin.username) : null,
      action,
      targetType: 'comment',
      targetId: String(commentId),
      detail: detail ? String(detail).slice(0, 500) : '',
    })
  } catch (error) {
    /* 审计是可选旁路：失败忽略 */
  }
}

function commentExcerpt(row) {
  return String((row && row.content) || '')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
}

/**
 * 评论审核结果通知（可选旁路，只有管理员改状态且状态实际变化时才调用）。
 * server/notifications.cjs 由并行任务提供：lazy require；模块缺失、同步抛错或异步拒绝
 * 都被吞掉，绝不阻塞/回滚审核，也不影响已经写出的响应。
 */
function dispatchModerationNotification(comment, status) {
  try {
    const userId = comment && comment.user_id != null ? String(comment.user_id).trim() : ''
    if (!userId) return
    Promise.resolve()
      .then(async () => {
        const notifications = require('./notifications.cjs')
        if (!notifications || typeof notifications.notifyCommentModeration !== 'function') return
        const newsId = String(comment.news_id == null ? '' : comment.news_id)
        let newsTitle = comment.news_title == null ? '' : String(comment.news_title)
        if (!newsTitle && newsId) {
          // 新闻可能已删除：查询失败或缺失时用空串，不影响通知本身。
          try {
            const titleRows = await db.query('SELECT title FROM news WHERE id = ? LIMIT 1', [newsId])
            newsTitle = titleRows[0] && titleRows[0].title ? String(titleRows[0].title) : ''
          } catch (error) {
            newsTitle = ''
          }
        }
        await notifications.notifyCommentModeration({
          userId,
          commentId: String(comment.id),
          newsId,
          newsTitle,
          status,
          content: String(comment.content == null ? '' : comment.content),
        })
      })
      .catch(() => {})
  } catch (error) {
    /* 通知是尽力而为的旁路：失败忽略，不影响审核结果 */
  }
}

/** GET /api/news/admin/comments?status=all|pending|approved|rejected&newsId=&limit=30&offset=0 */
async function listAdminComments(req, res, query) {
  const status = String(query.status == null ? '' : query.status)
    .trim()
    .toLowerCase() || 'all'
  if (status !== 'all' && COMMENT_STATUSES.indexOf(status) < 0) {
    return bad(res, 400, 'status 只能是 all、pending、approved 或 rejected')
  }
  const newsId = String(query.newsId == null ? '' : query.newsId).trim()
  const limit = queryInt(query.limit, ADMIN_COMMENT_LIMIT_DEFAULT, 1, ADMIN_COMMENT_LIMIT_MAX)
  const offset = queryInt(query.offset, 0, 0, Number.MAX_SAFE_INTEGER)

  // 后台列表不包含已软删除的评论（deletedAt 恒为 null，保留字段以稳定契约）。
  const where = ['c.deleted_at IS NULL']
  const params = []
  if (status !== 'all') {
    where.push('c.status = ?')
    params.push(status)
  }
  if (newsId) {
    where.push('c.news_id = ?')
    params.push(newsId)
  }
  const whereSql = where.join(' AND ')

  const countRows = await db.query(
    `SELECT COUNT(*) AS total FROM news_comments c WHERE ${whereSql}`,
    params,
  )
  const total = Number(countRows[0] && countRows[0].total) || 0

  // limit / offset 已收敛为安全整数，直接内联进 LIMIT 子句，避免字符串占位符带来的引号问题。
  const rows = await db.query(
    `SELECT c.id, c.news_id, c.parent_id, c.user_id, c.author, c.content, c.status, c.created_at, c.deleted_at,
            n.title AS news_title
       FROM news_comments c
       LEFT JOIN news n ON n.id = c.news_id
      WHERE ${whereSql}
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params,
  )
  sendJson(res, 200, {
    ok: true,
    items: rows.map(adminCommentItem),
    total,
    limit,
    offset,
  })
}

/** PATCH /api/news/admin/comments/:id —— body 仅识别 { status }，不触碰其它字段。 */
async function updateAdminComment(req, res, admin, id) {
  const body = await readJson(req)
  const rawStatus = body && typeof body === 'object' ? body.status : ''
  const status = String(rawStatus == null ? '' : rawStatus)
    .trim()
    .toLowerCase()
  if (COMMENT_STATUSES.indexOf(status) < 0) {
    return bad(res, 400, 'status 只能是 approved、rejected 或 pending')
  }
  const rows = await db.query(
    `SELECT c.id, c.news_id, c.user_id, c.author, c.content, c.status, n.title AS news_title
       FROM news_comments c
       LEFT JOIN news n ON n.id = c.news_id
      WHERE c.id = ? AND c.deleted_at IS NULL LIMIT 1`,
    [String(id)],
  )
  if (!rows[0]) return bad(res, 404, '评论不存在或已删除')
  const statusChanged = String(rows[0].status) !== status
  await db.execute('UPDATE news_comments SET status = ? WHERE id = ? AND deleted_at IS NULL', [
    status,
    String(id),
  ])
  const action =
    status === 'approved'
      ? 'admin.comment.approve'
      : status === 'rejected'
        ? 'admin.comment.reject'
        : 'admin.comment.pending'
  await recordCommentAudit(
    req,
    admin,
    action,
    id,
    `newsId=${rows[0].news_id} author=${rows[0].author || ''} status=${rows[0].status}->${status} content=${commentExcerpt(rows[0])}`,
  )
  sendJson(res, 200, { ok: true, item: { id: String(rows[0].id), status } })
  // 审核结果已写出：仅在状态实际变化且评论记录了登录用户时，异步尽力通知（同一状态重复点击不通知）。
  if (statusChanged) dispatchModerationNotification(rows[0], status)
}

/** DELETE /api/news/admin/comments/:id —— 软删除（写 deleted_at），不物理删除评论行。 */
async function deleteAdminComment(req, res, admin, id) {
  const rows = await db.query(
    'SELECT id, news_id, author, content, status FROM news_comments WHERE id = ? AND deleted_at IS NULL LIMIT 1',
    [String(id)],
  )
  if (!rows[0]) return bad(res, 404, '评论不存在或已删除')
  const result = await db.execute(
    'UPDATE news_comments SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL',
    [db.dbNow(), String(id)],
  )
  if (result && typeof result.affectedRows === 'number' && result.affectedRows === 0) {
    return bad(res, 404, '评论不存在或已删除')
  }
  await recordCommentAudit(
    req,
    admin,
    'admin.comment.delete',
    id,
    `newsId=${rows[0].news_id} author=${rows[0].author || ''} status=${rows[0].status} content=${commentExcerpt(rows[0])}`,
  )
  sendJson(res, 200, { ok: true })
}

const BULK_COMMENT_ACTIONS = ['approved', 'rejected', 'pending', 'delete']
const BULK_COMMENT_MAX_IDS = 100

/**
 * POST /api/news/admin/comments/bulk —— body { ids: string[], action }
 * - ids：1..100 个非空字符串，去重后处理；不存在或已软删的评论忽略、不计入统计。
 * - action：approved | rejected | pending 批量改状态（只写确实变化的行，updated 为实际变更条数；
 *   其中记录了 user_id 的评论异步尽力发送审核通知）；delete 批量软删（deleted 为实际软删条数，不通知）。
 * - 审计只写一条批量记录（动作、请求数、结果数与 ID 列表），不写评论正文。
 */
async function bulkAdminComments(req, res, admin) {
  const body = await readJson(req)
  const rawIds = body && typeof body === 'object' ? body.ids : undefined
  if (!Array.isArray(rawIds)) return bad(res, 400, 'ids 必须是评论 ID 数组')
  if (rawIds.length < 1) return bad(res, 400, '请至少选择一条评论')
  if (rawIds.length > BULK_COMMENT_MAX_IDS) {
    return bad(res, 400, `一次最多处理 ${BULK_COMMENT_MAX_IDS} 条评论`)
  }
  const uniqueIds = []
  const seen = new Set()
  for (const raw of rawIds) {
    if (typeof raw !== 'string' || !raw.trim()) return bad(res, 400, 'ids 只能包含非空字符串')
    const commentId = raw.trim()
    if (seen.has(commentId)) continue
    seen.add(commentId)
    uniqueIds.push(commentId)
  }
  const action = String(body.action == null ? '' : body.action).trim().toLowerCase()
  if (BULK_COMMENT_ACTIONS.indexOf(action) < 0) {
    return bad(res, 400, 'action 只能是 approved、rejected、pending 或 delete')
  }

  const placeholders = uniqueIds.map(() => '?').join(',')
  if (action === 'delete') {
    // 软删除：只处理仍存在且未软删的评论；公开接口与后台列表都会因 deleted_at 而不再返回。
    const existing = await db.query(
      `SELECT id FROM news_comments WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
      uniqueIds,
    )
    let deleted = 0
    if (existing.length) {
      const existingIds = existing.map((row) => String(row.id))
      const existingPlaceholders = existingIds.map(() => '?').join(',')
      await db.execute(
        `UPDATE news_comments SET deleted_at = ? WHERE id IN (${existingPlaceholders}) AND deleted_at IS NULL`,
        [db.dbNow(), ...existingIds],
      )
      deleted = existingIds.length
    }
    await recordCommentAudit(
      req,
      admin,
      'admin.comment.bulk_delete',
      'bulk',
      `action=delete requested=${uniqueIds.length} deleted=${deleted} ids=${uniqueIds.join(',')}`,
    )
    sendJson(res, 200, { ok: true, action: 'delete', deleted })
    return
  }

  // 状态动作：取出仍然存在且未软删的目标行（含评论所属用户与新闻标题，供状态比较与通知使用）。
  // news_comments 没有 updated_at 列，与单条 PATCH 一致只更新 status。
  const rows = await db.query(
    `SELECT c.id, c.news_id, c.user_id, c.content, c.status, n.title AS news_title
       FROM news_comments c
       LEFT JOIN news n ON n.id = c.news_id
      WHERE c.id IN (${placeholders}) AND c.deleted_at IS NULL`,
    uniqueIds,
  )
  const changedRows = rows.filter((row) => String(row.status) !== action)
  if (changedRows.length) {
    const changedPlaceholders = changedRows.map(() => '?').join(',')
    await db.execute(
      `UPDATE news_comments SET status = ? WHERE id IN (${changedPlaceholders}) AND deleted_at IS NULL`,
      [action, ...changedRows.map((row) => String(row.id))],
    )
  }
  const auditAction =
    action === 'approved'
      ? 'admin.comment.bulk_approve'
      : action === 'rejected'
        ? 'admin.comment.bulk_reject'
        : 'admin.comment.bulk_pending'
  await recordCommentAudit(
    req,
    admin,
    auditAction,
    'bulk',
    `action=${action} requested=${uniqueIds.length} updated=${changedRows.length} ids=${uniqueIds.join(',')}`,
  )
  sendJson(res, 200, { ok: true, action, updated: changedRows.length })
  // 响应已写出：仅对状态实际变化且记录了 user_id 的评论异步尽力发送审核通知。
  changedRows.forEach((row) => dispatchModerationNotification(row, action))
}

/** 把 news.json 快照同步进 MySQL：新增新闻/分类，更新快照字段，不动本站浏览量和评论。 */
async function syncSnapshotToMysql() {
  await db.ensureReady()
  const snapshot = db.readSnapshot()
  const flatCategories = db.flattenCategories(snapshot.categories, null, [])
  const now = db.dbNow()
  for (const c of flatCategories) {
    try {
      await db.execute(
        `INSERT INTO news_categories (id, parent_id, name, slug, description, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE parent_id = VALUES(parent_id), name = VALUES(name), description = VALUES(description),
           sort_order = VALUES(sort_order), updated_at = VALUES(updated_at)`,
        [c.id, c.parentId, c.name, c.slug, c.description, c.sortOrder, now, now],
      )
    } catch (error) {
      console.warn('[news-mysql] 同步分类失败 ' + c.id + '：' + (error && error.message))
    }
  }
  for (const item of snapshot.items) {
    if (!item || !item.id || !item.title || !item.content || !item.categoryId) continue
    const published = db.toDatetime(item.publishedAt, now)
    try {
      await db.execute(
        `INSERT INTO news
          (id, title, summary, content, category_id, author_id, author, source_name, source_url, cover_url,
           tags, status, featured, views, published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE title = VALUES(title), summary = VALUES(summary), content = VALUES(content),
           category_id = VALUES(category_id), author = VALUES(author), source_name = VALUES(source_name),
           source_url = VALUES(source_url), cover_url = VALUES(cover_url), tags = VALUES(tags),
           status = VALUES(status), featured = VALUES(featured), published_at = VALUES(published_at),
           updated_at = VALUES(updated_at)`,
        [
          String(item.id),
          cleanText(item.title, 300),
          cleanText(item.summary, 1000),
          String(item.content),
          String(item.categoryId),
          cleanText(item.author || '学校官网', 128),
          item.sourceName ? cleanText(item.sourceName, 160) : null,
          item.sourceUrl ? cleanText(item.sourceUrl, 1000) : null,
          item.cover ? cleanText(item.cover, 1000) : null,
          JSON.stringify(normalizeTags(item.tags)),
          item.status === 'draft' ? 'draft' : 'published',
          item.featured ? 1 : 0,
          Math.max(0, Number(item.views) || 0),
          published,
          published,
          db.toDatetime(item.updatedAt, published),
        ],
      )
    } catch (error) {
      console.warn('[news-mysql] 同步新闻失败 ' + item.id + '：' + (error && error.message))
    }
  }
}

async function handleNewsMysql(req, res, pathname) {
  try {
    if (!db.enabled()) {
      // 未启用 MySQL 时回落到原来的 JSON 存储实现
      return handleLegacyNews(req, res, pathname)
    }
    const url = new URL(req.url || '/', 'http://localhost')
    const query = Object.fromEntries(url.searchParams.entries())
    // 抓取/热重载/状态沿用现有文件抓取器，抓完把快照同步进 MySQL
    if (
      pathname === '/api/news/crawl/status' ||
      pathname === '/api/news/crawl' ||
      pathname === '/api/news/reload'
    ) {
      // 抓取/重载的写操作沿用 NEWS_CRAWL_TOKEN；先做同源与令牌检查，避免未授权请求触发快照同步
      if (req.method === 'POST' && !sameOrigin(req)) {
        bad(res, 403, '请求来源不被允许')
        return
      }
      if (
        req.method === 'POST' &&
        (pathname === '/api/news/crawl' || pathname === '/api/news/reload')
      ) {
        const expected = process.env.NEWS_CRAWL_TOKEN
        const supplied = req.headers['x-news-crawl-token'] || url.searchParams.get('token') || ''
        if (expected && supplied !== expected) {
          bad(res, 401, '爬取令牌不正确')
          return
        }
      }
      await handleLegacyNews(req, res, pathname)
      if (req.method === 'POST' && (pathname === '/api/news/crawl' || pathname === '/api/news/reload')) {
        syncSnapshotToMysql().catch((error) =>
          console.error('[news-mysql] 同步快照失败：' + (error && error.message)),
        )
      }
      return
    }

    await db.ensureReady()

    // 评论审核（仅 admin）。必须排在 /api/news/:id 与 /api/news/:id/comments 之前，
    // 否则 /api/news/admin/comments 会被当成 newsId='admin' 的评论列表请求而误捕获。
    // 约定：news id 'admin' 为保留路径，公开评论接口不再支持 id 为 'admin' 的新闻。
    const adminCommentMatch = pathname.match(/^\/api\/news\/admin\/comments(?:\/([^/]+))?$/)
    if (adminCommentMatch) {
      const admin = await requireUser(req, res, ['admin'])
      if (!admin) return
      const commentId = adminCommentMatch[1] ? safeDecodeSegment(adminCommentMatch[1]) : ''
      // 批量接口必须先于单条 :id 处理；'bulk' 是保留路径段（评论 id 由服务端生成，不会与之冲突）。
      if (commentId === 'bulk') {
        if (req.method !== 'POST') return bad(res, 405, 'Method Not Allowed')
        await bulkAdminComments(req, res, admin)
        return
      }
      if (!commentId) {
        if (req.method !== 'GET') return bad(res, 405, 'Method Not Allowed')
        await listAdminComments(req, res, query)
        return
      }
      if (req.method === 'PATCH') {
        await updateAdminComment(req, res, admin, commentId)
        return
      }
      if (req.method === 'DELETE') {
        await deleteAdminComment(req, res, admin, commentId)
        return
      }
      return bad(res, 405, 'Method Not Allowed')
    }

    if (pathname === '/api/news/categories') {
      if (req.method === 'GET') {
        const rows = await allCategoryRows()
        sendJson(res, 200, categoryTree(rows))
        return
      }
      if (req.method === 'POST') {
        const user = await requireUser(req, res, ['admin', 'editor'])
        if (!user) return
        await addCategory(req, res)
        return
      }
      return bad(res, 405, 'Method Not Allowed')
    }

    if (pathname === '/api/news') {
      if (req.method === 'GET') {
        const result = await listNews(query)
        const { categories, ...payload } = result
        sendJson(res, 200, payload)
        return
      }
      if (req.method === 'POST') {
        const user = await requireUser(req, res, ['admin', 'editor'])
        if (!user) return
        await createNews(req, res, user)
        return
      }
      return bad(res, 405, 'Method Not Allowed')
    }

    const viewMatch = pathname.match(/^\/api\/news\/([^/]+)\/views$/)
    if (viewMatch) {
      const id = decodeURIComponent(viewMatch[1])
      if (req.method === 'GET') {
        const rows = await db.query('SELECT id, views FROM news WHERE id = ? LIMIT 1', [id])
        if (!rows[0]) return bad(res, 404, '新闻不存在')
        sendJson(res, 200, { id, views: Number(rows[0].views) || 0 })
        return
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        const body = req.method === 'PUT' ? await readJson(req) : {}
        await recordView(req, res, id, body)
        return
      }
      return bad(res, 405, 'Method Not Allowed')
    }

    const match = pathname.match(/^\/api\/news\/([^/]+)(\/comments)?$/)
    if (match) {
      const id = decodeURIComponent(match[1])
      if (match[2]) {
        if (req.method === 'GET') {
          const rows = await db.query('SELECT id FROM news WHERE id = ? LIMIT 1', [id])
          if (!rows[0]) return bad(res, 404, '新闻不存在')
          const comments = await loadComments([id])
          sendJson(res, 200, comments.get(id) || [])
          return
        }
        if (req.method === 'POST') {
          if (!sameOrigin(req)) {
            bad(res, 403, '请求来源不被允许')
            return
          }
          const body = await readJson(req)
          await addComment(req, res, id, body)
          return
        }
        return bad(res, 405, 'Method Not Allowed')
      }
      if (req.method === 'GET') {
        const item = await fetchNewsItem(id)
        if (!item) return bad(res, 404, '新闻不存在')
        sendJson(res, 200, item)
        return
      }
      if (req.method === 'PUT') {
        const user = await requireUser(req, res, ['admin', 'editor'])
        if (!user) return
        await updateNews(req, res, id, user)
        return
      }
      if (req.method === 'DELETE') {
        const user = await requireUser(req, res, ['admin'])
        if (!user) return
        await deleteNews(req, res, id)
        return
      }
      return bad(res, 405, 'Method Not Allowed')
    }

    return bad(res, 404, '新闻接口不存在')
  } catch (error) {
    console.error('[news-mysql]', error && (error.message || error))
    if (!res.headersSent) {
      const status = error && error.status ? error.status : 500
      bad(res, status, error && error.message ? error.message : '新闻服务异常')
    } else {
      res.end()
    }
  }
}

module.exports = { handleNewsMysql, syncSnapshotToMysql, listNews }
