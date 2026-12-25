import { describe, expect, it } from 'vitest'
import {
  controversialShops,
  jitter,
  leaderboardShops,
  parseDistance,
  parseMinPrice,
  recommendDishes,
  relaxHint,
} from './foodRecommend'
import type { Dish, Shop } from '../types/site'

function shop(patch: Partial<Shop> = {}): Shop {
  return {
    i: 1,
    name: '测试档口',
    inside: true,
    zone: '一食堂',
    kind: '米饭快餐',
    minp: '10',
    dist: '300m',
    reviews: [],
    revN: 12,
    goodPct: 90,
    ...patch,
  }
}

function dish(patch: Partial<Dish> = {}): Dish {
  return {
    i: 1,
    n: '测试菜',
    shop: 1,
    shopName: '测试档口',
    zone: '一食堂',
    inside: true,
    cat: '主食',
    img: '',
    sig: false,
    ai: false,
    ...patch,
  }
}

describe('parseMinPrice / parseDistance', () => {
  it('把空串和 0 视为未标注，而不是 0 元', () => {
    expect(parseMinPrice(shop({ minp: '' }))).toBeNull()
    expect(parseMinPrice(shop({ minp: '0' }))).toBeNull()
    expect(parseMinPrice(shop({ minp: undefined }))).toBeNull()
    expect(parseMinPrice(shop({ minp: '12' }))).toBe(12)
  })

  it('距离兼容米和公里，解析失败返回 null', () => {
    expect(parseDistance(shop({ dist: '416m' }))).toBe(416)
    expect(parseDistance(shop({ dist: '1.2km' }))).toBe(1200)
    expect(parseDistance(shop({ dist: '' }))).toBeNull()
    expect(parseDistance(shop({ dist: '很近' }))).toBeNull()
  })
})

describe('recommendDishes', () => {
  it('预算内只出起送价不超预算的店', () => {
    const shops = [shop({ i: 1, minp: '8' }), shop({ i: 2, name: '贵档口', minp: '20' })]
    const dishes = [
      dish({ i: 1, shop: 1, shopName: '测试档口' }),
      dish({ i: 2, shop: 2, shopName: '贵档口', n: '贵菜' }),
    ]
    const picks = recommendDishes(dishes, shops, { budget: '10' })
    expect(picks).toHaveLength(1)
    expect(picks[0].dish.shop).toBe(1)
  })

  it('预算有限时起送价未标注的菜先不出，只有没有别的结果才兜底', () => {
    const shops = [shop({ i: 1, minp: '' })]
    const dishes = [dish({ i: 1, shop: 1 })]
    expect(recommendDishes(dishes, shops, { budget: '10' })).toHaveLength(1)
    expect(recommendDishes(dishes, shops, { budget: '10' })[0].reasons.join('|')).not.toContain('起送')
  })

  it('同一家店最多推荐 2 道，避免整屏都是同一档口', () => {
    const shops = [shop({ i: 1 })]
    const dishes = [1, 2, 3, 4, 5].map((i) => dish({ i, shop: 1, n: `菜${i}` }))
    const picks = recommendDishes(dishes, shops, { budget: 'all', limit: 5 })
    expect(picks).toHaveLength(2)
    expect(new Set(picks.map((pick) => pick.dish.shop))).toEqual(new Set([1]))
  })

  it('只看招牌菜时不会混入普通菜', () => {
    const shops = [shop({ i: 1 })]
    const dishes = [dish({ i: 1, sig: false, n: '普通菜' }), dish({ i: 2, sig: true, n: '招牌菜' })]
    const picks = recommendDishes(dishes, shops, { budget: 'all', wantSignature: true })
    expect(picks.map((pick) => pick.dish.n)).toEqual(['招牌菜'])
  })

  it('锁定店铺后只从该店出菜', () => {
    const shops = [shop({ i: 1 }), shop({ i: 2, name: '另一家' })]
    const dishes = [dish({ i: 1, shop: 1 }), dish({ i: 2, shop: 2, shopName: '另一家', n: '另一道菜' })]
    const picks = recommendDishes(dishes, shops, { budget: 'all', lockShop: 2 })
    expect(picks.every((pick) => pick.dish.shop === 2)).toBe(true)
  })

  it('同一 seed 结果稳定，换 seed 只打散并列项', () => {
    const shops = [shop({ i: 1 })]
    const dishes = [1, 2, 3].map((i) => dish({ i, shop: 1, n: `菜${i}` }))
    const first = recommendDishes(dishes, shops, { budget: 'all', limit: 2, seed: 3 })
    const again = recommendDishes(dishes, shops, { budget: 'all', limit: 2, seed: 3 })
    expect(first.map((pick) => pick.dish.i)).toEqual(again.map((pick) => pick.dish.i))
    expect(jitter(1, 1)).not.toBe(jitter(1, 2))
  })

  it('分类筛选命中时理由里带品类与 fame 信息', () => {
    const shops = [shop({ i: 1, goodPct: 88, revN: 40 })]
    const dishes = [dish({ i: 1, cat: '主食', sig: true, img: 'img/dish/a.jpg' })]
    const [pick] = recommendDishes(dishes, shops, { budget: 'all', cat: '主食' })
    expect(pick.reasons.join('|')).toContain('好评 88%')
    expect(pick.reasons).toContain('招牌菜')
  })

  it('条件过苛时给出可执行的放宽建议', () => {
    expect(relaxHint({ cat: '烤串' })).toContain('烤串')
    expect(relaxHint({ wantSignature: true })).toContain('招牌菜')
    expect(relaxHint({ lockShop: 9 })).toContain('换一家')
  })
})

describe('leaderboardShops', () => {
  it('样本量小的满分店不能压过样本多的高分店', () => {
    const shops = [shop({ i: 1, goodPct: 100, revN: 3 }), shop({ i: 2, goodPct: 92, revN: 200 })]
    const board = leaderboardShops(shops, 8)
    expect(board[0].shop.i).toBe(2)
    expect(board.find((entry) => entry.shop.i === 1)?.lowSample).toBe(true)
  })

  it('没有评价的店不进入榜单', () => {
    expect(leaderboardShops([shop({ revN: 0 })])).toHaveLength(0)
  })
})

describe('controversialShops', () => {
  it('差评样本足够且占比高才标记争议', () => {
    const shops = [
      shop({ i: 1, goodPct: 60, revN: 10, rc: { good: 3, mid: 2, bad: 3 } }),
      shop({ i: 2, goodPct: 95, revN: 20, rc: { good: 19, mid: 1, bad: 0 } }),
      shop({ i: 3, goodPct: 70, revN: 3, rc: { good: 2, mid: 0, bad: 1 } }),
    ]
    const rows = controversialShops(shops)
    expect(rows.map((row) => row.shop.i)).toEqual([1])
    expect(rows[0].reason).toContain('差评 3 条')
  })
})
