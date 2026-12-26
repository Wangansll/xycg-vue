// server/email-outbox.cjs —— 通知邮件发件箱（持久化队列 + 重试 + 后台 worker + 管理员接口）
//
// 设计目标：通知邮件不再「尽力发一次」，而是先写入 email_outbox，再由后台 worker（或管理员手动触发）
// 按退避策略重试；发送失败/进程崩溃不会丢邮件，也不会阻塞站内通知与业务接口。
//
// 对外导出（require 本模块不会自动启动 worker）：
//   enqueueEmail({to, subject, text, kind?, dedupeKey?, maxAttempts?}) -> Promise<{ok, id, deduped} | {ok:false, error}>
//   processEmailQueue({limit?})                                         -> Promise<{ok, processed, sent, retried, failed, skipped}>
//   startEmailWorker({intervalMs?, initialDelayMs?})                    -> stop()
//   handleEmailAdmin(req, res, pathname)                                 -> Promise<boolean>（/api/admin/emails/*，仅 admin）
//
// 表结构由 server/db/schema.sql 建好（email_outbox），本模块不改 schema。
// 隐私：日志只输出错误码；不打印收件邮箱、主题、正文、退订 token；管理接口不返回完整邮箱与正文。
const crypto = require('crypto')
const db = require('./mysql-db.cjs')
const verifySend = require('./verify-send.cjs')
const { sendJson, readJson, requireUser } = require('./auth-mysql.cjs')

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_TO = 190
const MAX_SUBJECT = 255
// email_outbox.body 是 MySQL TEXT（上限 65535 字节），按 UTF-8 字节保守截断（不截断多字节字符）。
const MAX_BODY_BYTES = 60000
const MAX_KIND = 32
const MAX_DEDUPE_KEY = 160
const MAX_ATTEMPTS_LIMIT = 20
const DEFAULT_MAX_ATTEMPTS = 5
const DEFAULT_PROCESS_LIMIT = 20
const MAX_PROCESS_LIMIT = 100
const DEFAULT_LIST_LIMIT = 30
const MAX_LIST_LIMIT = 100
const MAX_OFFSET = 1000000
// sending 行超过该时长未更新视为 worker 崩溃遗留，回收为 pending 重新投递。
const STALE_SENDING_MS = 10 * 60 * 1000
// 失败退避：第 1 次失败后 60s、第 2 次 300s、第 3 次 900s、第 4 次及以后 1800s（封顶），再重试。
// 例：maxAttempts=5 时，5 次失败分别发生在 attempts=1..5；第 5 次失败（attempts+1 >= 5）标记 failed。
const BACKOFF_SECONDS = [60, 300, 900, 1800]
const DEFAULT_INTERVAL_MS = 30000
const MIN_INTERVAL_MS = 1000
const MAX_INTERVAL_MS = 24 * 60 * 60 * 1000
const DEFAULT_KICKOFF_MS = 1000
const DEFAULT_RETENTION_DAYS = 30
const PURGE_INTERVAL_MS = 60 * 60 * 1000
const STATUS_VALUES = ['pending', 'sending', 'sent', 'failed']
const ITEM_COLUMNS =
  'id, to_email, subject, kind, status, attempts, max_attempts, last_error, next_attempt_at, sent_at, created_at, updated_at'
const FAIL_MESSAGE = '邮件队列服务暂时不可用，请稍后再试'

// ---------- 通用小工具 ----------

function clean(value) {
  return String(value == null ? '' : value).trim()
}

/** 只把安全的错误码带进日志/返回值，避免 SQL、参数或邮件内容进入日志。 */
function safeErrorCode(error) {
  if (error && typeof error.code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(error.code)) return error.code
  return 'unexpected_error'
}

function toCount(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0
}

