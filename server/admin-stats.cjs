// server/admin-stats.cjs —— 管理统计看板（只读）
// GET /api/admin/stats?range=7|14|30（仅 admin）
// 数据全部来自 MySQL：按 UTC 自然日统计；不返回反馈正文、联系方式或评论正文。
const db = require('./mysql-db.cjs')
const { sendJson, requireUser } = require('./auth-mysql.cjs')

const ALLOWED_RANGES = [7, 14, 30]
const DEFAULT_RANGE = 7
const RECENT_LIMIT = 5
const DAY_MS = 24 * 60 * 60 * 1000
const FAIL_MESSAGE = '统计服务暂时不可用，请稍后再试'
// 可选新表/新列尚未迁移时降级为 0；其它数据库错误照常返回 503。
const OPTIONAL_SCHEMA_ERRORS = new Set(['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'])

function fail(res, status, message, extra) {
  sendJson(res, status, { ok: false, error: message, message }, extra)
}

function toCount(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0
}

function column(rows, key) {
  return toCount(rows && rows[0] ? rows[0][key] : 0)
}

/** range 仅接受 7 / 14 / 30；缺省或非法值一律回落到 7。 */
function normalizeRangeDays(value) {
  if (value === null || value === undefined || value === '') return DEFAULT_RANGE
  const number = Number(value)
  return ALLOWED_RANGES.includes(number) ? number : DEFAULT_RANGE
}

/** 以 UTC 今天为最后一天，生成连续 count 个自然日（YYYY-MM-DD 与 MM-DD）。 */
function buildDays(now, count) {
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const days = []
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = new Date(todayMs - offset * DAY_MS).toISOString().slice(0, 10)
    days.push({ date, label: date.slice(5) })
  }
  return days
}

/** 返回 [最早一天 00:00:00, 明天 00:00:00) 的 UTC DATETIME 字符串（与库里 UTC DATETIME 直接比较）。 */
function boundsOf(days) {
  const start = days[0].date + ' 00:00:00'
  const lastMs = Date.parse(days[days.length - 1].date + 'T00:00:00Z')
  const end = new Date(lastMs + DAY_MS).toISOString().slice(0, 10) + ' 00:00:00'
  return { start, end }
}

/** 把分组查询结果按日期填入连续数组，缺失日期补 0。 */
function trendSeries(rows, days) {
  const counts = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row) continue
    const key = String(row.day || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue
    counts.set(key, (counts.get(key) || 0) + toCount(row.n))
  }
  return days.map((day) => counts.get(day.date) || 0)
}

/** 订阅/通知属于本轮新增表：表或列尚未创建时返回空结果（统计为 0），其它错误继续抛出。 */
async function optionalQuery(sql, params) {
  try {
    return await db.query(sql, params || [])
  } catch (error) {
    if (error && OPTIONAL_SCHEMA_ERRORS.has(error.code)) {
      console.warn('[admin-stats] optional metric unavailable:', error.code)
      return []
    }
    throw error
  }
}

