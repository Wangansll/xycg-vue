import type { Dish, Shop } from '../types/site'

/**
 * 「今天吃什么」推荐与口碑榜单的纯逻辑。
 *
 * 菜单快照没有单品价格，页面也不展示任何价格；推荐只按品类、距离、
 * 评价与招牌标记排序，不拿店铺起送价当人均价。
 */

export type BudgetKey = '10' | '15' | '25' | 'all'
export type DistanceKey = 'inside' | 'outside' | 'all'

export interface RecommendOptions {
  budget?: BudgetKey
  /** 菜品分类，空字符串表示不限 */
  cat?: string
  distance?: DistanceKey
  /** 只看招牌菜 */
  wantSignature?: boolean
  /** 锁定某家店，只从这家店里挑 */
  lockShop?: number | null
  /** 换一批的种子，同一 seed 结果稳定 */
  seed?: number
  limit?: number
}

export interface RecommendPick {
  dish: Dish
  shop: Shop | null
  score: number
  reasons: string[]
}

export interface LeaderboardEntry {
  shop: Shop
  score: number
  /** 评价样本不足，结论只能参考 */
  lowSample: boolean
}

export interface ControversyEntry {
  shop: Shop
  reason: string
}

const BUDGET_MAX: Record<Exclude<BudgetKey, 'all'>, number> = { '10': 10, '15': 15, '25': 25 }

/** 起送价解析：''、'0'、非数字都视为未标注，返回 null 而不是 0。 */
export function parseMinPrice(shop: Shop | null | undefined): number | null {
  if (!shop) return null
  const raw = String(shop.minp ?? '').replace(/[^\d.]/g, '')
  if (!raw) return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return null
  return value
}

/** 距离解析：'416m' / '1.2km' → 米；解析不了返回 null。 */
export function parseDistance(shop: Shop | null | undefined): number | null {
  if (!shop) return null
  const text = String(shop.dist ?? '')
    .trim()
    .toLowerCase()
  if (!text) return null
  const km = text.match(/([\d.]+)\s*km/)
  if (km) return (Number(km[1]) || 0) * 1000
  const meter = text.match(/([\d.]+)\s*m/)
  if (meter) return Number(meter[1]) || 0
  return null
}

/** 稳定的伪随机：同一 (id, seed) 永远得到同一个 0–1 值，用于换一批时打散并列项。 */
export function jitter(id: number, seed: number): number {
  let hash = (Number(id) + 1) * 2654435761
  hash ^= (seed + 1) * 40503
  hash = (hash ^ (hash >>> 13)) >>> 0
  return (hash % 1000) / 1000
}

function budgetMax(budget: BudgetKey): number {
  return budget === 'all' ? Number.POSITIVE_INFINITY : BUDGET_MAX[budget]
}

function matchDistance(shop: Shop, distance: DistanceKey): boolean {
  if (distance === 'inside') return shop.inside
  if (distance === 'outside') return !shop.inside
  return true
}

function buildReasons(dish: Dish, shop: Shop | null, options: RecommendOptions): string[] {
  const reasons: string[] = []
  if (shop && (shop.revN || 0) > 0) {
    reasons.push(`好评 ${shop.goodPct ?? 0}%（${shop.revN} 条评价）`)
  } else {
    reasons.push('暂无评价')
  }
  if (dish.sig) reasons.push('招牌菜')
  if (shop) reasons.push(`${shop.inside ? '校内' : '校外'} · ${shop.zone || '位置未标注'}`)
  if (dish.img) reasons.push('有图')
  else if (!options.cat) reasons.push(`品类：${dish.cat}`)
  return reasons.slice(0, 3)
}

function scoreOf(dish: Dish, shop: Shop | null, options: RecommendOptions, seed: number): number {
  let score = 1
  if (options.cat && dish.cat === options.cat) score += 8
  if (dish.sig) score += options.wantSignature ? 6 : 3
  if (dish.img) score += 1.5

  if (shop) {
    if (options.distance === 'inside' && shop.inside) score += 3
    if (options.distance === 'outside' && !shop.inside) score += 3
    score += Math.min(20, Math.max(0, shop.revN || 0)) / 10
    score += Math.max(0, Math.min(100, shop.goodPct ?? 0)) / 25

    const price = parseMinPrice(shop)
    const max = budgetMax(options.budget ?? 'all')
    if (price !== null && Number.isFinite(max)) {
      score += Math.max(0, (1 - price / max) * 2)
    }

    const meters = parseDistance(shop)
    if (meters !== null) score += Math.max(0, 1 - meters / 2000)
  }

  // 并列时用 seed 打散，保证「换一批」能换出不同组合，同时对同一 seed 可复现
  return score + jitter(Number(dish.i), seed) * 1.4
}

/**
 * 推荐菜品：先做硬筛选（预算/分类/校内校外/招牌/锁定店铺），再打分排序，
 * 每家店最多取 2 道，避免全部推荐同一档口。
 */
