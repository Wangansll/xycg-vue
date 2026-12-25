import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useDetailStore } from './detail'
import { useSiteStore } from './site'
import type { Dish, FoodData } from '../types/site'

function makeDish(i: number, n: string): Dish {
  return {
    i,
    n,
    shop: 0,
    shopName: '',
    zone: '',
    inside: true,
    cat: '',
    sold: '',
    sv: 0,
    img: '',
    sig: false,
    desc: '',
    ai: false,
  }
}

describe('detail store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('looks up a dish by dish.i, not by array position', () => {
    const site = useSiteStore()
    site.food = {
      dishes: [makeDish(8, '数组第一项'), makeDish(3, '目标是 3 号菜')],
    } as unknown as FoodData

    const detail = useDetailStore()

    detail.openDish(0)
    expect(detail.state).toBeNull()

    detail.openDish(3)
    expect(detail.state?.kind).toBe('dish')
    if (detail.state?.kind === 'dish') {
      expect(detail.state.item.n).toBe('目标是 3 号菜')
    }
  })
})
