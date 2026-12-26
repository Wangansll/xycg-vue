<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSiteStore } from '../stores/site'
import { useDetailStore } from '../stores/detail'
import PageHead from '../components/PageHead.vue'
import SearchIcon from '../components/SearchIcon.vue'
import SearchResultRow from '../components/search/SearchResultRow.vue'
import { kbSearchText } from '../lib/kbDocs'
import { personalScopeId, readScopedItem, removeScopedItem, writeScopedItem } from '../lib/personalScope'
import {
  GROUP_LABELS,
  GROUP_ORDER,
  groupHits,
  matchDocs,
  tokenize,
  type SearchDoc,
  type SearchGroupKey,
  type SearchHit,
  type SearchMeta,
} from '../lib/globalSearch'
import type { Dish, KbItem, Opportunity, Shop } from '../types/site'

const HISTORY_KEY = 'xycg_search_history_v1'
const HISTORY_LIMIT = 8

const route = useRoute()
const router = useRouter()
const site = useSiteStore()
const detail = useDetailStore()

const query = ref(String(route.query.q || ''))
const activeFilter = ref<'all' | SearchGroupKey>('all')
const activeIndex = ref(0)

const chips = ['请假', '补考', '重修', '图书馆', '快递', '医保', '入团', '校招']

function loadHistory(): string[] {
  try {
    const raw = readScopedItem(HISTORY_KEY)
    const list = raw ? JSON.parse(raw) : []
    if (!Array.isArray(list)) return []
    return list
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .slice(0, HISTORY_LIMIT)
  } catch {
    return []
  }
}

function saveHistory(value: string): void {
  const word = value.trim()
  if (!word) return
  const next = [word, ...history.value.filter((v) => v !== word)].slice(0, HISTORY_LIMIT)
  history.value = next
  writeScopedItem(HISTORY_KEY, JSON.stringify(next))
}

function clearHistory(): void {
  history.value = []
  removeScopedItem(HISTORY_KEY)
}

const history = ref<string[]>(loadHistory())
watch(personalScopeId, () => {
  history.value = loadHistory()
})

/** 读取条目可选元数据；字段缺失时不展示，不假设一定存在。 */
function recordMeta(raw: unknown): SearchMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const rec = raw as Record<string, unknown>
  const source = typeof rec.source === 'string' && rec.source ? rec.source : undefined
  const updatedAt =
    typeof rec.updatedAt === 'string' && rec.updatedAt
      ? rec.updatedAt
      : typeof rec.publishedAt === 'string' && rec.publishedAt
        ? rec.publishedAt
        : undefined
  if (!source && !updatedAt) return undefined
  return { source, updatedAt }
}

