// server/mysql-db.cjs —— 可选 MySQL 后端：连接池、建表、首次快照导入
// 只有 DB_DRIVER=mysql 时才启用；默认继续用 news.json / news-runtime.json（本机演示友好）。
// 启用后：建表 → 导入学校官网新闻快照 → 用 ADMIN_PASSWORD 创建首个管理员。
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const SCHEMA_FILE = path.join(__dirname, 'db', 'schema.sql')
const SNAPSHOT_FILE = path.join(__dirname, 'data', 'news.json')
let pool = null
let readyPromise = null

// 与 llm-direct.cjs 相同：server/.env.local 放 DS_KEY / MySQL 等本地配置，不提交。
// 独立运行 `node server/mysql-db.cjs` 时也生效；已有 process.env 优先。
function loadLocalEnv(file) {
  try {
    if (!fs.existsSync(file)) return
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    text.split(/\r?\n/).forEach((line) => {
      const s = line.trim()
      if (!s || s.charAt(0) === '#') return
      const i = s.indexOf('=')
      if (i < 1) return
      const key = s.slice(0, i).trim()
      let value = s.slice(i + 1).trim()
      if (
        (value.charAt(0) === '"' && value.charAt(value.length - 1) === '"') ||
        (value.charAt(0) === "'" && value.charAt(value.length - 1) === "'")
      ) {
        value = value.slice(1, -1)
      }
      if (key && !process.env[key]) process.env[key] = value
    })
  } catch (e) {}
}
loadLocalEnv(path.join(__dirname, '.env.local'))

function enabled() {
  return process.env.DB_DRIVER === 'mysql'
}

function config() {
  const database = String(process.env.MYSQL_DATABASE || 'xycg_vue')
  if (!/^[A-Za-z0-9_]+$/.test(database)) throw new Error('MYSQL_DATABASE 名不合法')
  return {
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'xycg',
    password: process.env.MYSQL_PASSWORD || '',
    database,
  }
}

function pad(n) {
  return n < 10 ? '0' + n : String(n)
}

function dbNow(date) {
  return (date || new Date()).toISOString().slice(0, 19).replace('T', ' ')
}

function today() {
  return new Date().toISOString().slice(0, 10)
}

/** 'YYYY-MM-DD' / ISO 时间 → MySQL DATETIME 字符串（UTC） */
function toDatetime(value, fallback) {
  if (!value) return fallback || dbNow()
  const text = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text + ' 00:00:00'
  const date = new Date(text)
  if (isNaN(date.getTime())) return fallback || dbNow()
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

function dateOnly(value) {
  if (!value) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  const text = String(value)
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/)
  return match ? match[1] : text.slice(0, 10)
}

function dateTimeText(value) {
  if (!value) return ''
  if (value instanceof Date) return dbNow(value)
  return String(value).replace('T', ' ').slice(0, 19)
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16)
  const hash = crypto.scryptSync(String(password), salt, 64)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$')
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false
    const salt = Buffer.from(parts[1], 'hex')
    const expected = Buffer.from(parts[2], 'hex')
    const actual = crypto.scryptSync(String(password), salt, expected.length)
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
  } catch (e) {
    return false
  }
}

function readSnapshot() {
  try {
    const data = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'))
    return {
      categories: Array.isArray(data.categories) ? data.categories : [],
      items: Array.isArray(data.items) ? data.items : [],
    }
  } catch (e) {
    console.error('[mysql] 读取新闻快照失败：' + (e && e.message))
    return { categories: [], items: [] }
  }
}

function flattenCategories(nodes, parentId, out) {
  ;(nodes || []).forEach((node, index) => {
    if (!node || !node.id || !node.name) return
    out.push({
      id: String(node.id),
      parentId: parentId || null,
      name: String(node.name),
      slug: String(node.slug || node.id),
      description: node.description ? String(node.description) : null,
      sortOrder: index,
    })
    if (Array.isArray(node.children) && node.children.length) {
      flattenCategories(node.children, String(node.id), out)
    }
  })
  return out
}

async function seedSnapshot(client) {
  const snapshot = readSnapshot()
  const now = dbNow()
  const flatCategories = flattenCategories(snapshot.categories, null, [])
  if (flatCategories.length) {
    for (const c of flatCategories) {
      await client.execute(
        `INSERT IGNORE INTO news_categories
          (id, parent_id, name, slug, description, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [c.id, c.parentId, c.name, c.slug, c.description, c.sortOrder, now, now],
      )
    }
  }
  if (snapshot.items.length) {
    for (const item of snapshot.items) {
      if (!item || !item.id || !item.title || !item.content || !item.categoryId) continue
      let tags
      try {
        tags = JSON.parse(JSON.stringify(item.tags || []))
      } catch (e) {
        tags = []
      }
      const published = toDatetime(item.publishedAt, now)
      await client.execute(
        `INSERT IGNORE INTO news
          (id, title, summary, content, category_id, author_id, author, source_name, source_url,
           cover_url, tags, status, featured, views, published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          String(item.id),
          String(item.title).slice(0, 300),
          String(item.summary || '').slice(0, 1000),
          String(item.content),
          String(item.categoryId),
          String(item.author || '学校官网').slice(0, 128),
          item.sourceName ? String(item.sourceName).slice(0, 160) : null,
          item.sourceUrl ? String(item.sourceUrl).slice(0, 1000) : null,
          item.cover ? String(item.cover).slice(0, 1000) : null,
          JSON.stringify(tags),
          item.status === 'draft' ? 'draft' : 'published',
          item.featured ? 1 : 0,
          Math.max(0, Number(item.views) || 0),
          published,
          published,
          toDatetime(item.updatedAt, published),
        ],
      )
    }
  }
}