async function buildStats(rangeDays, now) {
  const rangeList = buildDays(now, rangeDays)
  const weekList = buildDays(now, 7)
  const range = boundsOf(rangeList)
  const week = boundsOf(weekList)

  const [
    userRows,
    newsRows,
    commentRows,
    feedbackRows,
    notificationRows,
    auditLogRows,
    loginFailureRows,
    userTrendRows,
    feedbackTrendRows,
    commentTrendRows,
    newsTrendRows,
    recentFeedbackRows,
    recentCommentRows,
    subscriptionRows,
    newsInAppRows,
    newsEmailRows,
    feedbackEmailRows,
  ] = await Promise.all([
    // users7d 固定按近 7 个 UTC 自然日（含今天）统计，不随 range 放大。
    db.query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN created_at >= ? AND created_at < ? THEN 1 ELSE 0 END), 0) AS recent
         FROM users`,
      [week.start, week.end],
    ),
    db.query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END), 0) AS published,
              COALESCE(SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END), 0) AS draft
         FROM news`,
    ),
    // 评论统计一律排除软删除（deleted_at IS NOT NULL）的记录。
    db.query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
              COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
              COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected
         FROM news_comments
        WHERE deleted_at IS NULL`,
    ),
    db.query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) AS open,
              COALESCE(SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END), 0) AS resolved,
              COALESCE(SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END), 0) AS closed
         FROM feedback`,
    ),
    optionalQuery(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END), 0) AS unread
         FROM notifications`,
    ),
    db.query('SELECT COUNT(*) AS n FROM audit_logs WHERE created_at >= ? AND created_at < ?', [
      week.start,
      week.end,
    ]),
    // 登录失败的真实 action：auth-mysql.cjs 统一写入 auth.login.failed（含限流拦截）。
    db.query(
      "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'auth.login.failed' AND created_at >= ? AND created_at < ?",
      [week.start, week.end],
    ),
    db.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS n
         FROM users
        WHERE created_at >= ? AND created_at < ?
        GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')`,
      [range.start, range.end],
    ),
    db.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS n
         FROM feedback
        WHERE created_at >= ? AND created_at < ?
        GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')`,
      [range.start, range.end],
    ),
    db.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS n
         FROM news_comments
        WHERE deleted_at IS NULL AND created_at >= ? AND created_at < ?
        GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')`,
      [range.start, range.end],
    ),
    // 发布趋势：仅已发布新闻，按 published_at（为空回退 created_at）归入 UTC 日期。
    db.query(
      `SELECT DATE_FORMAT(COALESCE(published_at, created_at), '%Y-%m-%d') AS day, COUNT(*) AS n
         FROM news
        WHERE status = 'published'
          AND COALESCE(published_at, created_at) >= ?
          AND COALESCE(published_at, created_at) < ?
        GROUP BY DATE_FORMAT(COALESCE(published_at, created_at), '%Y-%m-%d')`,
      [range.start, range.end],
    ),
    // 最近反馈：只返回类型/状态/时间/是否已回复，不选择 content、contact、page_url、admin_note、reply。
    db.query(
      `SELECT id, kind, status, created_at,
              CASE WHEN (reply IS NOT NULL AND TRIM(reply) <> '') OR replied_at IS NOT NULL THEN 1 ELSE 0 END AS has_reply
         FROM feedback
        ORDER BY created_at DESC, id DESC
        LIMIT ?`,
      [RECENT_LIMIT],
    ),
    // 最近评论：排除软删除，不返回评论正文。
    db.query(
      `SELECT id, news_id, author, status, created_at
         FROM news_comments
        WHERE deleted_at IS NULL
        ORDER BY created_at DESC, id DESC
        LIMIT ?`,
      [RECENT_LIMIT],
    ),
    // 订阅与通知是第五轮新表；迁移尚未执行时下面几项降级为 0。
    optionalQuery('SELECT COUNT(*) AS n FROM subscriptions'),
    optionalQuery('SELECT COUNT(*) AS n FROM subscriptions WHERE news_in_app = 1'),
    optionalQuery(
      `SELECT COUNT(*) AS n
         FROM subscriptions s
         JOIN user_contacts c ON c.user_id = s.user_id
        WHERE s.news_email = 1 AND c.email_verified = 1`,
    ),
    optionalQuery(
      `SELECT COUNT(*) AS n
         FROM subscriptions s
         JOIN user_contacts c ON c.user_id = s.user_id
        WHERE s.feedback_email = 1 AND c.email_verified = 1`,
    ),
  ])

  const totals = {
    users: column(userRows, 'total'),
    users7d: column(userRows, 'recent'),
    news: column(newsRows, 'total'),
    newsPublished: column(newsRows, 'published'),
    newsDraft: column(newsRows, 'draft'),
    comments: column(commentRows, 'total'),
    commentsPending: column(commentRows, 'pending'),
    commentsApproved: column(commentRows, 'approved'),
    commentsRejected: column(commentRows, 'rejected'),
    feedback: column(feedbackRows, 'total'),
    feedbackOpen: column(feedbackRows, 'open'),
    feedbackResolved: column(feedbackRows, 'resolved'),
    feedbackClosed: column(feedbackRows, 'closed'),
    subscriptions: column(subscriptionRows, 'n'),
    // 契约之外的补充字段：站内内容订阅（news_in_app=1），供看板“站内内容订阅”指标使用。
    newsInAppSubscribers: column(newsInAppRows, 'n'),
    newsEmailSubscribers: column(newsEmailRows, 'n'),
    feedbackEmailSubscribers: column(feedbackEmailRows, 'n'),
    notifications: column(notificationRows, 'total'),
    notificationsUnread: column(notificationRows, 'unread'),
    auditLogs7d: column(auditLogRows, 'n'),
    loginFailures7d: column(loginFailureRows, 'n'),
  }

  const byStatus = {
    feedback: {
      open: totals.feedbackOpen,
      resolved: totals.feedbackResolved,
      closed: totals.feedbackClosed,
    },
    comments: {
      approved: totals.commentsApproved,
      rejected: totals.commentsRejected,
      pending: totals.commentsPending,
    },
  }

  const trends = {
    labels: rangeList.map((day) => day.label),
    users: trendSeries(userTrendRows, rangeList),
    feedback: trendSeries(feedbackTrendRows, rangeList),
    comments: trendSeries(commentTrendRows, rangeList),
    newsPublished: trendSeries(newsTrendRows, rangeList),
  }

  const recentFeedback = (Array.isArray(recentFeedbackRows) ? recentFeedbackRows : [])
    .slice(0, RECENT_LIMIT)
    .map((row) => ({
      id: String(row.id),
      kind: String(row.kind || 'other'),
      status: String(row.status || 'open'),
      createdAt: db.dateTimeText(row.created_at),
      hasReply: toCount(row.has_reply) > 0,
    }))
  const recentComments = (Array.isArray(recentCommentRows) ? recentCommentRows : [])
    .slice(0, RECENT_LIMIT)
    .map((row) => ({
      id: String(row.id),
      newsId: String(row.news_id == null ? '' : row.news_id),
      author: String(row.author || '本机访客'),
      status: String(row.status || 'pending'),
      createdAt: db.dateTimeText(row.created_at),
    }))

  return {
    ok: true,
    generatedAt: db.dbNow(now),
    rangeDays,
    totals,
    byStatus,
    trends,
    recent: { feedback: recentFeedback, comments: recentComments },
  }
}

