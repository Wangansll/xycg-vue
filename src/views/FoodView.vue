<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useSiteStore } from '../stores/site'
import { useDetailStore } from '../stores/detail'
import { useUiStore } from '../stores/ui'
import { placeholder, reviewTagClass } from '../lib/presentation'
import { personalScopeId, readScopedItem, removeScopedItem, writeScopedItem } from '../lib/personalScope'
import {
  applyDishFilters,
  dedupeDishes,
  loadWishlist,
  pruneWishlist,
  rankDishes,
  saveWishlist,
  sortShopsByRating,
  WISHLIST_MAX,
} from '../lib/food'
import type { DishFilterKey } from '../lib/food'
import type { Dish, FoodData } from '../types/site'
import PageHead from '../components/PageHead.vue'
import DishCard from '../components/DishCard.vue'
import SearchIcon from '../components/SearchIcon.vue'
import FoodToday from '../components/food/FoodToday.vue'

type Plan = { cat: string; dish: Dish; main: string }
type TabKey = 'today' | 'atlas' | 'spin' | 'voice'
type WheelSegment = { key: string; label: string; main: string }
type SpinRecord = { n: string; cat: string; shopName: string; zone: string; ts: number }

const SPIN_HISTORY_KEY = 'xycg_food_spin_history_v1'
const SPIN_HISTORY_MAX = 10

const site = useSiteStore()
const detail = useDetailStore()
const ui = useUiStore()
const tab = ref<TabKey>('atlas')
const cat = ref('')
const filters = ref<Record<DishFilterKey, boolean>>({ img: false, sig: false, ai: false })
const query = ref('')
const debouncedQuery = ref('')
let queryTimer = 0
const shown = ref(40)
const shownShops = ref(12)
const spun = ref<Plan | null>(null)
const spinning = ref(false)
const rotation = ref(0)
const transition = ref(false)
const wheel = ref<HTMLCanvasElement | null>(null)
const spinHistory = ref<SpinRecord[]>(loadSpinHistory())
const wishlist = ref<number[]>(loadWishlist())
watch(personalScopeId, () => {
  spinHistory.value = loadSpinHistory()
  wishlist.value = loadWishlist()
})
const shopSort = ref<'default' | 'good'>('default')

const emptyFood: FoodData = { stats: {}, cats: [], shops: [], dishes: [] }
const data = computed(() => site.food ?? emptyFood)
const ready = computed(() => site.sourceReady.food)
const stats = computed(() => site.foodStats)
const cats = computed(() => (data.value.cats || []).filter((item) => item.n > 0))
const wheelSegments = computed<WheelSegment[]>(() =>
  cats.value.map((item) => ({
    key: item.k,
    label: item.k,
    main: mainFor(item.k),
  })),
)
const wheelLabels = computed(() => wheelSegments.value.map((segment) => segment.label).join('、'))

// 排序+去重只依赖菜单数据：数据不变就不重算；筛选（cat/query/开关）只做 O(n) 过滤且保序。
const ranked = computed(() => dedupeDishes(rankDishes(data.value.dishes || [])))
const filtered = computed(() => {
  const value = debouncedQuery.value
  const base = applyDishFilters(ranked.value, {
    img: filters.value.img,
    sig: filters.value.sig,
    ai: filters.value.ai,
  })
  return base.filter((dish) => {
    if (cat.value && dish.cat !== cat.value) return false
    if (!value) return true
    return (
      String(dish.n).includes(value) ||
      String(dish.shopName).includes(value) ||
      String(dish.zone).includes(value)
    )
  })
})
const hasFilter = computed(() => filters.value.img || filters.value.sig || filters.value.ai)
const visible = computed(() => filtered.value.slice(0, shown.value))
const shops = computed(() => site.shopsWithReviews)
const sortedShops = computed(() => (shopSort.value === 'good' ? sortShopsByRating(shops.value) : shops.value))
const visibleShops = computed(() => sortedShops.value.slice(0, shownShops.value))

const dishById = computed(() => {
  const map = new Map<number, Dish>()
  for (const dish of data.value.dishes || []) map.set(Number(dish.i), dish)
  return map
})
const wishlistDishes = computed(() =>
  wishlist.value.map((id) => dishById.value.get(id)).filter((item): item is Dish => Boolean(item)),
)
const wishGroups = computed(() => {
  const groups = new Map<string, Dish[]>()
  for (const dish of wishlistDishes.value) {
    const list = groups.get(dish.shopName)
    if (list) list.push(dish)
    else groups.set(dish.shopName, [dish])
  }
  return Array.from(groups, ([shopName, items]) => ({ shopName, items }))
})