export function recommendDishes(
  dishes: Dish[],
  shops: Shop[],
  options: RecommendOptions = {},
): RecommendPick[] {
  const seed = options.seed ?? 0
  const limit = options.limit ?? 5
  const max = budgetMax(options.budget ?? 'all')
  const distance = options.distance ?? 'all'
  const shopMap = new Map<number, Shop>()
  for (const shop of shops) shopMap.set(Number(shop.i), shop)

  const strict: { dish: Dish; shop: Shop | null; score: number }[] = []
  const relaxed: typeof strict = []

  for (const dish of dishes) {
    const shop = shopMap.get(Number(dish.shop)) ?? null
    const price = parseMinPrice(shop)

    if (
      options.lockShop !== null &&
      options.lockShop !== undefined &&
      Number(dish.shop) !== options.lockShop
    ) {
      continue
    }
    if (options.cat && dish.cat !== options.cat) continue
    if (options.wantSignature && !dish.sig) continue
    if (distance !== 'all') {
      if (!shop) continue
      if (!matchDistance(shop, distance)) continue
    }

    const score = scoreOf(dish, shop, options, seed)
    if (Number.isFinite(max)) {
      if (price === null) {
        // 起送价未标注时不确定是否超预算，只在放宽池里参与，前面没有结果才用
        relaxed.push({ dish, shop, score: score - 4 })
        continue
      }
      if (price > max) continue
    }
    strict.push({ dish, shop, score })
  }

  const pool = strict.length ? strict : relaxed
  pool.sort((a, b) => b.score - a.score || Number(a.dish.i) - Number(b.dish.i))

  const perShop = new Map<number, number>()
  const seenKey = new Set<string>()
  const picks: RecommendPick[] = []
  for (const entry of pool) {
    const shopId = Number(entry.dish.shop)
    const key = `${shopId}|${entry.dish.n}`
    if (seenKey.has(key)) continue
    const used = perShop.get(shopId) ?? 0
    if (used >= 2) continue
    seenKey.add(key)
    perShop.set(shopId, used + 1)
    picks.push({
      dish: entry.dish,
      shop: entry.shop,
      score: entry.score,
      reasons: buildReasons(entry.dish, entry.shop, options),
    })
    if (picks.length >= limit) break
  }
  return picks
}

/**
 * 口碑榜：好评率要按样本量打折，3 条评价 100% 好评不能压过 200 条 92%。
 * 用 goodPct * revN/(revN+8) 做置信度收缩，样本 < 10 标记 lowSample。
 */
export function leaderboardShops(shops: Shop[], limit = 8): LeaderboardEntry[] {
  return shops
    .filter((shop) => (shop.revN || 0) > 0)
    .map((shop) => {
      const revN = shop.revN || 0
      const score = ((shop.goodPct ?? 0) * revN) / (revN + 8)
      return { shop, score, lowSample: revN < 10 }
    })
    .sort((a, b) => b.score - a.score || (b.shop.revN || 0) - (a.shop.revN || 0))
    .slice(0, limit)
}

/**
 * 争议店铺：差评样本达到 2 条且差评占比 ≥ 20%，或好评率低于 65%，
 * 都提示"评价分歧"，只陈述样本事实，不下"难吃"的结论。
 */
export function controversialShops(shops: Shop[], limit = 5): ControversyEntry[] {
  const rows: ControversyEntry[] = []
  for (const shop of shops) {
    const good = shop.rc?.good ?? 0
    const mid = shop.rc?.mid ?? 0
    const bad = shop.rc?.bad ?? 0
    const total = good + mid + bad
    if (total < 4 || bad < 2) continue
    const badRate = bad / total
    const goodPct = shop.goodPct ?? Math.round((good / total) * 100)
    if (badRate >= 0.2 || goodPct < 65) {
      rows.push({
        shop,
        reason: `好评 ${goodPct}%、差评 ${bad} 条（共 ${total} 条评价），评价分歧明显`,
      })
    }
  }
  return rows.sort((a, b) => (b.shop.rc?.bad ?? 0) - (a.shop.rc?.bad ?? 0)).slice(0, limit)
}

/** 推荐条件太苛刻时的放宽顺序：先放宽品类，再放宽招牌标记。 */
export function relaxHint(options: RecommendOptions): string {
  if (options.lockShop !== null && options.lockShop !== undefined)
    return '这家店暂时没有符合条件的菜，换一家试试'
  if (options.cat) return `「${options.cat}」下没有符合条件的菜，试试换个品类`
  if (options.wantSignature) return '没有招牌菜符合条件，取消「只看招牌菜」再看'
  if (options.distance !== 'all' && options.distance) return '这个范围内没有符合条件的店，试试「不限距离」'
  return '暂时没有符合条件的菜，放宽条件再看看'
}
