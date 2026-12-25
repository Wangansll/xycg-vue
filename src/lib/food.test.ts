import { describe, expect, it } from 'vitest'
import {
  applyDishFilters,
  dedupeDishes,
  loadWishlist,
  pruneWishlist,
  rankDishes,
  saveWishlist,
  soldValue,
  sortShopsByRating,
  WISHLIST_MAX,
} from './food'
import type { Dish, Shop } from '../types/site'

function dish(partial: Partial<Dish> & Pick<Dish, 'i' | 'n'>): Dish {
  return {
    shop: 0,
    shopName: '店',
    zone: '区',
    inside: true,
    cat: '面食',
    img: '',
    sig: false,
    ai: false,
    ...partial,
  }
}

function shop(partial: Partial<Shop> & Pick<Shop, 'i' | 'name'>): Shop {
  return {
    inside: true,
    zone: '区',
    kind: '食堂',
    reviews: [],
    ...partial,
  }
}

describe('soldValue', () => {
  it('compares dirty sold strings by numeric value', () => {
    expect(soldValue({ sold: '月售300' })).toBe(300)
    expect(soldValue({ sold: '月售90' })).toBe(90)
  })

  it('supports plus signs, commas, and 万 units', () => {
    expect(soldValue({ sold: '月售 1,200+' })).toBe(1200)
    expect(soldValue({ sold: '月售1.2万' })).toBe(12000)
  })

  it('falls back to numeric sv and zero', () => {
    expect(soldValue({ sold: '', sv: 42 })).toBe(42)
    expect(soldValue({ sold: '', sv: 0 })).toBe(0)
    expect(soldValue({})).toBe(0)
  })
})

describe('rankDishes', () => {
  it('puts dishes with images first, then sorts by sold value descending', () => {
    const a = dish({ i: 1, n: '无图低销', sold: '月售10' })
    const b = dish({ i: 2, n: '无图高销', sold: '月售50' })
    const c = dish({ i: 3, n: '有图低销', img: 'a.jpg', sold: '月售10' })
    expect(rankDishes([a, b, c]).map((item) => item.i)).toEqual([3, 2, 1])
  })

  it('keeps original order for equal keys (stable sort)', () => {
    const x = dish({ i: 1, n: '甲', sold: '月售30' })
    const y = dish({ i: 2, n: '乙', sold: '月售30' })
    expect(rankDishes([x, y]).map((item) => item.i)).toEqual([1, 2])
  })
})

describe('dedupeDishes', () => {
  it('drops dishes with the same name and image, keeping the first', () => {
    const a = dish({ i: 1, n: '螺蛳粉', img: 'x.jpg' })
    const b = dish({ i: 2, n: '螺蛳粉', img: 'x.jpg' })
    const c = dish({ i: 3, n: '螺蛳粉', img: 'y.jpg' })
    const d = dish({ i: 4, n: '螺蛳粉' })
    expect(dedupeDishes([a, b, c, d]).map((item) => item.i)).toEqual([1, 3, 4])
  })
})

describe('applyDishFilters', () => {
  const list = [
    dish({ i: 1, n: '普通菜' }),
    dish({ i: 2, n: '有图菜', img: 'a.jpg' }),
    dish({ i: 3, n: '招牌菜', sig: true }),
    dish({ i: 4, n: 'AI图菜', img: 'b.jpg', ai: true }),
    dish({ i: 5, n: '招牌有图', img: 'c.jpg', sig: true }),
  ]

  it('keeps the list untouched when no toggle is on', () => {
    expect(applyDishFilters(list, {})).toBe(list)
    expect(applyDishFilters(list, { img: false, sig: false, ai: false })).toBe(list)
  })

  it('filters by a single toggle', () => {
    expect(applyDishFilters(list, { img: true }).map((item) => item.i)).toEqual([2, 4, 5])
    expect(applyDishFilters(list, { sig: true }).map((item) => item.i)).toEqual([3, 5])
    expect(applyDishFilters(list, { ai: true }).map((item) => item.i)).toEqual([4])
  })

  it('combines toggles with AND semantics', () => {
    expect(applyDishFilters(list, { img: true, sig: true }).map((item) => item.i)).toEqual([5])
    expect(applyDishFilters(list, { img: true, ai: true }).map((item) => item.i)).toEqual([4])
    expect(applyDishFilters(list, { img: true, sig: true, ai: true })).toEqual([])
  })

  it('does not mutate the original array', () => {
    applyDishFilters(list, { img: true })
    expect(list.length).toBe(5)
  })
})

describe('sortShopsByRating', () => {
  it('sorts by goodPct desc, then by revN desc for ties', () => {
    const a = shop({ i: 1, name: '低好评', goodPct: 60, revN: 99 })
    const b = shop({ i: 2, name: '高好评少评', goodPct: 95, revN: 3 })
    const c = shop({ i: 3, name: '高好评多评', goodPct: 95, revN: 40 })
    const d = shop({ i: 4, name: '没数据的', goodPct: undefined, revN: undefined })
    expect(sortShopsByRating([a, b, c, d]).map((item) => item.i)).toEqual([3, 2, 1, 4])
  })

  it('does not mutate the original array', () => {
    const a = shop({ i: 1, name: '甲', goodPct: 50 })
    const b = shop({ i: 2, name: '乙', goodPct: 90 })
    const list = [a, b]
    sortShopsByRating(list)
    expect(list.map((item) => item.i)).toEqual([1, 2])
  })
})

describe('wishlist helpers', () => {
  it('filters dirty ids and caps the list when loading', () => {
    const raw = JSON.stringify([1, '2', 3.5, null, 5, ...Array.from({ length: 30 }, (_, i) => i)])
    const store = { getItem: () => raw }
    const ids = loadWishlist(store)
    expect(ids[0]).toBe(1)
    expect(ids).not.toContain(3.5)
    expect(ids.length).toBeLessThanOrEqual(WISHLIST_MAX)
  })

  it('returns an empty list for bad JSON and missing entries', () => {
    expect(loadWishlist({ getItem: () => '{oops' })).toEqual([])
    expect(loadWishlist({ getItem: () => '"not-an-array"' })).toEqual([])
    expect(loadWishlist({ getItem: () => null })).toEqual([])
  })

  it('truncates to the cap and survives a failing storage', () => {
    const seen: string[] = []
    saveWishlist(
      Array.from({ length: 30 }, (_, i) => i),
      {
        setItem: (key: string, value: string) => {
          seen.push(key)
          expect(JSON.parse(value).length).toBe(WISHLIST_MAX)
        },
      },
    )
    expect(seen.length).toBe(1)
    expect(() =>
      saveWishlist([1, 2], {
        setItem: () => {
          throw new Error('quota')
        },
      }),
    ).not.toThrow()
  })

  it('prunes ids missing from the menu data', () => {
    const dishes = [dish({ i: 1, n: '螺蛳粉' }), dish({ i: 3, n: '烤冷面' })]
    expect(pruneWishlist([1, 2, 3, 99], dishes)).toEqual([1, 3])
  })
})
