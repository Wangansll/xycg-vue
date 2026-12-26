import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { CampusData, CareerData, FoodData, FoodStats, KbItem } from '../types/site'
import { kbSearchText } from '../lib/kbDocs'

interface SitePayload {
  campus: CampusData | null
  kb: KbItem[]
  career: CareerData | null
  food: FoodData | null
}

const EMPTY: SitePayload = { campus: null, kb: [], career: null, food: null }
type SiteSource = 'campus' | 'kb' | 'career' | 'food'

export const useSiteStore = defineStore('site', () => {
  const campus = ref<CampusData | null>(null)
  const kb = ref<KbItem[]>([])
  const career = ref<CareerData | null>(null)
  const food = ref<FoodData | null>(null)
  const loading = ref(false)
  const loaded = ref(false)
  const errors = ref<string[]>([])
  const error = computed(() => errors.value.join('；'))
  const sourceReady = ref<Record<SiteSource, boolean>>({
    campus: false,
    kb: false,
    career: false,
    food: false,
  })

  const docs = computed(() => kb.value.filter((item) => item.line === 'docs'))
  const opportunities = computed(() => career.value?.opp ?? [])
  const dishes = computed(() => food.value?.dishes ?? [])
  const shops = computed(() => food.value?.shops ?? [])
  const foodStats = computed<FoodStats>(() => {
    const source = food.value?.stats ?? {}
    const allDishes = dishes.value
    const allShops = shops.value
    const reviews = allShops.flatMap((shop) => shop.reviews ?? [])
    let revGood = 0
    let revMid = 0
    let revBad = 0
    let revRec = 0
    for (const review of reviews) {
      if (review.t === '好评') revGood += 1
      else if (review.t === '中评') revMid += 1
      else if (review.t === '差评') revBad += 1
      if (review.rec) revRec += 1
    }
    return {
      ...source,
      dishes: allDishes.length,
      shops: allShops.length,
      insideShops: allShops.filter((shop) => shop.inside).length,
      outShops: allShops.filter((shop) => !shop.inside).length,
      reviews: reviews.length,
      revGood,
      revMid,
      revBad,
      revRec,
      odd: reviews.length - revGood - revMid - revBad,
      withImg: allDishes.filter((dish) => Boolean(dish.img)).length,
      aiImg: allDishes.filter((dish) => Boolean(dish.ai)).length,
    }
  })
  const shopsWithReviews = computed(() =>
    shops.value.filter((shop) => (shop.reviews || []).length).sort((a, b) => (b.revN || 0) - (a.revN || 0)),
  )

  const ready = computed(() => loaded.value && !error.value)
  const snapshotDate = computed(() => {
    if (!sourceReady.value.food) return ''
    const source = food.value?.source
    if (source?.d) return source.d
    const ts = Number(food.value?.ts)
    if (!ts) return ''
    return new Date(ts).toISOString().slice(0, 10)
  })

  const statOrNull = (value: number, source: SiteSource): number | null =>
    sourceReady.value[source] ? value : null
  const kbCount = computed(() => statOrNull(kb.value.length, 'kb'))
  const docsCount = computed(() => statOrNull(docs.value.length, 'kb'))
  const categoryCount = computed(() =>
    statOrNull(new Set(kb.value.map((item) => item.line).filter(Boolean)).size, 'kb'),
  )
  const opportunityCount = computed(() => statOrNull(opportunities.value.length, 'career'))
  const dishCount = computed(() => statOrNull(dishes.value.length, 'food'))
  const shopCount = computed(() => statOrNull(shops.value.length, 'food'))
  const reviewCount = computed(() => statOrNull(foodStats.value.reviews ?? 0, 'food'))
  const zoneCount = computed(() => statOrNull(campus.value?.zones?.length ?? 0, 'campus'))
  const canteenCount = computed(() => statOrNull(campus.value?.canteens?.length ?? 0, 'campus'))
  const stallCount = computed(() =>
    statOrNull(
      (campus.value?.canteens ?? []).reduce(
        (total, canteen) => total + (Number(canteen.n) || canteen.stalls?.length || 0),
        0,
      ),
      'campus',
    ),
  )

  function findKb(id: string | number): KbItem | undefined {
    return kb.value.find((item) => String(item.id) === String(id))
  }

  function findOpportunity(id: string | number) {
    return opportunities.value.find((item) => String(item.id) === String(id))
  }

  function search(query: string): KbItem[] {
    const value = String(query || '').trim()
    if (!value) return []
    const terms = value.split(/[\s,，、]+/).filter(Boolean)
    const scored: { item: KbItem; score: number }[] = []

    for (const item of kb.value) {
      let score = 0
      const title = item.t || ''
      const tags = (item.tags || []).join(' ')
      const questions = (item.q || []).join(' ')
      const body = kbSearchText(item)
      for (const term of terms) {
        if (title.includes(term)) score += 12
        if (tags.includes(term)) score += 6
        if (questions.includes(term)) score += 8
        if (body.includes(term)) score += 3
      }
      if (score > 0) scored.push({ item, score })
    }

    return scored.sort((a, b) => b.score - a.score).map((entry) => entry.item)
  }

  async function load(): Promise<SitePayload> {
    if (loading.value) return EMPTY
    if (loaded.value) return { campus: campus.value, kb: kb.value, career: career.value, food: food.value }

    loading.value = true
    errors.value = []
    sourceReady.value = { campus: false, kb: false, career: false, food: false }
    const base = import.meta.env.BASE_URL || '/'

    async function readJson<T>(source: SiteSource, file: string): Promise<T> {
      const url = `${base}data/${file}.json`
      let lastError: unknown
      // 一级：正常请求并允许浏览器按 ETag 复验缓存；二级：网络抖动/5xx 时短暂等待后重试一次。
      // 仍失败则交给 Promise.allSettled 做源级降级，不因单个数据源拖垮整页。
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await fetch(url, { cache: 'no-cache' })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase()
          if (contentType.includes('text/html')) throw new Error('返回了 HTML，不是 JSON')
          const data = (await response.json()) as T
          sourceReady.value[source] = true
          return data
        } catch (error) {
          lastError = error
          if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 160))
        }
      }
      throw lastError
    }

    try {
      const [campusResult, kbResult, careerResult, foodResult] = await Promise.allSettled([
        readJson<CampusData>('campus', 'campus'),
        readJson<KbItem[]>('kb', 'kb'),
        readJson<CareerData>('career', 'career'),
        readJson<FoodData>('food', 'food'),
      ] as const)
      const failures: string[] = []
      const fail = (source: SiteSource, reason: unknown): void => {
        const detail = reason instanceof Error ? reason.message : '加载失败'
        failures.push(`${source}.json: ${detail}`)
      }

      if (campusResult.status === 'fulfilled') campus.value = campusResult.value
      else fail('campus', campusResult.reason)

      if (kbResult.status === 'fulfilled' && Array.isArray(kbResult.value)) kb.value = kbResult.value
      else {
        kb.value = []
        if (kbResult.status === 'rejected') fail('kb', kbResult.reason)
      }

      if (careerResult.status === 'fulfilled') career.value = careerResult.value
      else fail('career', careerResult.reason)

      if (foodResult.status === 'fulfilled') food.value = foodResult.value
      else fail('food', foodResult.reason)

      errors.value = failures
      loaded.value = failures.length === 0
      if (failures.length) console.error('[xycg] 数据加载失败', failures)
      if (failures.length === 4) {
        throw new Error(`所有数据源加载失败：${failures.join('；')}`)
      }
      return { campus: campus.value, kb: kb.value, career: career.value, food: food.value }
    } finally {
      loading.value = false
    }
  }

  return {
    campus,
    kb,
    career,
    food,
    loading,
    loaded,
    errors,
    error,
    sourceReady,
    docs,
    opportunities,
    dishes,
    shops,
    foodStats,
    shopsWithReviews,
    ready,
    snapshotDate,
    kbCount,
    docsCount,
    categoryCount,
    opportunityCount,
    dishCount,
    shopCount,
    reviewCount,
    zoneCount,
    canteenCount,
    stallCount,
    findKb,
    findOpportunity,
    search,
    load,
  }
})