async function seedAdmin(client) {
  const [rows] = await client.query("SELECT COUNT(*) AS n FROM users WHERE role IN ('admin', 'editor')")
  if (Number(rows[0] && rows[0].n) > 0) return
  const password = process.env.ADMIN_PASSWORD || ''
  if (!password) {
    console.warn('[mysql] 数据库里没有用户，且未设置 ADMIN_PASSWORD；未创建管理员。')
    return
  }
  const username = String(process.env.ADMIN_USERNAME || 'admin').trim().slice(0, 64) || 'admin'
  const name = String(process.env.ADMIN_NAME || '管理员').trim().slice(0, 64) || '管理员'
  const role = process.env.ADMIN_ROLE === 'editor' ? 'editor' : 'admin'
  const now = dbNow()
  await client.execute(
    `INSERT IGNORE INTO users
      (id, username, password_hash, name, role, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    ['u-' + crypto.randomBytes(6).toString('hex'), username, hashPassword(password), name, role, now, now],
  )
  console.log('[mysql] 已创建管理员账号：' + username)
}

/** 老库只有 admin/editor 两种角色；升级后允许普通用户注册（role=user）。 */
async function migrateUserRoles(client) {
  const [cols] = await client.query("SHOW COLUMNS FROM users LIKE 'role'")
  const type = cols && cols[0] ? String(cols[0].Type || cols[0].type || '') : ''
  if (type && !/['"]user['"]/.test(type)) {
    await client.query(
      "ALTER TABLE users MODIFY COLUMN role ENUM('admin', 'editor', 'user') NOT NULL DEFAULT 'editor'",
    )
    console.log('[mysql] users.role 已支持普通用户')
  }
}

/** 账号范围收敛：移除手机号与微信登录的旧表结构（已上线环境可能保留旧列/旧枚举）。 */
async function migrateAccountScope(client) {
  const [contactCols] = await client.query('SHOW COLUMNS FROM user_contacts')
  const contactFields = contactCols.map((c) => c.Field)
  if (contactFields.includes('phone')) {
    const [phoneIndex] = await client.query("SHOW INDEX FROM user_contacts WHERE Key_name = 'uq_contacts_phone'")
    if (phoneIndex.length) await client.query('ALTER TABLE user_contacts DROP INDEX uq_contacts_phone')
    await client.query('ALTER TABLE user_contacts DROP COLUMN phone')
    console.log('[mysql] 已移除 user_contacts.phone')
  }
  if (contactFields.includes('phone_verified')) {
    await client.query('ALTER TABLE user_contacts DROP COLUMN phone_verified')
    console.log('[mysql] 已移除 user_contacts.phone_verified')
  }

  const [codeCols] = await client.query('SHOW COLUMNS FROM auth_codes')
  if (codeCols.some((c) => c.Field === 'channel')) {
    const [codeIndex] = await client.query("SHOW INDEX FROM auth_codes WHERE Key_name = 'idx_auth_codes_target'")
    if (codeIndex.length) await client.query('ALTER TABLE auth_codes DROP INDEX idx_auth_codes_target')
    await client.query('ALTER TABLE auth_codes DROP COLUMN channel')
    await client.query('ALTER TABLE auth_codes ADD INDEX idx_auth_codes_target (target, purpose, created_at)')
    console.log('[mysql] 已移除 auth_codes.channel')
  }

  const [providerCols] = await client.query("SHOW COLUMNS FROM oauth_identities LIKE 'provider'")
  const providerType = providerCols[0] ? String(providerCols[0].Type || providerCols[0].type || '') : ''
  if (providerType.includes("'wechat'")) {
    await client.query("DELETE FROM oauth_identities WHERE provider = 'wechat'")
    await client.query("ALTER TABLE oauth_identities MODIFY COLUMN provider ENUM('qq', 'alipay') NOT NULL")
    console.log('[mysql] 已移除 oauth_identities 的微信登录枚举')
  }
}

/** 敏感操作二次验证 / 强制绑定邮箱：auth_codes.purpose 枚举增加 stepup、bind（老库平滑升级）。 */
async function migrateStepUpCodes(client) {
  const [cols] = await client.query("SHOW COLUMNS FROM auth_codes LIKE 'purpose'")
  const type = cols && cols[0] ? String(cols[0].Type || cols[0].type || '') : ''
  const hasStepup = /['"]stepup['"]/.test(type)
  const hasBind = /['"]bind['"]/.test(type)
  if (type && (!hasStepup || !hasBind)) {
    await client.query(
      "ALTER TABLE auth_codes MODIFY COLUMN purpose ENUM('register', 'reset', 'stepup', 'bind') NOT NULL DEFAULT 'register'",
    )
    console.log('[mysql] auth_codes.purpose 已支持 stepup / bind（二次验证与绑定邮箱）')
  }
}

/** 云端删除保留墓碑版本：user_data.deleted（老库平滑升级）。 */
async function migrateUserDataTombstone(client) {
  const [cols] = await client.query("SHOW COLUMNS FROM user_data LIKE 'deleted'")
  if (!cols || !cols[0]) {
    await client.query('ALTER TABLE user_data ADD COLUMN deleted TINYINT(1) NOT NULL DEFAULT 0')
    console.log('[mysql] user_data.deleted 已加入（云端删除墓碑）')
  }
}

/** 第五轮：反馈回复字段、评论所属用户字段（老库平滑升级）。 */
async function migrateWave5(client) {
  const [feedbackCols] = await client.query('SHOW COLUMNS FROM feedback')
  const feedbackFields = feedbackCols.map((c) => c.Field)
  if (!feedbackFields.includes('reply')) {
    await client.query('ALTER TABLE feedback ADD COLUMN reply VARCHAR(1000) NULL AFTER admin_note')
    console.log('[mysql] feedback 增加 reply 列')
  }
  if (!feedbackFields.includes('replied_at')) {
    await client.query('ALTER TABLE feedback ADD COLUMN replied_at DATETIME NULL AFTER reply')
    console.log('[mysql] feedback 增加 replied_at 列')
  }
  const [commentCols] = await client.query('SHOW COLUMNS FROM news_comments')
  if (!commentCols.some((c) => c.Field === 'user_id')) {
    await client.query('ALTER TABLE news_comments ADD COLUMN user_id VARCHAR(64) NULL AFTER parent_id')
    console.log('[mysql] news_comments 增加 user_id 列')
  }
  const [commentIndex] = await client.query("SHOW INDEX FROM news_comments WHERE Key_name = 'idx_comments_user'")
  if (!commentIndex.length) {
    await client.query('ALTER TABLE news_comments ADD INDEX idx_comments_user (user_id, created_at)')
    console.log('[mysql] news_comments 增加 idx_comments_user 索引')
  }
}

async function init() {
  const cfg = config()
  const mysql = require('mysql2/promise')
  // 先按正常业务账号连接业务库；只有库不存在时才用同一账号尝试建库。
  // 这样受限账号（只有 xycg_vue.* 权限、没有全局 CREATE DATABASE）也能正常启动。
  try {
    const probe = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      connectTimeout: 8000,
      allowPublicKeyRetrieval: true,
    })
    await probe.end().catch(() => {})
  } catch (error) {
    if (!error || error.code !== 'ER_BAD_DB_ERROR') throw error
    const admin = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      connectTimeout: 8000,
      allowPublicKeyRetrieval: true,
    })
    try {
      await admin.query(
        'CREATE DATABASE IF NOT EXISTS `' + cfg.database + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
      )
    } finally {
      await admin.end().catch(() => {})
    }
  }
  pool = mysql.createPool({
    ...cfg,
    charset: 'utf8mb4',
    allowPublicKeyRetrieval: true,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    multipleStatements: true,
    timezone: 'Z',
    dateStrings: true,
    connectTimeout: 8000,
  })
  const schema = fs.readFileSync(SCHEMA_FILE, 'utf8')
  await pool.query(schema)
  await migrateUserRoles(pool)
  await migrateAccountScope(pool)
  await migrateStepUpCodes(pool)
  await migrateUserDataTombstone(pool)
  await migrateWave5(pool)
  await seedSnapshot(pool)
  await seedAdmin(pool)
  return pool
}