/**
 * 处理 /api/admin/stats（仅 GET，仅 admin）。
 * 返回 true 表示已接管请求；非该路径返回 false，交由其它路由处理。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} [pathname]
 * @returns {Promise<boolean>}
 */
async function handleAdminStats(req, res, pathname) {
  let url
  try {
    url = new URL(req.url || pathname || '/', 'http://localhost')
  } catch (error) {
    fail(res, 400, '请求路径不合法')
    return true
  }
  const path = pathname || url.pathname
  if (path !== '/api/admin/stats' && path !== '/api/admin/stats/') return false

  const method = String(req.method || 'GET').toUpperCase()
  if (method !== 'GET') {
    fail(res, 405, '不支持的请求方法（只支持 GET）', { allow: 'GET' })
    return true
  }

  try {
    // requireUser 负责同源校验与数据库配置检查：未登录 401 / 非 admin 403 / 未启用 503。
    const admin = await requireUser(req, res, ['admin'])
    if (!admin) return true
    const rangeDays = normalizeRangeDays(url.searchParams.get('range'))
    const payload = await buildStats(rangeDays, new Date())
    sendJson(res, 200, payload)
  } catch (error) {
    // 只记录错误码，不打印 SQL、参数或用户数据。
    console.error(
      '[admin-stats] request failed:',
      (error && (error.code || error.name)) || 'unexpected error',
    )
    if (!res.headersSent) {
      fail(res, 503, FAIL_MESSAGE)
    } else {
      try {
        res.end()
      } catch (e) {}
    }
  }
  return true
}

module.exports = { handleAdminStats }