function clampInt(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

function fail(res, status, message, extra, headers) {
  sendJson(res, status, { ok: false, error: message, message, ...(extra || {}) }, headers)
}

function dateOrNull(value) {
  if (value == null || value === '') return null
  const text = db.dateTimeText(value)
  return text || null
}

/** 收件人掩码：保留本地部分前 1~2 个字符与完整域名，例如 alice@example.com → al***@example.com。 */
function maskEmail(value) {
  const email = clean(value)
  const at = email.lastIndexOf('@')
  if (at <= 0 || at === email.length - 1) return '***'
  const local = email.slice(0, at)
  const domain = email.slice(at)
  return local.slice(0, Math.min(2, local.length)) + '***' + domain
}

function normalizeRecipient(value) {
  if (typeof value !== 'string') return ''
  const to = value.trim()
  if (!to || to.length > MAX_TO || /[\r\n]/.test(to) || !EMAIL_RE.test(to)) return ''
  return to
}

/** 主题去换行、压缩空白并截断到列宽（255）；空主题视为非法。 */
function normalizeSubject(value) {
  const subject = String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return subject ? subject.slice(0, MAX_SUBJECT) : ''
}

/** 按 UTF-8 字节截断正文（不截断多字节字符）；统一换行并去首尾空白。 */
function truncateUtf8(value, maxBytes) {
  const text = String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .trim()
  const buf = Buffer.from(text, 'utf8')
  if (buf.length <= maxBytes) return text
  let end = maxBytes
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1
  return buf.subarray(0, end).toString('utf8')
}

function normalizeKind(value) {
  const kind = clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, MAX_KIND)
  return kind || 'notification'
}

/** 空 dedupeKey 归一为 null；超过 160 字符时用确定性 sha256 折叠（避免截断碰撞）。 */
function normalizeDedupeKey(value) {
  if (value == null) return null
  const key = clean(value)
  if (!key) return null
  if (key.length <= MAX_DEDUPE_KEY) return key
  return 'sha256:' + crypto.createHash('sha256').update(key).digest('hex')
}

function normalizeMaxAttempts(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_MAX_ATTEMPTS
  return Math.min(MAX_ATTEMPTS_LIMIT, Math.max(1, Math.trunc(n)))
}

function normalizeProcessLimit(value) {
  return clampInt(value, DEFAULT_PROCESS_LIMIT, 1, MAX_PROCESS_LIMIT)
}

/** 第 attempts 次失败后的重试间隔（ms）：60s / 300s / 900s / 1800s 封顶。 */
function backoffMs(attempts) {
  const n = Math.max(1, Math.trunc(Number(attempts) || 1))
  const index = Math.min(n, BACKOFF_SECONDS.length) - 1
  return BACKOFF_SECONDS[index] * 1000
}

/**
 * 把发信异常收敛成不含邮箱/正文/token 的短错误码（≤255）。
 * 优先用 nodemailer 等库给出的错误码（EAUTH / ETIMEDOUT / ECONNECTION ...）；
 * 否则按 verify-send.cjs 的固定报错文案映射，未识别的统一 SEND_FAILED。
 */
function mailFailureReason(error) {
  const code = error && typeof error.code === 'string' ? error.code.trim() : ''
  if (code && /^[A-Za-z0-9_.-]{1,64}$/.test(code)) return code.slice(0, 64)
  const message = error && typeof error.message === 'string' ? error.message : ''
  if (message.indexOf('邮件服务未配置') >= 0) return 'MAIL_NOT_CONFIGURED'
  if (message.indexOf('缺少 nodemailer 依赖') >= 0) return 'MAIL_TRANSPORT_MISSING'
  if (message.indexOf('收件人') >= 0) return 'INVALID_RECIPIENT'
  const http = message.match(/HTTP\s+(\d{3})/)
  if (http) return 'MAIL_HTTP_' + http[1]
  return 'SEND_FAILED'
}

// ---------- 入队 ----------

/**
 * 写入一封待发送邮件（pending，next_attempt_at = now）。
 * - 校验并归一化 to（≤190、合法邮箱）、subject（≤255）、text（纯文本，按 UTF-8 字节截断到 60000）；
 * - dedupeKey 为空时存 NULL；重复（ER_DUP_ENTRY）时返回已有记录 id 且 deduped=true；
 * - 永不向调用方 throw：失败返回 { ok:false, error:<错误码> }，日志不含邮箱/正文。
 * @param {{to: string, subject: string, text: string, kind?: string, dedupeKey?: string|null, maxAttempts?: number}} input
 * @returns {Promise<{ok: true, id: string, deduped: boolean} | {ok: false, error: string}>}
 */