/** 首次 API 调用时建表/导入；失败会清空 readyPromise 以便下次重试。 */
function ensureReady() {
  if (!enabled()) return Promise.reject(new Error('MySQL 后端未启用（缺少 DB_DRIVER=mysql）'))
  if (!readyPromise) {
    readyPromise = init().catch((error) => {
      readyPromise = null
      if (pool) {
        pool.end().catch(() => {})
        pool = null
      }
      throw error
    })
  }
  return readyPromise
}

async function query(sql, params) {
  const client = await ensureReady()
  const [rows] = await client.query(sql, params || [])
  return rows
}

async function execute(sql, params) {
  const client = await ensureReady()
  const [result] = await client.execute(sql, params || [])
  return result
}

async function close() {
  readyPromise = null
  if (pool) {
    const current = pool
    pool = null
    await current.end().catch(() => {})
  }
}

module.exports = {
  enabled,
  config,
  ensureReady,
  query,
  execute,
  close,
  hashPassword,
  verifyPassword,
  dbNow,
  today,
  toDatetime,
  dateOnly,
  dateTimeText,
  readSnapshot,
  flattenCategories,
  seedSnapshot,
}

if (require.main === module) {
  ensureReady()
    .then(() => {
      console.log('[mysql] 建表/快照/管理员检查完成')
      return close()
    })
    .catch((error) => {
      console.error('[mysql] 初始化失败：' + (error && error.message))
      process.exitCode = 1
    })
}