const resultArt = computed(() => placeholder(spun.value ? spun.value.dish.n : '?'))
const resultMain = computed(() => (spun.value ? spun.value.main : ''))

function selectCat(key: string): void {
  cat.value = key
  shown.value = 40
}

function toggleFilter(key: DishFilterKey): void {
  filters.value = { ...filters.value, [key]: !filters.value[key] }
  shown.value = 40
}

function setTab(value: TabKey): void {
  tab.value = value
}

function more(): void {
  shown.value += 40
}

function moreShops(): void {
  shownShops.value += 12
}

function setShopSort(value: 'default' | 'good'): void {
  if (shopSort.value === value) return
  shopSort.value = value
  shownShops.value = 12
}

function toggleWish(id: number): void {
  const index = wishlist.value.indexOf(id)
  if (index >= 0) {
    wishlist.value = wishlist.value.filter((item) => item !== id)
    saveWishlist(wishlist.value)
    ui.showToast('已移出想吃清单')
    return
  }
  if (wishlist.value.length >= WISHLIST_MAX) {
    ui.showToast(`想吃清单满啦（最多 ${WISHLIST_MAX} 道），先移出去一道吧`)
    return
  }
  wishlist.value = [...wishlist.value, id]
  saveWishlist(wishlist.value)
  ui.showToast('已加入想吃清单')
}

function clearWishlist(): void {
  if (!wishlist.value.length) return
  wishlist.value = []
  saveWishlist(wishlist.value)
  ui.showToast('想吃清单清空了')
}

// 菜品被下架/删除时，把清单里找不到的 id 剔除掉并重新持久化
watch(
  () => data.value.dishes,
  () => {
    const pruned = pruneWishlist(wishlist.value, data.value.dishes || [])
    if (pruned.length !== wishlist.value.length) {
      wishlist.value = pruned
      saveWishlist(pruned)
    }
  },
)

function isSpinRecord(value: unknown): value is SpinRecord {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.n === 'string' &&
    typeof item.cat === 'string' &&
    typeof item.shopName === 'string' &&
    typeof item.zone === 'string' &&
    typeof item.ts === 'number'
  )
}

function loadSpinHistory(): SpinRecord[] {
  try {
    const raw = readScopedItem(SPIN_HISTORY_KEY)
    const list: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter(isSpinRecord).slice(0, SPIN_HISTORY_MAX) : []
  } catch {
    return []
  }
}

function saveSpinRecord(record: SpinRecord): void {
  const last = spinHistory.value[0]
  // 菜品连续重复（同名同店）就不重复记录
  if (last && last.n === record.n && last.shopName === record.shopName && last.zone === record.zone) {
    return
  }
  spinHistory.value = [record, ...spinHistory.value].slice(0, SPIN_HISTORY_MAX)
  writeScopedItem(SPIN_HISTORY_KEY, JSON.stringify(spinHistory.value))
}

function clearSpinHistory(): void {
  spinHistory.value = []
  removeScopedItem(SPIN_HISTORY_KEY)
}

function openSpinRecord(record: SpinRecord): void {
  const dish = (data.value.dishes || []).find(
    (item) => item.n === record.n && item.shopName === record.shopName && item.zone === record.zone,
  )
  if (dish) detail.openDish(Number(dish.i))
}

function mainFor(category: string): string {
  if (category.includes('串')) return '一把烤串'
  if (category.includes('套餐')) return '一份套餐'
  if (category.includes('饮') || category.includes('酒')) return '一杯饮品'
  return '一份'
}

