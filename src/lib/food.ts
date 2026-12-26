import type { Dish, Shop } from '../types/site'

/** 平台月售是脏字符串：可能是“月售300”“300+”“1.2万”，也可能为空。 */
export function soldValue(dish: Pick<Dish, 'sold' | 'sv'>): number {
  const text = String(dish.sold ?? '')
    .replace(/,/g, '')
    .trim()
  if (text) {
    const wan = text.match(/([\d.]+)\s*万/)
    if (wan) return (Number(wan[1]) || 0) * 10000
    const match = text.match(/\d+(?:\.\d+)?/)
    if (match) return Number(match[0])
  }
  return Number(dish.sv) || 0
}

/** 图鉴排序：有图优先，再按月售降序；月售键一次算好，避免每两两比较都重新解析脏字符串。 */
export function rankDishes(dishes: Dish[]): Dish[] {
  return dishes
    .map((dish) => ({ dish, hasImg: dish.img ? 1 : 0, sold: soldValue(dish) }))
    .sort((a, b) => b.hasImg - a.hasImg || b.sold - a.sold)
    .map((entry) => entry.dish)
}

/** 图鉴去重：菜名+图 URL 相同视为重复，保留排序后先出现的一条。 */
export function dedupeDishes(dishes: Dish[]): Dish[] {
  const seen = new Set<string>()
  return dishes.filter((dish) => {
    const key = dish.n + '|' + (dish.img || '')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export type DishFilterKey = 'img' | 'sig' | 'ai'
export type DishFilterOptions = Partial<Record<DishFilterKey, boolean>>

/** 图鉴多选筛选：开启的开关之间是「且」关系，没开的开关不参与过滤；不改原数组。 */
export function applyDishFilters(dishes: Dish[], options: DishFilterOptions): Dish[] {
  const needImg = Boolean(options.img)
  const needSig = Boolean(options.sig)
  const needAi = Boolean(options.ai)
  if (!needImg && !needSig && !needAi) return dishes
  return dishes.filter((dish) => {
    if (needImg && !dish.img) return false
    if (needSig && !dish.sig) return false
    if (needAi && !dish.ai) return false
    return true
  })
}

import { scopedStorageKey } from './personalScope'

export const WISHLIST_KEY = 'xycg_food_wishlist_v1'
export const WISHLIST_MAX = 20

/** 口碑「好评优先」排序：好评率降序，打平再看评价条数；不改原数组。 */
export function sortShopsByRating(shops: Shop[]): Shop[] {
  return [...shops].sort((a, b) => (b.goodPct || 0) - (a.goodPct || 0) || (b.revN || 0) - (a.revN || 0))
}

function isWishId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

/** 想吃清单读取：坏 JSON、非整数 id 一律丢掉，最多留 20 个。storage 参数留给测试注入。 */
export function loadWishlist(storage?: Pick<Storage, 'getItem'>): number[] {
  try {
    const store = storage ?? globalThis.localStorage
    const raw = store.getItem(scopedStorageKey(WISHLIST_KEY))
    const list: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(list)) return []
    return list.filter(isWishId).slice(0, WISHLIST_MAX)
  } catch {
    return []
  }
}

/** 想吃清单写入：超出上限截断；写不进去就算了，不影响内存里的状态。 */
export function saveWishlist(ids: number[], storage?: Pick<Storage, 'setItem'>): void {
  try {
    const store = storage ?? globalThis.localStorage
    store.setItem(scopedStorageKey(WISHLIST_KEY), JSON.stringify(ids.slice(0, WISHLIST_MAX)))
  } catch {
    // ignore
  }
}

/** 清单修剪：菜单数据里已经找不到的菜（被删）直接剔除，返回新数组。 */
export function pruneWishlist(ids: number[], dishes: Dish[]): number[] {
  const known = new Set(dishes.map((dish) => Number(dish.i)))
  return ids.filter((id) => known.has(id))
}
