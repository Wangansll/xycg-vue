// server/guard/session.cjs —— 匿名会话签发与验签
// 目的：给每个浏览器一个 HttpOnly 签名 Cookie，把「谁能调模型」从「谁有网络」变成「谁有会话」。
// 不引入 JWT：单 BFF 场景下签名 Cookie 更简单，前端也拿不到任何凭据。
const crypto = require('crypto')

const COOKIE = 'xy_sid'
const TTL_MS = 24 * 60 * 60 * 1000

function secret() {
  const s = process.env.SESSION_SECRET
  if (s && s.length >= 16) return s
  // 开发/预览兜底：进程重启即失效，且只用于本机，不构成生产配置
  if (!secret._warned) {
    secret._warned = true
    console.warn('[session] SESSION_SECRET 未配置，使用开发兜底密钥（生产环境会拒绝启动）')
  }
  return 'dev-only-secret-please-set-SESSION_SECRET'
}

function parseCookies(header) {
  const out = {}
  String(header || '')
    .split(';')
    .forEach((part) => {
      const i = part.indexOf('=')
      if (i < 0) return
      const k = part.slice(0, i).trim()
      const v = part.slice(i + 1).trim()
      if (k) out[k] = decodeURIComponent(v)
    })
  return out
}

function clientIp(req) {
  const xff = String((req.headers && req.headers['x-forwarded-for']) || '')
    .split(',')[0]
    .trim()
  const raw = xff || (req.socket && req.socket.remoteAddress) || ''
  return raw.replace(/^::ffff:/, '')
}

// 绑 IP 段而不是整条 IP：手机换基站、IPv6 临时地址变化时不会立刻掉线
function ipPrefix(req) {
  const ip = clientIp(req)
  if (ip.indexOf(':') >= 0) return ip.split(':').slice(0, 4).join(':')
  return ip.split('.').slice(0, 2).join('.')
}

function uaHash(req) {
  const ua = String((req.headers && req.headers['user-agent']) || '')
  return crypto.createHash('sha256').update(ua).digest('hex').slice(0, 8)
}

function sign(id, req) {
  return crypto
    .createHmac('sha256', secret())
    .update(id + '|' + ipPrefix(req) + '|' + uaHash(req))
    .digest('hex')
    .slice(0, 32)
}

/** 新会话：返回 { id, token, maxAge } */
function create(req) {
  const id = crypto.randomBytes(12).toString('hex')
  return { id, token: id + '.' + sign(id, req), maxAge: Math.floor(TTL_MS / 1000) }
}

/** 校验请求里的会话；失败返回 null */
function verify(req) {
  const raw = parseCookies(req.headers && req.headers.cookie)[COOKIE]
  if (!raw) return null
  const dot = raw.lastIndexOf('.')
  if (dot <= 0) return null
  const id = raw.slice(0, dot)
  const mac = raw.slice(dot + 1)
  if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{32}$/.test(mac)) return null
  const expect = sign(id, req)
  const a = Buffer.from(mac)
  const b = Buffer.from(expect)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  return { id }
}

function cookieHeader(token, maxAge, secure) {
  const parts = [COOKIE + '=' + token, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=' + maxAge]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

module.exports = { COOKIE, create, verify, cookieHeader, clientIp, ipPrefix }