async function enqueueEmail(input) {
  try {
    const payload = input && typeof input === 'object' ? input : {}
    const to = normalizeRecipient(payload.to)
    if (!to) return { ok: false, error: 'INVALID_RECIPIENT' }
    const subject = normalizeSubject(payload.subject)
    if (!subject) return { ok: false, error: 'INVALID_SUBJECT' }
    const text = truncateUtf8(payload.text, MAX_BODY_BYTES)
    if (!text) return { ok: false, error: 'INVALID_BODY' }
    const kind = normalizeKind(payload.kind)
    const dedupeKey = normalizeDedupeKey(payload.dedupeKey)
    const maxAttempts = normalizeMaxAttempts(payload.maxAttempts)
    if (!db.enabled()) return { ok: false, error: 'DB_DISABLED' }

    const now = db.dbNow()
    let result
    try {
      result = await db.execute(
        `INSERT INTO email_outbox
           (dedupe_key, to_email, subject, body, kind, status, attempts, max_attempts,
            last_error, next_attempt_at, sent_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, NULL, ?, NULL, ?, ?)`,
        [dedupeKey, to, subject, text, kind, maxAttempts, now, now, now],
      )
    } catch (error) {
      const duplicate = Boolean(error && (error.code === 'ER_DUP_ENTRY' || error.errno === 1062))
      if (!duplicate) throw error
      if (dedupeKey) {
        const existing = await db.query('SELECT id FROM email_outbox WHERE dedupe_key = ? LIMIT 1', [dedupeKey])
        if (existing && existing[0] && existing[0].id != null) {
          return { ok: true, id: String(existing[0].id), deduped: true }
        }
      }
      console.warn('[email-outbox] enqueue duplicate without resolvable dedupe key')
      return { ok: false, error: 'DUP_ENTRY' }
    }
    const id = result && result.insertId != null ? String(result.insertId) : ''
    return { ok: true, id, deduped: false }
  } catch (error) {
    console.warn('[email-outbox] enqueue failed:', safeErrorCode(error))
    return { ok: false, error: safeErrorCode(error) }
  }
}

// ---------- 队列处理 ----------

async function handleClaimedRow(row, summary) {
  const id = row && row.id != null ? String(row.id) : ''
  if (!id) {
    summary.skipped += 1
    return
  }
  // 原子领取：只有把 pending 成功改成 sending 的 worker 才能发送，防多 worker 并发重复发同一行。
  const claim = await db.execute(
    "UPDATE email_outbox SET status = 'sending', updated_at = ? WHERE id = ? AND status = 'pending'",
    [db.dbNow(), id],
  )
  if (!claim || Number(claim.affectedRows) !== 1) {
    summary.skipped += 1
    return
  }

  const attempts = Math.max(0, Math.trunc(Number(row.attempts) || 0))
  const maxAttempts = normalizeMaxAttempts(row.max_attempts)
  let sendError = null
  try {
    if (!verifySend || typeof verifySend.sendMail !== 'function') {
      throw Object.assign(new Error('mail sender unavailable'), { code: 'MAIL_TRANSPORT_MISSING' })
    }
    // 只发纯文本；to/subject/text 都来自本表入队时已归一化的字段。
    await verifySend.sendMail({
      to: String(row.to_email == null ? '' : row.to_email),
      subject: String(row.subject == null ? '' : row.subject),
      text: String(row.body == null ? '' : row.body),
    })
  } catch (error) {
    sendError = error
  }

  const finishedAt = db.dbNow()
  if (!sendError) {
    await db.execute(
      "UPDATE email_outbox SET status = 'sent', sent_at = ?, last_error = NULL, updated_at = ? WHERE id = ? AND status = 'sending'",
      [finishedAt, finishedAt, id],
    )
    summary.sent += 1
    summary.processed += 1
    return
  }

  // 发送失败：attempts+1；达到 max_attempts 标记 failed，否则按退避回到 pending。
  const nextAttempts = attempts + 1
  const reason = mailFailureReason(sendError).slice(0, 255)
  if (nextAttempts >= maxAttempts) {
    await db.execute(
      "UPDATE email_outbox SET status = 'failed', attempts = ?, last_error = ?, next_attempt_at = ?, updated_at = ? WHERE id = ? AND status = 'sending'",
      [nextAttempts, reason, finishedAt, finishedAt, id],
    )
    summary.failed += 1
  } else {
    const nextAt = db.dbNow(new Date(Date.now() + backoffMs(nextAttempts)))
    await db.execute(
      "UPDATE email_outbox SET status = 'pending', attempts = ?, last_error = ?, next_attempt_at = ?, updated_at = ? WHERE id = ? AND status = 'sending'",
      [nextAttempts, reason, nextAt, finishedAt, id],
    )
    summary.retried += 1
  }
  summary.processed += 1
  console.warn('[email-outbox] mail send failed:', reason, 'attempt', nextAttempts + '/' + maxAttempts)
}

