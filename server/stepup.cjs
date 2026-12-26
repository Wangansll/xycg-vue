// server/stepup.cjs —— 敏感操作二次验证（step-up）一次性票据
//
// 场景：导出账号数据、注销账号等「高风险」动作，要求用户先完成一次本人身份验证
// （登录密码 / 绑定邮箱验证码 / 支付宝重新授权），验证通过后签发一张短期一次性票据，
// 随后的敏感请求必须带上这张票据，服务端校验后才放行。
//
// 约束：
// - 票据只保存在进程内存（重启即失效，服务端只跑单进程）；不写库、不下发到 Cookie。
// - 有效期 STEPUP_TTL_MS（默认 5 分钟），用一次即作废；校验时要求「同一登录会话 + 同一用户」。
const crypto = require('crypto')

const STEPUP_TTL_MS = 5 * 60 * 1000
const tickets = new Map()

function prune(now) {
  for (const [key, value] of tickets) {
    if (!value || value.expiresAt <= now) tickets.delete(key)
  }
}

/**
 * 为已通过本人验证的会话签发一次性票据。
 * @param {{ userId: string, sessionHash: string }} binding
 * @returns {{ ticket: string, expiresIn: number }} expiresIn 单位为秒
 */
function issue(binding) {
  const now = Date.now()
  prune(now)
  const userId = String((binding && binding.userId) || '')
  const sessionHash = String((binding && binding.sessionHash) || '')
  if (!userId || !sessionHash) throw new Error('stepup: 缺少会话绑定信息')
  // 同一用户只保留最近 5 张票据，避免恶意刷接口导致内存无限增长
  let sameUser = 0
  for (const value of tickets.values()) {
    if (value.userId === userId) sameUser += 1
  }
  if (sameUser >= 5) {
    for (const [key, value] of tickets) {
      if (value.userId === userId) {
        tickets.delete(key)
        break
      }
    }
  }
  const ticket = crypto.randomBytes(24).toString('hex')
  tickets.set(ticket, { userId, sessionHash, expiresAt: now + STEPUP_TTL_MS })
  return { ticket, expiresIn: Math.floor(STEPUP_TTL_MS / 1000) }
}

/**
 * 校验并消耗票据：无论成功与否，这张票据都会被立刻作废（防重放、防枚举）。
 * @param {string} ticket
 * @param {{ userId: string, sessionHash: string }} binding
 * @returns {boolean}
 */
function consume(ticket, binding) {
  const key = String(ticket || '')
  if (!key) return false
  const item = tickets.get(key)
  if (!item) return false
  tickets.delete(key)
  if (!item || item.expiresAt <= Date.now()) return false
  const userId = String((binding && binding.userId) || '')
  const sessionHash = String((binding && binding.sessionHash) || '')
  return item.userId === userId && item.sessionHash === sessionHash
}

module.exports = { issue, consume, STEPUP_TTL_SECONDS: Math.floor(STEPUP_TTL_MS / 1000) }