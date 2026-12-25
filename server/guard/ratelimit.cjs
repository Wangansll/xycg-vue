// server/guard/ratelimit.cjs —— 进程内令牌桶
// 单实例够用；扩到多实例时把这层换成 Redis（INCR + EXPIRE），对外接口保持不变。
const buckets = new Map()

function now() {
  return Date.now()
}

/**
 * 取一个令牌。
 * @param {string} key 维度键，如 's:<sid>' / 'ip:<ip>'
 * @param {number} perMin 每分钟补充速率
 * @param {number} burst 桶容量（允许的瞬时突发）
 * @returns {{ok: boolean, left?: number, retryAfter?: number}}
 */
function take(key, perMin, burst) {
  const t = now()
  const rate = perMin / 60000
  let b = buckets.get(key)
  if (!b) {
    b = { tokens: burst, ts: t }
    buckets.set(key, b)
  }
  b.tokens = Math.min(burst, b.tokens + (t - b.ts) * rate)
  b.ts = t
  if (b.tokens < 1) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((1 - b.tokens) / rate / 1000)) }
  }
  b.tokens -= 1
  return { ok: true, left: Math.floor(b.tokens) }
}

/** 读剩余额度，不消耗令牌（给前端展示配额用） */
function peek(key, perMin, burst) {
  const b = buckets.get(key)
  if (!b) return burst
  const refill = ((now() - b.ts) * perMin) / 60000
  return Math.floor(Math.min(burst, b.tokens + refill))
}

const sweeper = setInterval(() => {
  const cutoff = now() - 10 * 60 * 1000
  for (const [k, v] of buckets) if (v.ts < cutoff) buckets.delete(k)
}, 5 * 60 * 1000)
if (sweeper.unref) sweeper.unref()

module.exports = { take, peek }