async function runProcess(limit) {
  const summary = { ok: true, processed: 0, sent: 0, retried: 0, failed: 0, skipped: 0 }
  if (!db.enabled()) return { ...summary, ok: false, error: 'DB_DISABLED' }

  const now = new Date()
  const nowText = db.dbNow(now)

  // 1) 先回收长时间停留在 sending 的行（worker 崩溃/进程被杀），否则会永远卡住。
  try {
    const staleBefore = db.dbNow(new Date(now.getTime() - STALE_SENDING_MS))
    await db.execute(
      "UPDATE email_outbox SET status = 'pending', updated_at = ? WHERE status = 'sending' AND updated_at < ?",
      [nowText, staleBefore],
    )
  } catch (error) {
    console.warn('[email-outbox] reclaim stale sending rows failed:', safeErrorCode(error))
    return { ...summary, ok: false, error: safeErrorCode(error) }
  }

  // 2) 取到期 pending 行（next_attempt_at <= now），按到期时间、id 升序。
  let rows
  try {
    rows = await db.query(
      `SELECT id, to_email, subject, body, attempts, max_attempts
         FROM email_outbox
        WHERE status = 'pending' AND next_attempt_at <= ?
        ORDER BY next_attempt_at ASC, id ASC
        LIMIT ?`,
      [nowText, limit],
    )
  } catch (error) {
    console.warn('[email-outbox] select due emails failed:', safeErrorCode(error))
    return { ...summary, ok: false, error: safeErrorCode(error) }
  }

  // 3) 逐条原子领取并发送；单行异常只跳过该行，不中断整批。
  for (const row of Array.isArray(rows) ? rows : []) {
    try {
      await handleClaimedRow(row, summary)
    } catch (error) {
      console.warn('[email-outbox] process email row failed:', safeErrorCode(error))
      summary.skipped += 1
    }
  }
  return summary
}

// 模块内单飞（single-flight）：worker 定时、管理员手动触发同时到来时共用同一次处理，不并发领取。
let activeProcess = null

/**
 * 处理一轮到期邮件队列。
 * 先把超过 10 分钟未更新的 sending 行回收为 pending；再取到期 pending 行逐条原子领取、
 * 调用 verify-send.cjs 的 sendMail 纯文本发送；成功记 sent；失败 attempts+1，达到 max_attempts 记 failed，
 * 否则按 [60s, 300s, 900s, 1800s 封顶] 退避回 pending。异常不崩进程，只记录错误码。
 * 并发调用时返回同一个进行中的 Promise，因此不会重复领取/发送。
 * processed = sent + retried + failed；skipped = 到期但未成功领取或被并发/异常跳过的行数。
 * @param {{limit?: number}} [options]
 * @returns {Promise<{ok: boolean, processed: number, sent: number, retried: number, failed: number, skipped: number, error?: string}>}
 */
function processEmailQueue(options) {
  if (activeProcess) return activeProcess
  const opts = options && typeof options === 'object' ? options : {}
  const limit = normalizeProcessLimit(opts.limit)
  activeProcess = runProcess(limit)
    .catch((error) => {
      const code = safeErrorCode(error)
      console.warn('[email-outbox] process queue failed:', code)
      return { ok: false, error: code, processed: 0, sent: 0, retried: 0, failed: 0, skipped: 0 }
    })
    .finally(() => {
      activeProcess = null
    })
  return activeProcess
}