function drawWheel(): void {
  const canvas = wheel.value
  if (!canvas) return
  const context = canvas.getContext('2d')
  if (!context) return
  const segments = wheelSegments.value
  const count = segments.length
  context.clearRect(0, 0, 520, 520)
  if (!count) return
  const segment = (Math.PI * 2) / count
  const colors = ['#123C86', '#1E5BC6', '#E8760C', '#F8A23C']
  const fontSize = count > 4 ? 21 : 27
  for (let index = 0; index < count; index++) {
    context.beginPath()
    context.moveTo(260, 260)
    context.arc(260, 260, 250, index * segment - Math.PI / 2, (index + 1) * segment - Math.PI / 2)
    context.closePath()
    context.fillStyle = colors[index % colors.length]
    context.fill()
    context.save()
    context.translate(260, 260)
    context.rotate(index * segment + segment / 2 - Math.PI / 2)
    context.fillStyle = '#fff'
    context.font = `bold ${fontSize}px sans-serif`
    context.textAlign = 'right'
    context.fillText(segments[index].label, 228, 8)
    context.restore()
  }
  context.beginPath()
  context.arc(260, 260, 252, 0, Math.PI * 2)
  context.strokeStyle = '#fff'
  context.lineWidth = 10
  context.stroke()
}

function pickDish(category: string): Dish | undefined {
  const pool = (data.value.dishes || []).filter((dish) => dish.cat === category && dish.img)
  const list = pool.length ? pool : (data.value.dishes || []).filter((dish) => dish.cat === category)
  return list[Math.floor(Math.random() * list.length)]
}

function spin(): void {
  const segments = wheelSegments.value
  if (spinning.value || !segments.length) return
  spinning.value = true
  const pick = Math.floor(Math.random() * segments.length)
  const target = 360 * 4 + (360 - (pick * (360 / segments.length) + 360 / segments.length / 2))
  rotation.value = target
  transition.value = true
  window.setTimeout(() => {
    spinning.value = false
    const segment = segments[pick]
    const dish = pickDish(segment.key)
    if (dish) {
      spun.value = {
        cat: segment.label,
        dish,
        main: segment.main,
      }
      saveSpinRecord({
        n: dish.n,
        cat: segment.label,
        shopName: dish.shopName,
        zone: dish.zone,
        ts: Date.now(),
      })
    }
    transition.value = false
    rotation.value = rotation.value % 360
  }, 3500)
}

watch(tab, (value) => {
  if (value === 'spin') void nextTick(drawWheel)
})
watch(query, (value) => {
  window.clearTimeout(queryTimer)
  queryTimer = window.setTimeout(() => {
    debouncedQuery.value = value.trim()
  }, 250)
})
watch(wheelSegments, () => {
  if (tab.value === 'spin') void nextTick(drawWheel)
})
onMounted(() => {
  if (tab.value === 'spin') void nextTick(drawWheel)
})
</script>

