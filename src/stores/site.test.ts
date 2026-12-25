import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { CampusData, CareerData, Dish, FoodData, KbItem } from '../types/site'
import { useSiteStore } from './site'

const campus: CampusData = {
  zones: [{ k: 'a', name: 'A 区', items: [] }],
  canteens: [
    { zone: 'A 区', name: '一食堂', n: 3, stalls: [] },
    { zone: 'A 区', name: '二食堂', n: 2, stalls: [] },
  ],
  shuttle: {},
  bike: {},
  phones: [],
  hotlines: [],
  timetable: [],
  library: {},
  buildings: [],
}

const kb: KbItem[] = [
  { id: 'k1', cat: 'c', line: 'docs', t: '办事', c: '正文', tags: [], q: [] },
  { id: 'k2', cat: 'c', line: 'school', t: '学校', c: '正文', tags: [], q: [] },
  { id: 'k3', cat: 'c', line: 'campus', t: '校园', c: '正文', tags: [], q: [] },
]

const career: CareerData = {
  opp: [
    { id: 'o1', kind: 'job', title: '岗位一', org: '公司', dirs: [] },
    { id: 'o2', kind: 'intern', title: '岗位二', org: '公司', dirs: [] },
  ],
  kinds: [],
  steps: [],
  prep: [],
}

const dishes: Dish[] = [
  {
    i: 0,
    n: '菜 A',
    shop: 0,
    shopName: '店 A',
    zone: '一食堂',
    inside: true,
    cat: '主食',
    sold: '月售300',
    sv: 300,
    img: 'a.jpg',
    sig: false,
    ai: false,
  },
  {
    i: 1,
    n: '菜 B',
    shop: 0,
    shopName: '店 A',
    zone: '一食堂',
    inside: true,
    cat: '主食',
    sold: '月售90',
    sv: 90,
    img: '',
    sig: false,
    ai: true,
  },
]

const food: FoodData = {
  stats: {},
  cats: [{ k: '主食', n: 2 }],
  shops: [
    {
      i: 0,
      name: '店 A',
      inside: true,
      zone: '一食堂',
      kind: '米饭',
      reviews: [{ t: '好评' }, { t: '差评' }],
    },
  ],
  dishes,
}

const payloads: Record<string, unknown> = {
  'campus.json': campus,
  'kb.json': kb,
  'career.json': career,
  'food.json': food,
}

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('site store', () => {
  it('derives every count from the loaded arrays', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const file = Object.keys(payloads).find((key) => String(input).endsWith(key))
        return file ? response(payloads[file]) : response({}, 404)
      }),
    )

    const store = useSiteStore()
    await store.load()

    expect(store.error).toBe('')
    expect(store.kbCount).toBe(3)
    expect(store.docsCount).toBe(1)
    expect(store.categoryCount).toBe(3)
    expect(store.opportunityCount).toBe(2)
    expect(store.dishCount).toBe(2)
    expect(store.shopCount).toBe(1)
    expect(store.reviewCount).toBe(2)
    expect(store.zoneCount).toBe(1)
    expect(store.canteenCount).toBe(2)
    expect(store.stallCount).toBe(5)
    expect(store.foodStats).toMatchObject({ dishes: 2, shops: 1, reviews: 2, withImg: 1, aiImg: 1 })
  })

  it('keeps failures from all four sources instead of overwriting them', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down')
      }),
    )

    const store = useSiteStore()
    await expect(store.load()).rejects.toThrow('所有数据源加载失败')

    expect(store.errors).toHaveLength(4)
    expect(store.loaded).toBe(false)
    expect(store.error).toContain('campus.json')
    expect(store.error).toContain('kb.json')
    expect(store.error).toContain('career.json')
    expect(store.error).toContain('food.json')
    expect(store.kbCount).toBeNull()
    expect(store.dishCount).toBeNull()
    expect(store.ready).toBe(false)
  })

  it('allows retrying after a failed load', async () => {
    let down = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (down) throw new Error('network down')
        const file = Object.keys(payloads).find((key) => String(input).endsWith(key))
        return file ? response(payloads[file]) : response({}, 404)
      }),
    )

    const store = useSiteStore()
    await expect(store.load()).rejects.toThrow('所有数据源加载失败')
    expect(store.loaded).toBe(false)

    down = false
    await store.load()

    expect(store.loaded).toBe(true)
    expect(store.error).toBe('')
    expect(store.kbCount).toBe(3)
    expect(store.dishCount).toBe(2)
  })

  it('degrades only the failed source', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('kb.json')) return response({}, 404)
        const file = Object.keys(payloads).find((key) => String(input).endsWith(key))
        return file ? response(payloads[file]) : response({}, 404)
      }),
    )

    const store = useSiteStore()
    await store.load()

    expect(store.errors).toEqual(['kb.json: HTTP 404'])
    expect(store.kbCount).toBeNull()
    expect(store.docsCount).toBeNull()
    expect(store.opportunityCount).toBe(2)
    expect(store.dishCount).toBe(2)
    expect(store.sourceReady.food).toBe(true)
    expect(store.ready).toBe(false)
  })
})