function outboxRetentionDays() {
  const raw = Number(process.env.EMAIL_OUTBOX_RETENTION_DAYS)
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_RETENTION_DAYS
  return Math.min(3650, Math.max(1, Math.round(raw)))
}

/**
 * 清理超过保留期的已发送 / 最终失败邮件记录（不删 pending / sending）。
 * 默认保留 30 天，可用 EMAIL_OUTBOX_RETENTION_DAYS=1..3650 调整。
 */
async function purgeOldOutbox(now = Date.now()) {
  const cutoff = db.dbNow(new Date(now - outboxRetentionDays() * 24 * 60 * 60 * 1000))
  const result = await db.execute(
    "DELETE FROM email_outbox WHERE status IN ('sent', 'failed') AND updated_at < ?",
    [cutoff],
  )
  return result && Number(result.affectedRows) ? Number(result.affectedRows) : 0
}

// ---------- 后台 worker ----------

let workerHandle = null

/**
 * 启动后台 worker（单例；require 本模块不会自动启动）：
 * - 延迟 initialDelayMs（默认 1000ms）后先执行一次，之后每 intervalMs（默认 30000ms）执行一次；
 * - setInterval 内有本地 working 标志 + processEmailQueue 单飞，避免重叠执行；
 * - timer.unref()，不阻止 Node 进程退出；
 * - 返回 stop() 停止函数（重复 start 返回同一个 stop）。
 * @param {{intervalMs?: number, initialDelayMs?: number}} [options]
 * @returns {() => void}
 */
function startEmailWorker(options) {
  if (workerHandle) return workerHandle.stop
  const opts = options && typeof options === 'object' ? options : {}
  const rawInterval = Number(opts.intervalMs)
  const intervalMs = Number.isFinite(rawInterval)
    ? Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.trunc(rawInterval)))
    : DEFAULT_INTERVAL_MS
  const rawKickoff = Number(opts.initialDelayMs)
  const initialDelayMs =
    Number.isFinite(rawKickoff) && rawKickoff >= 0 ? Math.min(Math.trunc(rawKickoff), 60000) : DEFAULT_KICKOFF_MS

  let stopped = false
  let working = false
  let lastPurgeAt = 0
  const tick = () => {
    if (stopped || working) return
    working = true
    Promise.resolve()
      .then(() => processEmailQueue())
      .catch((error) => {
        console.warn('[email-outbox] worker tick failed:', safeErrorCode(error))
      })
      .then(() => {
        if (Date.now() - lastPurgeAt < PURGE_INTERVAL_MS) return
        lastPurgeAt = Date.now()
        return purgeOldOutbox()
      })
      .catch((error) => {
        console.warn('[email-outbox] retention purge failed:', safeErrorCode(error))
      })
      .then(() => {
        working = false
      })
  }

  const kickoff = setTimeout(tick, initialDelayMs)
  if (kickoff && typeof kickoff.unref === 'function') kickoff.unref()
  const timer = setInterval(tick, intervalMs)
  if (timer && typeof timer.unref === 'function') timer.unref()

  const stop = () => {
    if (stopped) return
    stopped = true
    clearTimeout(kickoff)
    clearInterval(timer)
    if (workerHandle && workerHandle.stop === stop) workerHandle = null
  }
  workerHandle = { stop }
  return stop
}

// ---------- 管理员接口 ----------

function adminItem(row) {
  const status = STATUS_VALUES.indexOf(String(row.status)) >= 0 ? String(row.status) : 'pending'
  return {
    id: String(row.id),
    toEmailMasked: maskEmail(row.to_email),
    subject: String(row.subject == null ? '' : row.subject),
    kind: String(row.kind || 'notification'),
    status,
    attempts: toCount(row.attempts),
    maxAttempts: toCount(row.max_attempts) || DEFAULT_MAX_ATTEMPTS,
    lastError: row.last_error == null || row.last_error === '' ? null : String(row.last_error).slice(0, 255),
    nextAttemptAt: dateOrNull(row.next_attempt_at),
    sentAt: dateOrNull(row.sent_at),
    createdAt: dateOrNull(row.created_at),
    updatedAt: dateOrNull(row.updated_at),
  }
}