function buildDocs(): SearchDoc[] {
  const docs: SearchDoc[] = []

  for (const item of site.kb) {
    const isDoc = item.line === 'docs'
    const inherited = recordMeta(item)
    docs.push({
      key: `kb:${item.id}`,
      group: isDoc ? 'docs' : 'wiki',
      subType: 'kb',
      title: item.t,
      body: kbSearchText(item),
      extra: [...(item.tags ?? []), ...(item.q ?? [])],
      meta: { source: item.s?.title || inherited?.source, updatedAt: inherited?.updatedAt },
      raw: item,
    })
  }

  for (const opp of site.opportunities) {
    docs.push({
      key: `opp:${opp.id}`,
      group: 'career',
      subType: 'opp',
      title: opp.title,
      body: [opp.org, opp.target ?? '', opp.sum ?? '', opp.dirTxt ?? ''].join(' '),
      extra: [...(opp.dirs ?? []), opp.kindName ?? ''],
      meta: recordMeta(opp),
      raw: opp,
    })
  }

  for (const shop of site.shops) {
    const reviewText = (shop.reviews ?? []).map((review) => review.x ?? '').join(' ')
    docs.push({
      key: `shop:${shop.i}`,
      group: 'food',
      subType: 'shop',
      title: shop.name,
      body: [shop.kind, shop.zone, reviewText].join(' '),
      extra: [shop.kind],
      meta: recordMeta(shop),
      raw: shop,
    })
  }

  for (const dish of site.dishes) {
    docs.push({
      key: `dish:${dish.i}`,
      group: 'food',
      subType: 'dish',
      title: dish.n,
      body: [dish.desc ?? '', dish.shopName, dish.cat].join(' '),
      extra: [dish.shopName, dish.cat],
      meta: recordMeta(dish),
      raw: dish,
    })
  }

  for (const zone of site.campus?.zones ?? []) {
    for (const entry of zone.items) {
      docs.push({
        key: `zone:${zone.k}:${entry.n}`,
        group: 'place',
        subType: 'zone',
        title: entry.n,
        body: [entry.d ?? '', entry.c, zone.name, zone.alias ?? ''].join(' '),
        zone: zone.name,
        meta: recordMeta(zone),
        raw: { zone: zone.name, item: entry },
      })
    }
  }

  for (const canteen of site.campus?.canteens ?? []) {
    docs.push({
      key: `canteen:${canteen.name}`,
      group: 'place',
      subType: 'canteen',
      title: canteen.name,
      body: [canteen.zone, canteen.tag ?? '', (canteen.stalls ?? []).join(' ')].join(' '),
      zone: canteen.zone,
      meta: recordMeta(canteen),
      raw: canteen,
    })
  }

  for (const building of site.campus?.buildings ?? []) {
    docs.push({
      key: `building:${building.old}`,
      group: 'place',
      subType: 'building',
      title: building.now || building.old,
      body: [building.old, building.use ?? ''].join(' '),
      meta: recordMeta(building),
      raw: building,
    })
  }

  return docs
}

const allHits = computed<SearchHit[]>(() => matchDocs(buildDocs(), query.value))
const groups = computed(() => groupHits(allHits.value))
const terms = computed(() => tokenize(query.value))

const groupCounts = computed<Record<SearchGroupKey, number>>(() => {
  const counts: Record<SearchGroupKey, number> = { docs: 0, wiki: 0, career: 0, food: 0, place: 0 }
  for (const hit of allHits.value) counts[hit.group] += 1
  return counts
})
const total = computed(() => allHits.value.length)

const visibleHits = computed<SearchHit[]>(() =>
  activeFilter.value === 'all' ? allHits.value : groups.value[activeFilter.value],
)

const visibleGroupKeys = computed<SearchGroupKey[]>(() =>
  GROUP_ORDER.filter(
    (key) => groups.value[key].length > 0 && (activeFilter.value === 'all' || activeFilter.value === key),
  ),
)

const activeKey = computed(() => visibleHits.value[activeIndex.value]?.key)

const title = computed(() => (query.value ? `「${query.value}」的搜索结果` : '全站搜索'))
const sub = computed(() =>
  query.value ? `共 ${total.value} 条结果` : '办事、百科、岗位、美食、地点，一次搜完',
)

const filters = computed(() => [
  { key: 'all' as const, label: '全部', count: total.value },
  ...GROUP_ORDER.map((key) => ({
    key: key as 'all' | SearchGroupKey,
    label: GROUP_LABELS[key],
    count: groupCounts.value[key],
  })),
])

function search(value: string): void {
  const word = value.trim()
  query.value = word
  if (word) saveHistory(word)
}

function clearQuery(): void {
  query.value = ''
}

function moveActive(step: number): void {
  const len = visibleHits.value.length
  if (!len) return
  activeIndex.value = (activeIndex.value + step + len) % len
}