<template>
  <PageHead
    crumb="美食鉴赏"
    title="美食鉴赏"
    sub="校内档口与校外商家的菜单快照，评价、好评率取平台原值；AI 生成示意图逐张标注。"
  >
    <template #meta>
      <b>{{ site.dishCount ?? '—' }}</b>条菜单 · {{ site.shopCount ?? '—' }} 家店<br />
      有图 {{ ready ? (stats.withImg ?? 0) : '—' }} 张 · AI 图 {{ ready ? (stats.aiImg ?? 0) : '—' }} 张
    </template>
  </PageHead>

  <div class="container" style="padding-top: 28px">
    <div class="toolbar">
      <div class="seg">
        <button
          v-for="item in [
            { key: 'today', label: '吃什么' },
            { key: 'atlas', label: '图鉴' },
            { key: 'spin', label: '转盘' },
            { key: 'voice', label: '口碑' },
          ]"
          :key="item.key"
          :class="{ on: tab === item.key }"
          @click="setTab(item.key as TabKey)"
        >
          {{ item.label }}
        </button>
      </div>
      <div class="tool-search">
        <SearchIcon />
        <input v-model="query" placeholder="搜菜名 / 店铺 / 食堂" />
      </div>
    </div>

    <div v-if="tab === 'today'">
      <FoodToday />
    </div>

    <div v-else-if="tab === 'atlas'">
      <div class="chips" style="margin-bottom: 14px">
        <span class="chip" :class="{ on: !cat }" @click="selectCat('')">全部</span>
        <span
          v-for="item in cats"
          :key="item.k"
          class="chip"
          :class="{ on: cat === item.k }"
          @click="selectCat(item.k)"
        >
          {{ item.k }} <b style="opacity: 0.55; font-weight: 400">{{ item.n }}</b>
        </span>
      </div>
      <div class="atlas-filters">
        <span class="chip atlas-fchip" :class="{ on: filters.img }" @click="toggleFilter('img')">
          只看有图
        </span>
        <span class="chip atlas-fchip" :class="{ on: filters.sig }" @click="toggleFilter('sig')">
          招牌菜
        </span>
        <span class="chip atlas-fchip" :class="{ on: filters.ai }" @click="toggleFilter('ai')"> AI 图 </span>
        <span class="atlas-count">
          {{ hasFilter ? ranked.length + ' → ' + filtered.length : '共 ' + filtered.length + ' 道' }}
        </span>
      </div>
      <template v-if="filtered.length">
        <div class="dishes">
          <DishCard
            v-for="dish in visible"
            :key="dish.i"
            :dish="dish"
            :wished="wishlist.includes(dish.i)"
            @open="detail.openDish"
            @toggle="toggleWish"
          />
        </div>
        <div v-if="filtered.length > visible.length" style="text-align: center; margin: 28px 0 8px">
          <button class="btn ghost" @click="more">
            看更多（还有 {{ filtered.length - visible.length }} 道）
          </button>
        </div>
      </template>
      <div v-else class="empty">换个词试试</div>
    </div>

    <div v-else-if="tab === 'spin'" class="spin-grid">
      <div>
        <div class="stage">
          <div class="pin"></div>
          <canvas
            ref="wheel"
            width="520"
            height="520"
            :style="{
              transform: `rotate(${rotation}deg)`,
              transition: transition ? 'transform 3.4s cubic-bezier(.15,.9,.1,1)' : 'none',
            }"
          ></canvas>
          <button class="hub" :disabled="!wheelSegments.length" @click="spin">
            <span>{{ spinning ? '转…' : wheelSegments.length ? '开转' : '暂无菜单' }}</span><small
              >摇一道</small
            >
          </button>
        </div>
        <div class="spin-history">
          <div class="spin-history-hd">
            <b>最近转出</b>
            <button v-if="spinHistory.length" class="spin-history-clear" @click="clearSpinHistory">
              清空
            </button>
          </div>
          <div v-if="spinHistory.length" class="spin-history-chips">
            <span
              v-for="(record, index) in spinHistory"
              :key="record.ts + '-' + index"
              class="chip spin-history-chip"
              :title="record.shopName + ' · ' + record.zone"
              @click="openSpinRecord(record)"
            >
              {{ record.n }}
            </span>
          </div>
          <div v-else class="spin-history-empty">转一下就有记录了</div>
        </div>
      </div>
      <div class="spin-result">
        <div v-if="spun" class="res-card">
          <div class="cat">{{ spun.cat }}</div>
          <div class="body">
            <div
              class="ph"
              :style="{ background: `linear-gradient(150deg,${resultArt.c1},${resultArt.c2})` }"
            >
              <img v-if="spun.dish.img" :src="spun.dish.img" :alt="spun.dish.n" />
              <span v-else class="ch">{{ resultArt.ch }}</span>
              <span v-if="spun.dish.ai" class="ai">AI 图</span>
            </div>
            <div style="min-width: 0">
              <h3>{{ spun.dish.n }}</h3>
              <div class="meta">{{ spun.dish.shopName }} · {{ spun.dish.zone }} · {{ resultMain }}</div>
              <div v-if="spun.dish.desc" class="desc">{{ spun.dish.desc }}</div>
              <div class="acts">
                <button class="btn sm" @click="detail.openDish(Number(spun.dish.i))">看详情</button>
                <button class="btn ghost sm" @click="spin">再转一次</button>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="empty" style="padding: 80px 24px">
          <div style="font-size: 15px; color: #2a3547; font-weight: 600">
            {{ wheelSegments.length ? '转一下，今天就有着落' : '菜单数据暂不可用' }}
          </div>
          <div style="margin-top: 8px">
            {{
              wheelSegments.length
                ? '转到哪个分类，就从该分类里挑一道有图的菜，给店名和档口。'
                : '等菜单数据加载完成后，转盘会自动恢复。'
            }}
          </div>
        </div>
      </div>
      <div class="spin-note">
        <b>{{ wheelSegments.length }} 个格子按当前菜单分类：</b
        >{{ wheelLabels || '暂无分类' }}。转盘只从有图的菜里挑，挑完给店名和档口，站内不提供下单。
      </div>
      <div v-if="wishGroups.length" class="wish-panel">
        <div class="wish-hd">
          <b>想吃清单（{{ wishlistDishes.length }}）</b>
          <button class="wish-clear" @click="clearWishlist">清空</button>
        </div>
        <div v-for="group in wishGroups" :key="group.shopName" class="wish-group">
          <span class="wish-shop">{{ group.shopName }}</span>
          <span
            v-for="item in group.items"
            :key="item.i"
            class="chip wish-chip"
            :title="'点击看详情'"
            @click="detail.openDish(Number(item.i))"
          >
            {{ item.n }}
            <i class="wish-x" title="移出清单" @click.stop="toggleWish(Number(item.i))">×</i>
          </span>
        </div>
      </div>
    </div>

    <div v-else-if="tab === 'voice'">
      <p class="muted" style="margin: 0 0 18px">
        {{ ready ? shops.length : '—' }} 家店、{{ ready ? (stats.reviews ?? 0) : '—' }}
        条平台评价原样放在这儿，好评差评都留着。
      </p>
      <div class="voice-toolbar">
        <div class="seg">
          <button :class="{ on: shopSort === 'default' }" @click="setShopSort('default')">默认</button>
          <button :class="{ on: shopSort === 'good' }" @click="setShopSort('good')">好评优先</button>
        </div>
      </div>
      <div class="reviews">
        <div v-for="shop in visibleShops" :key="shop.i" class="rev-c">
          <div class="hd">
            <span class="nm">{{ shop.name }}</span>
            <span class="sc">{{ shop.score ? '★ ' + shop.score : '未评分' }}</span>
          </div>
          <div class="meta">
            {{ [shop.zone, shop.kind, shop.dist].filter(Boolean).join(' · ') }} · {{ shop.revN || 0 }} 条评价
          </div>
          <div class="bar"><i :style="{ width: Math.max(0, shop.goodPct || 0) + '%' }"></i></div>
          <div class="tiny" style="margin-top: 6px">
            好评 {{ shop.goodPct || 0 }}%（{{ shop.revN || 0 }} 条）
          </div>
          <div v-for="(review, index) in (shop.reviews || []).slice(0, 2)" :key="index" class="r">
            <span class="u">{{ review.u || '匿名' }} · {{ review.d || '' }}</span>
            <span v-if="review.t" class="tg" :class="reviewTagClass(review.t)">{{ review.t }}</span><br />
            {{ review.x || '' }}<span v-if="review.rec" class="tiny"> · 推荐：{{ review.rec }}</span>
          </div>
          <div v-if="(shop.revN || 0) > 2" class="all" @click="detail.openShopReviews(shop)">
            看全部 {{ shop.revN }} 条评价 →
          </div>
        </div>
      </div>
      <div v-if="visibleShops.length < shops.length" style="text-align: center; margin: 24px 0 8px">
        <button class="btn ghost" @click="moreShops">
          看更多（还有 {{ shops.length - visibleShops.length }} 家店）
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.atlas-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 22px;
}