async function listEmails(url) {
  const rawStatus = clean(url.searchParams.get('status')).toLowerCase()
  const status = STATUS_VALUES.indexOf(rawStatus) >= 0 ? rawStatus : 'all'
  const limit = clampInt(url.searchParams.get('limit'), DEFAULT_LIST_LIMIT, 1, MAX_LIST_LIMIT)
  const offset = clampInt(url.searchParams.get('offset'), 0, 0, MAX_OFFSET)

  const counts = { pending: 0, sending: 0, sent: 0, failed: 0 }
  const [countRows, totalRows] = await Promise.all([
    db.query('SELECT status, COUNT(*) AS n FROM email_outbox GROUP BY status'),
    status === 'all'
      ? db.query('SELECT COUNT(*) AS n FROM email_outbox')
      : db.query('SELECT COUNT(*) AS n FROM email_outbox WHERE status = ?', [status]),
  ])
  for (const row of Array.isArray(countRows) ? countRows : []) {
    if (row && Object.prototype.hasOwnProperty.call(counts, String(row.status))) {
      counts[String(row.status)] = toCount(row.n)
    }
  }
  const total = toCount(totalRows && totalRows[0] && totalRows[0].n)

  // 只选择列表展示所需列：不查 body，不把完整收件邮箱带出管理接口。
  const rows =
    status === 'all'
      ? await db.query(
          `SELECT ${ITEM_COLUMNS} FROM email_outbox ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
          [limit, offset],
        )
      : await db.query(
          `SELECT ${ITEM_COLUMNS} FROM email_outbox WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
          [status, limit, offset],
        )
  return {
    ok: true,
    items: (Array.isArray(rows) ? rows : []).map(adminItem),
    total,
    limit,
    offset,
    counts,
  }
}

async function retryEmail(id) {
  const rowId = typeof id === 'string' ? id : ''
  if (!/^\d{1,20}$/.test(rowId)) {
    return { status: 404, message: '邮件记录不存在' }
  }
  const now = new Date()
  const nowText = db.dbNow(now)
  const staleBefore = db.dbNow(new Date(now.getTime() - STALE_SENDING_MS))

  // 重新确认状态时的统一判定：不存在 404；已发送 409；仍在发送（sending 且未超过 10 分钟回收阈值）409。
  function blockedBy(row) {
    if (!row) return { status: 404, message: '邮件记录不存在' }
    if (String(row.status) === 'sent') return { status: 409, message: '已发送的邮件不能重试' }
    if (String(row.status) === 'sending' && String(row.updated_at || '') >= staleBefore) {
      return { status: 409, message: '邮件正在发送中，请稍后再试' }
    }
    return null
  }

  const rows = await db.query('SELECT id, status, updated_at FROM email_outbox WHERE id = ? LIMIT 1', [rowId])
  const blocked = blockedBy(rows && rows[0])
  if (blocked) return blocked

  // 仅 failed / pending / 卡住的 sending（updated_at 超过 10 分钟）可以重置为待发送：
  // status='pending', attempts=0, next_attempt_at=now, last_error=NULL, updated_at=now。
  const result = await db.execute(
    `UPDATE email_outbox
        SET status = 'pending', attempts = 0, next_attempt_at = ?, last_error = NULL, updated_at = ?
      WHERE id = ? AND (status IN ('failed', 'pending') OR (status = 'sending' AND updated_at < ?))`,
    [nowText, nowText, rowId, staleBefore],
  )
  if (Number(result && result.affectedRows) === 1) {
    return { status: 200, body: { ok: true, id: rowId, status: 'pending' } }
  }
  // 并发变化（例如刚好被 worker 领取/发出或不存在）：重新确认状态，避免把已发送/正在发送的邮件重置。
  const again = await db.query('SELECT id, status, updated_at FROM email_outbox WHERE id = ? LIMIT 1', [rowId])
  const currentBlocked = blockedBy(again && again[0])
  if (currentBlocked) return currentBlocked
  return { status: 200, body: { ok: true, id: rowId, status: 'pending' } }
}