function openHit(hit: SearchHit): void {
  switch (hit.subType) {
    case 'kb':
      detail.openKb((hit.raw as KbItem).id)
      break
    case 'opp':
      detail.openOpportunity(hit.raw as Opportunity)
      break
    case 'dish':
      detail.openDish((hit.raw as Dish).i)
      break
    case 'shop':
      detail.openShopReviews(hit.raw as Shop)
      break
    case 'zone':
    case 'canteen':
      void router.push({ path: '/campus', query: hit.zone ? { zone: hit.zone } : {} })
      break
    case 'building':
      void router.push({ path: '/campus' })
      break
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    clearQuery()
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    moveActive(event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    const hit = visibleHits.value[activeIndex.value]
    if (hit) openHit(hit)
    else search(query.value)
  }
}

watch(
  () => route.query.q,
  (value) => {
    const word = String(value || '')
    if (word !== query.value) query.value = word
    if (word) saveHistory(word)
  },
  { immediate: true },
)

watch(query, (value) => {
  const word = value.trim()
  void router.replace({ path: '/search', query: word ? { q: word } : {} })
})

watch(visibleHits, () => {
  activeIndex.value = 0
})
</script>

<template>
  <PageHead crumb="搜索" :title="title" :sub="sub" />
  <div class="container" style="padding-top: 28px">
    <div class="toolbar">
      <div class="tool-search" style="flex: 1; max-width: 520px">
        <SearchIcon />
        <input v-model="query" placeholder="搜办事、百科、岗位、菜品、地点" @keydown="onKeydown" />
      </div>
    </div>

    <div v-if="site.error" class="warn-bar">部分数据不可用：{{ site.error }}</div>

    <div v-if="query" class="chips filter-chips">
      <button
        v-for="filter in filters"
        :key="filter.key"
        type="button"
        class="chip"
        :class="{ on: activeFilter === filter.key }"
        :aria-pressed="activeFilter === filter.key"
        @click="activeFilter = filter.key"
      >
        {{ filter.label }} {{ filter.count }}
      </button>
    </div>

    <div v-if="query" class="result-bar">共 {{ total }} 条结果</div>

    <template v-if="query && visibleHits.length">
      <section v-for="key in visibleGroupKeys" :key="key" class="result-group">
        <div class="group-head">
          <span class="group-name">{{ GROUP_LABELS[key] }}</span>
          <span class="tiny">{{ groups[key].length }} 条</span>
        </div>
        <div class="kb-list">
          <SearchResultRow
            v-for="hit in groups[key]"
            :key="hit.key"
            :hit="hit"
            :terms="terms"
            :active="hit.key === activeKey"
            @open="openHit(hit)"
          />
        </div>
      </section>
    </template>

    <div v-if="query && !visibleHits.length" class="empty">没搜到「{{ query }}」，换个词试试</div>

    <div v-if="!query" class="panel" style="max-width: 760px">
      <div class="panel-h">
        <h3>常用搜索</h3>
        <span class="tiny">点一下直接搜</span>
      </div>
      <div class="bd">
        <div v-if="history.length" class="history-block">
          <div class="history-head">
            <span class="tiny">最近搜索</span>
            <button type="button" class="history-clear" @click="clearHistory">清空</button>
          </div>
          <div class="chips">
            <button v-for="word in history" :key="word" type="button" class="chip" @click="search(word)">
              {{ word }}
            </button>
          </div>
        </div>
        <div class="chips">
          <button v-for="chip in chips" :key="chip" type="button" class="chip" @click="search(chip)">
            {{ chip }}
          </button>
        </div>
        <div class="tiny" style="margin-top: 16px">
          也可以搜菜名、店铺、地点，例如「老友粉」「图书馆」「一岭」。
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.filter-chips {
  margin-bottom: 16px;
}

.result-bar {
  margin-bottom: 16px;
  font-size: 14px;
  color: var(--sub);
}

.result-group {
  margin-bottom: 28px;
}

.group-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 12px;
}

.group-name {
  font-size: 15px;
  font-weight: 700;
  color: var(--ink);
}

.warn-bar {
  margin-bottom: 16px;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--orange-soft);
  color: #b45a00;
  font-size: 12.5px;
  line-height: 1.6;
}

.history-block {
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px dashed var(--line);
}

.history-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.history-clear {
  padding: 0;
  border: 0;
  background: none;
  font-family: inherit;
  font-size: 12px;
  color: var(--mute);
  cursor: pointer;
}

.history-clear:hover {
  color: var(--orange);
}

.chip {
  font-family: inherit;
}

.chip:focus-visible,
.history-clear:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
}
</style>