.atlas-fchip {
  cursor: pointer;
}

.atlas-count {
  margin-left: auto;
  font-size: 13px;
  color: var(--mute);
}

.spin-history {
  margin-top: 20px;
  padding: 14px 16px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r);
}

.spin-history-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.spin-history-hd b {
  font-size: 14px;
  color: var(--blue);
}

.spin-history-clear {
  border: none;
  background: none;
  padding: 0;
  font-size: 13px;
  color: var(--orange);
  cursor: pointer;
}

.spin-history-clear:hover {
  text-decoration: underline;
}

.spin-history-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.spin-history-chip {
  cursor: pointer;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spin-history-empty {
  font-size: 13px;
  color: var(--blue);
  opacity: 0.65;
}

.voice-toolbar {
  margin-bottom: 16px;
}

.wish-panel {
  margin-top: 20px;
  padding: 14px 16px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r);
}

.wish-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.wish-hd b {
  font-size: 14px;
  color: var(--orange);
}

.wish-clear {
  border: none;
  background: none;
  padding: 0;
  font-size: 13px;
  color: var(--orange);
  cursor: pointer;
}

.wish-clear:hover {
  text-decoration: underline;
}

.wish-group {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}

.wish-group + .wish-group {
  margin-top: 10px;
}

.wish-shop {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--blue);
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wish-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wish-x {
  font-style: normal;
  font-size: 13px;
  line-height: 1;
  color: var(--blue);
  opacity: 0.55;
  padding: 0 1px;
}

.wish-x:hover {
  opacity: 1;
  color: var(--orange);
}
</style>