async function processFromAdmin(req) {
  let limit = DEFAULT_PROCESS_LIMIT
  const headers = req && req.headers ? req.headers : {}
  const hasBody = Number(headers['content-length']) > 0 || Boolean(headers['transfer-encoding'])
  if (hasBody) {
    let body
    try {
      body = await readJson(req)
    } catch (error) {
      return {
        status: error && error.status ? error.status : 400,
        message: (error && error.message) || '请求不是 JSON',
      }
    }
    if (body && typeof body === 'object' && !Array.isArray(body) && body.limit !== undefined) {
      // 可选 body {limit}：默认 20，手动触发最多 20 条，避免一次管理请求长时间占用。
      limit = clampInt(body.limit, DEFAULT_PROCESS_LIMIT, 1, DEFAULT_PROCESS_LIMIT)
    }
  }
  const result = await processEmailQueue({ limit })
  if (result && result.ok === false) {
    return {
      status: 503,
      message: '邮件队列处理暂时不可用，请稍后再试',
      summary: {
        processed: toCount(result.processed),
        sent: toCount(result.sent),
        retried: toCount(result.retried),
        failed: toCount(result.failed),
        skipped: toCount(result.skipped),
      },
    }
  }
  return { status: 200, body: result }
}

/**
 * 处理 /api/admin/emails/*（仅 admin）：
 *   GET  /api/admin/emails?status=all|pending|sending|sent|failed&limit=30&offset=0
 *   POST /api/admin/emails/:id/retry
 *   POST /api/admin/emails/process
 * 返回 true 表示已接管请求；非该前缀返回 false。路由/查询参数以 req.url 为准。
 * 先匹配路径与方法，再统一 requireUser；未知子路径 404、方法不支持 405（带 Allow）。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} [pathname]
 * @returns {Promise<boolean>}
 */
async function handleEmailAdmin(req, res, pathname) {
  let url
  try {
    url = new URL(req.url || pathname || '/', 'http://localhost')
  } catch (error) {
    fail(res, 400, '请求路径不合法')
    return true
  }
  const path = url.pathname.replace(/\/+$/, '') || '/'
  if (path !== '/api/admin/emails' && !path.startsWith('/api/admin/emails/')) return false

  const method = String(req.method || 'GET').toUpperCase()
  let allow = ''
  let run = null
  if (path === '/api/admin/emails') {
    allow = 'GET'
    if (method === 'GET') run = async () => ({ status: 200, body: await listEmails(url) })
  } else if (path === '/api/admin/emails/process') {
    allow = 'POST'
    if (method === 'POST') run = () => processFromAdmin(req)
  } else {
    const match = path.match(/^\/api\/admin\/emails\/([^/]+)\/retry$/)
    if (match) {
      allow = 'POST'
      if (method === 'POST') {
        let id = ''
        try {
          id = decodeURIComponent(match[1])
        } catch (error) {
          id = ''
        }
        run = () => retryEmail(id)
      }
    }
  }
  if (!allow) {
    fail(res, 404, '邮件队列接口不存在')
    return true
  }
  if (!run) {
    fail(res, 405, '不支持的请求方法（只支持 ' + allow + '）', { allow }, { allow })
    return true
  }

  try {
    // requireUser 负责同源校验与数据库配置检查：未登录 401 / 非 admin 403 / 未启用 503。
    const admin = await requireUser(req, res, ['admin'])
    if (!admin) return true
    const outcome = await run()
    if (res.headersSent) return true
    if (outcome && outcome.body) {
      sendJson(res, outcome.status, outcome.body)
    } else {
      fail(res, (outcome && outcome.status) || 503, (outcome && outcome.message) || FAIL_MESSAGE, outcome && outcome.summary)
    }
  } catch (error) {
    // 只记录错误码，不打印 SQL、参数、邮箱或正文。
    console.error('[email-outbox] admin request failed:', safeErrorCode(error))
    if (!res.headersSent) {
      fail(res, 503, FAIL_MESSAGE)
    } else {
      try {
        res.end()
      } catch (e) {
        /* ignore */
      }
    }
  }
  return true
}

module.exports = {
  enqueueEmail,
  processEmailQueue,
  startEmailWorker,
  handleEmailAdmin,
  purgeOldOutbox,
  // 纯函数工具，供自测/运维脚本复用（不属于业务 API 契约）。
  _internals: { maskEmail, backoffMs, mailFailureReason, normalizeSubject, truncateUtf8, normalizeDedupeKey },
}
