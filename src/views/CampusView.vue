<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useSiteStore } from '../stores/site'
import { useUserStore } from '../stores/user'
import PageHead from '../components/PageHead.vue'
import CampusMapEmbed from '../components/campus/CampusMapEmbed.vue'
import { placeholder } from '../lib/presentation'
import {
  buildPlaces,
  findPlace,
  nextCourseToday,
  planRouteToPlace,
  ROUTE_MODE_LABEL,
} from '../lib/campusRoute'
import type { CampusPlace, RouteMode } from '../lib/campusRoute'
import type { CampusCanteen } from '../types/site'

type TabKey = 'zone' | 'food' | 'go' | 'route' | 'tel'

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })

const site = useSiteStore()
const user = useUserStore()
const route = useRoute()
const tab = ref<TabKey>('zone')
const tabs: Array<{ key: TabKey; label: string }> = [
  { key: 'zone', label: '分区地图' },
  { key: 'food', label: '食堂档口' },
  { key: 'go', label: '出行与作息' },
  { key: 'route', label: '带我去上课' },
  { key: 'tel', label: '常用电话' },
]

const ICON: Record<string, string> = {
  食堂: '食堂',
  超市: '超市',
  医疗: '医疗',
  快递: '快递',
  洗衣: '洗衣',
  安保: '安保',
  咖啡: '咖啡',
  茶饮: '茶饮',
}

const campus = computed(() => site.campus)
const zones = computed(() => campus.value?.zones ?? [])
const buildings = computed(() => campus.value?.buildings ?? [])
const canteens = computed(() => campus.value?.canteens ?? [])
const shuttle = computed(() => campus.value?.shuttle ?? {})
const bike = computed(() => campus.value?.bike ?? {})
const timetable = computed(() => campus.value?.timetable ?? [])
const library = computed(() => campus.value?.library ?? {})
const phones = computed(() => campus.value?.phones ?? [])
const hotlines = computed(() => campus.value?.hotlines ?? [])
const zoneCount = computed(() => site.zoneCount)
const canteenCount = computed(() => site.canteenCount)
const stallCount = computed(() => site.stallCount)
const sub = computed(
  () =>
    `分区地图、${canteenCount.value ?? '—'} 个食堂与 ${stallCount.value ?? '—'} 个档口，摆渡车与常用电话，来学校第一天就能用上。`,
)

function setTab(key: TabKey): void {
  tab.value = key
}

const expanded = ref<string | null>(null)

function toggleCanteen(name: string): void {
  expanded.value = expanded.value === name ? null : name
}

function matchDishes(canteen: CampusCanteen) {
  return site.dishes.filter((dish) => dish.shopName.includes(canteen.name) || dish.zone === canteen.zone)
}

function relatedDishes(canteen: CampusCanteen) {
  return matchDishes(canteen)
    .slice(0, 8)
    .map((dish) => ({ ...dish, ph: placeholder(dish.n) }))
}

const query = ref('')

const searchResults = computed(() => {
  const kw = query.value.trim().toLowerCase()
  if (!kw) return []
  const results: Array<{ zone: string; c: string; n: string; d?: string }> = []
  for (const zone of zones.value) {
    for (const item of zone.items) {
      const hit = item.n.toLowerCase().includes(kw) || (item.d || '').toLowerCase().includes(kw)
      if (hit) results.push({ zone: zone.name, c: item.c, n: item.n, d: item.d })
    }
  }
  return results
})

// 全站搜索会带 ?zone= 过来，直接定位到该分区，省得用户自己翻
const zoneFocus = ref(String(route.query.zone || ''))
const visibleZones = computed(() =>
  zoneFocus.value
    ? zones.value.filter((zone) => zone.name === zoneFocus.value || zone.alias === zoneFocus.value)
    : zones.value,
)
onMounted(() => {
  if (zoneFocus.value) tab.value = 'zone'
})

// 路线只按分区顺序给方向：站点没有坐标与里程，不编造米数和步行时间
const places = computed(() => buildPlaces(campus.value))
const fromZone = ref('')
const destText = ref('')
const destHit = ref<CampusPlace | null>(null)
const routeMsg = ref('')
const routeMode = ref<RouteMode>('walk')
const ROUTE_MODES: RouteMode[] = ['walk', 'ebike', 'car']

const destPool = computed(() => {
  const kw = destText.value.trim().toLowerCase()
  if (!kw || destHit.value) return []
  return places.value
    .filter((place) => place.name.toLowerCase().includes(kw) || (place.desc || '').toLowerCase().includes(kw))
    .slice(0, 6)
})

function choosePlace(place: CampusPlace): void {
  destHit.value = place
  destText.value = place.name
  routeMsg.value = ''
}

const routePlan = computed(() => {
  const hit = destHit.value
  if (!hit || !fromZone.value) return null
  return planRouteToPlace(zones.value, fromZone.value, hit, routeMode.value)
})

const ZONE_START_ANCHOR: Record<string, string> = {
  一岭: 'd1-5',
  二岭: 'd2-5',
  三岭: 'd3-5',
  四岭: 'd4-5',
}
const routeStartAnchor = computed(() => ZONE_START_ANCHOR[fromZone.value] || '')
const routeEndAnchor = computed(() => destHit.value?.mapId || '')
const showRouteMap = computed(() =>
  Boolean(routePlan.value && routeStartAnchor.value && routeEndAnchor.value),
)
const routeMapTitle = computed(() => `${ROUTE_MODE_LABEL[routeMode.value]}路线`)

const routeWarning = computed(() => {
  const hit = destHit.value
  if (!hit) return ''
  if (hit.mapId || zones.value.some((zone) => zone.name === hit.zone)) return ''
  return `「${hit.name}」在数据里没有标注所属分区，只能先按楼栋指示牌找，或到安保中心问路。`
})

const nextClass = computed(() => nextCourseToday(user.timetable.list || []))

function useNextClass(): void {
  const info = nextClass.value
  if (!info) {
    routeMsg.value = '课表里今天没有还没上完的课。可以先去课表页导入，或直接在下面搜地点。'
    return
  }
  destText.value = info.course.r || ''
  const hit = findPlace(places.value, info.course.r || '')
  if (hit) {
    choosePlace(hit)
    routeMsg.value = `下一节「${info.course.n}」${info.start} 开始，地点已按课表填好。`
    return
  }
  destHit.value = null
  routeMsg.value = `下一节「${info.course.n}」在「${info.course.r || '地点未写'}」，导览地点表里没对上，请手动搜一下。`
}
</script>

<template>
  <PageHead v-if="!embedded" variant="grid" crumb="校园百科" title="校园导览" :sub="sub">
    <template #meta>
      <b>{{ zoneCount ?? '—' }}</b>
      <span>个分区</span>
      <em>{{ canteenCount ?? '—' }} 个食堂 · {{ stallCount ?? '—' }} 个档口</em>
    </template>
  </PageHead>

  <div class="container" :class="{ 'campus-embedded': embedded }">
    <div class="with-side">
      <aside class="side">
        <button
          v-for="item in tabs"
          :key="item.key"
          type="button"
          class="side-tab"
          :class="{ on: tab === item.key }"
          @click="setTab(item.key)"
        >
          {{ item.label }}
        </button>
      </aside>

      <div class="tab-body">
        <div class="badges">
          <span class="badge"
            ><b>{{ zoneCount ?? '—' }}</b
            >个分区</span
          >
          <span class="badge"
            ><b>{{ canteenCount ?? '—' }}</b
            >个食堂</span
          >
          <span class="badge"
            ><b>{{ stallCount ?? '—' }}</b
            >个档口</span
          >
        </div>

        <div v-if="tab === 'zone'">
          <CampusMapEmbed title="校园 3D 鸟瞰图" />
          <input v-model="query" type="text" class="facility-search" placeholder="搜设施：超市/快递/打印…" />
          <div v-if="query.trim()" class="zone-cards">
            <div v-if="searchResults.length" class="zc">
              <h4>搜索结果（{{ searchResults.length }} 条）</h4>
              <div v-for="(item, index) in searchResults" :key="item.zone + item.n + index" class="zi">
                <span class="k">{{ ICON[item.c] || item.c }}</span>
                <div class="v">
                  {{ item.n
                  }}<small
                    >{{ item.zone }}<span v-if="item.d"> · {{ item.d }}</span></small
                  >
                </div>
              </div>
            </div>
            <div v-else class="zc">
              <h4>搜索结果</h4>
              <p class="empty">没找到，换个词试试，比如「超市」「快递」「打印」</p>
            </div>
          </div>
          <div v-else class="zone-cards">
            <div v-if="zoneFocus" class="zc">
              <h4>已定位到「{{ zoneFocus }}」</h4>
              <p class="muted" style="margin: 0">
                来自全站搜索的分区定位。
                <button type="button" class="zone-reset" @click="zoneFocus = ''">看全部分区</button>
              </p>
            </div>
            <div v-for="zone in visibleZones" :key="zone.name" class="zc">
              <h4>{{ zone.name }}</h4>
              <div v-for="item in zone.items" :key="item.n" class="zi">
                <span class="k">{{ ICON[item.c] || item.c }}</span>
                <div class="v">
                  {{ item.n }}<small>{{ item.d || '' }}</small>
                </div>
              </div>
            </div>
            <div class="zc">
              <h4>楼名对照</h4>
              <p class="muted" style="margin: 0 0 10px">学校已统一改称，旧名还在用</p>
              <div v-for="building in buildings" :key="building.old" class="zi">
                <span class="k">旧名</span>
                <div class="v">
                  {{ building.old }} → {{ building.now }}<small>{{ building.use }}</small>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div v-else-if="tab === 'food'" class="canteens">
          <div v-for="canteen in canteens" :key="canteen.name" class="cant">
            <button type="button" class="cant-head" @click="toggleCanteen(canteen.name)">
              <div class="hd">
                <h4>{{ canteen.name }}</h4>
                <span class="sc">★ {{ canteen.score || '—' }}</span>
                <span class="chev" :class="{ on: expanded === canteen.name }">
                  {{ expanded === canteen.name ? '收起 ▴' : '展开 ▾' }}
                </span>
              </div>
              <div class="meta">
                {{ canteen.zone }} · {{ canteen.n ?? '—' }} 家档口<span v-if="canteen.tag">
                  · {{ canteen.tag }}</span
                >
              </div>
            </button>
            <div v-if="expanded === canteen.name" class="detail">
              <div class="sec-t">档口（{{ canteen.stalls?.length ?? 0 }}）</div>
              <div class="stalls">
                <span v-for="stall in canteen.stalls || []" :key="stall">{{ stall }}</span>
              </div>
              <div class="sec-t dish-t">相关菜品</div>
              <template v-if="relatedDishes(canteen).length">
                <div class="dish-list">
                  <RouterLink
                    v-for="dish in relatedDishes(canteen)"
                    :key="dish.i"
                    class="dish-item"
                    to="/food"
                  >
                    <span
                      class="ph"
                      :style="{
                        background: `linear-gradient(135deg, ${dish.ph.c1}, ${dish.ph.c2})`,
                      }"
                      >{{ dish.ph.ch }}</span
                    >
                    <span class="dn">{{ dish.n }}</span>
                  </RouterLink>
                </div>
                <p class="hint">点击菜品可到美食页看详情</p>
              </template>
              <p v-else class="hint">
                美食页收录该食堂 {{ matchDishes(canteen).length }} 家店，<RouterLink to="/food"
                  >去美食页看看 →</RouterLink
                >
              </p>
            </div>
          </div>
        </div>

        <div v-else-if="tab === 'go'" class="zone-cards">
          <div class="zc">
            <h4>校园摆渡车</h4>
            <div class="zi">
              <span class="k">时间</span>
              <div class="v">
                {{ shuttle.hours }}<small>{{ shuttle.note }}</small>
              </div>
            </div>
            <div class="zi">
              <span class="k">覆盖</span>
              <div class="v">
                {{ shuttle.cover }}<small>{{ shuttle.brand }}</small>
              </div>
            </div>
          </div>
          <div class="zc">
            <h4>共享电单车</h4>
            <div v-for="point in bike.points || []" :key="point" class="zi">
              <span class="k">注意</span>
              <div class="v">{{ point }}</div>
            </div>
          </div>
          <div class="zc">
            <h4>作息时间</h4>
            <div v-for="row in timetable" :key="row.n" class="zi">
              <span class="k">{{ row.n }}</span>
              <div class="v">
                {{ row.t }}<small>{{ row.d || '' }}</small>
              </div>
            </div>
          </div>
          <div class="zc">
            <h4>图书馆</h4>
            <div
              v-for="item in [
                { key: 'borrow', label: '借书' },
                { key: 'renew', label: '续借' },
                { key: 'overdue', label: '逾期' },
                { key: 'hours', label: '开放时间' },
              ]"
              :key="item.key"
              class="zi"
            >
              <span class="k">{{ item.label }}</span>
              <div class="v">{{ library[item.key as keyof typeof library] || '' }}</div>
            </div>
          </div>
        </div>

        <div v-else-if="tab === 'route'" class="zone-cards">
          <div class="zc">
            <h4>起点</h4>
            <div class="chips route-chips">
              <button
                v-for="zone in zones"
                :key="zone.k"
                type="button"
                class="chip"
                :class="{ on: fromZone === zone.name }"
                @click="fromZone = zone.name"
              >
                {{ zone.name }}
              </button>
            </div>
            <p class="muted route-hint">站点没有实时定位，不知道自己在哪就手选一个分区。</p>
          </div>

          <div class="zc">
            <h4>目的地</h4>
            <div class="route-input">
              <input
                v-model="destText"
                class="facility-search"
                placeholder="搜地点：吉贤楼 / 1 号食堂 / 快递服务中心"
                @input="destHit = null"
              />
              <button type="button" class="btn ghost sm" @click="useNextClass">用课表定位下一节课</button>
            </div>
            <div v-if="destPool.length" class="route-pool">
              <button
                v-for="place in destPool"
                :key="place.id"
                type="button"
                class="route-option"
                @click="choosePlace(place)"
              >
                <b>{{ place.name }}</b>
                <span>{{ place.kind }} · {{ place.zone }}</span>
              </button>
            </div>
            <p v-if="routeMsg" class="muted route-hint">{{ routeMsg }}</p>
            <div v-if="destHit" class="route-hit">
              <b>{{ destHit.name }}</b>
              <span>
                {{ destHit.kind }} · {{ destHit.zone
                }}<template v-if="destHit.desc"> · {{ destHit.desc }}</template>
              </span>
              <a v-if="destHit.tel" class="call" :href="'tel:' + destHit.tel">拨打 {{ destHit.tel }}</a>
            </div>
          </div>

          <div class="zc">
            <h4>路线</h4>
            <div class="chips route-chips route-mode-chips">
              <button
                v-for="mode in ROUTE_MODES"
                :key="mode"
                type="button"
                class="chip"
                :class="{ on: routeMode === mode }"
                @click="routeMode = mode"
              >
                {{ ROUTE_MODE_LABEL[mode] }}
              </button>
            </div>
            <p class="muted route-hint">三套路网各自独立，电动车禁行段和轿车进不了的路不会硬绕。</p>
            <div v-if="routePlan">
              <div class="route-chain">
                {{ routePlan.chain.join(' → ') }}
                <span v-if="routePlan.hops"> · 跨 {{ routePlan.hops }} 个分区</span>
              </div>
              <div v-for="(step, index) in routePlan.steps" :key="index" class="route-step">
                <i>{{ index + 1 }}</i>
                <span>{{ step.text }}</span>
              </div>
            </div>
            <p v-else class="muted route-hint">
              {{ fromZone ? '选好目的地后生成路线。' : '先选起点，再选目的地。' }}
            </p>
            <p v-if="routeWarning" class="route-warn">{{ routeWarning }}</p>
          </div>

          <CampusMapEmbed
            v-if="showRouteMap"
            class="route-map"
            :title="routeMapTitle"
            :from="routeStartAnchor"
            :to="routeEndAnchor"
            :mode="routeMode"
          />
        </div>

        <div v-else-if="tab === 'tel'">
          <h3 style="margin: 0 0 12px; font-size: 17px">常用电话</h3>
          <div class="tbl">
            <div v-for="phone in phones" :key="phone.tel" class="tr">
              <div>
                <div class="name">{{ phone.n }}</div>
                <div class="desc">{{ phone.d || '' }}</div>
              </div>
              <span class="num"
                >{{ phone.tel }}<span v-if="phone.alt"> / {{ phone.alt }}</span></span
              >
              <a class="call" :href="'tel:' + phone.tel">拨打</a>
            </div>
          </div>
          <h3 style="margin: 28px 0 12px; font-size: 17px">紧急直达</h3>
          <div class="tbl">
            <div v-for="phone in hotlines" :key="phone.tel" class="tr">
              <div>
                <div class="name">{{ phone.n }}</div>
                <div class="desc">{{ phone.d || '' }}</div>
              </div>
              <span class="num"
                >{{ phone.tel }}<span v-if="phone.alt"> / {{ phone.alt }}</span></span
              >
              <a class="call" :href="'tel:' + phone.tel">拨打</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.side-tab {
  display: block;
  width: 100%;
  padding: 11px 14px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.side-tab:hover {
  background: #eef3fb;
  color: var(--blue);
}
.side-tab.on {
  background: var(--blue-soft);
  color: var(--blue);
  font-weight: 700;
}
.tab-body {
  min-width: 0;
}
.badges {
  display: flex;
  gap: 10px;
  margin-bottom: 18px;
}
.badge {
  flex: 1;
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 6px;
  padding: 10px 12px;
  background: #f6f9ff;
  border: 1px solid var(--line);
  border-radius: 10px;
  font-size: 12.5px;
  color: var(--ink-2);
  white-space: nowrap;
}
.badge b {
  color: var(--blue);
  font-size: 18px;
  line-height: 1;
}
.facility-search {
  width: 100%;
  box-sizing: border-box;
  margin: 0 0 16px;
  padding: 11px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: #fff;
  font: inherit;
  color: var(--ink-2);
}
.facility-search:focus {
  outline: none;
  border-color: var(--blue);
}
.empty {
  margin: 0;
  font-size: 13px;
  color: var(--mute);
}
.cant-head {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.cant-head:hover h4 {
  color: var(--blue);
}
.chev {
  margin-left: 10px;
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--blue);
}
.detail {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px dashed var(--line);
}
.sec-t {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-2);
}
.detail .stalls {
  margin-top: 0;
}
.dish-t {
  margin-top: 14px;
}
.dish-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.dish-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 9px;
  color: var(--ink-2);
  font-size: 13px;
  text-decoration: none;
}
.dish-item:hover {
  border-color: var(--blue);
  color: var(--blue);
}
.ph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  color: #fff;
  font-size: 13px;
  font-weight: 700;
}
.dn {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hint {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--mute);
}
.hint a {
  color: var(--blue);
  font-weight: 600;
  text-decoration: none;
}
.zone-reset {
  margin-left: 6px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--blue);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  text-decoration: underline;
}
.route-chips {
  margin: 8px 0 0;
}
.route-chips .chip {
  font: inherit;
  line-height: 1.4;
}
.route-hint {
  margin: 10px 0 0;
  font-size: 12.5px;
  line-height: 1.7;
}
.route-input {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.route-input .facility-search {
  flex: 1;
  min-width: 220px;
  margin: 0;
}
.route-pool {
  display: grid;
  gap: 6px;
  margin-top: 10px;
}
.route-option {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: #fff;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.route-option:hover {
  border-color: var(--blue);
}
.route-option b {
  font-size: 13px;
  color: var(--ink);
}
.route-option span {
  font-size: 12px;
  color: var(--mute);
}
.route-hit {
  display: grid;
  gap: 4px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: #f6f9ff;
}
.route-hit b {
  font-size: 14px;
  color: var(--ink);
}
.route-hit span {
  font-size: 12.5px;
  color: var(--ink-2);
}
.route-hit .call {
  justify-self: start;
}
.route-chain {
  margin-bottom: 10px;
  font-size: 14px;
  font-weight: 700;
  color: var(--blue);
}
.route-chain span {
  font-size: 12px;
  font-weight: 400;
  color: var(--mute);
}
.route-step {
  display: flex;
  gap: 10px;
  padding: 6px 0;
}
.route-step i {
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--blue-soft, #e8effa);
  color: var(--blue);
  font-style: normal;
  font-size: 11.5px;
  line-height: 20px;
  text-align: center;
}
.route-step span {
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-2);
}
.route-warn {
  margin: 12px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fdf4e3;
  color: #8a4c16;
  font-size: 12.5px;
  line-height: 1.7;
}

/* 嵌入「校园百科」左半栏：导航改为横排，内容单列，避免半宽下拥挤 */
.campus-embedded {
  width: 100%;
  max-width: none;
  padding: 0;
}
.campus-embedded .with-side {
  display: block;
  padding: 0;
}
.campus-embedded .side {
  position: static;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}
.campus-embedded .side-tab {
  width: auto;
  padding: 7px 10px;
  border-radius: 999px;
  font-size: 12px;
}
.campus-embedded .badges {
  gap: 6px;
  margin-bottom: 12px;
}
.campus-embedded .badge {
  padding: 7px 8px;
  font-size: 11.5px;
}
.campus-embedded .zone-cards {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.campus-embedded .zone-cards .route-map {
  grid-column: 1 / -1;
}
.campus-embedded .zone-cards .route-map :deep(.campus-map-frame) {
  height: 540px;
}
.campus-embedded .zc {
  padding: 14px;
}

@media (max-width: 640px) {
  .dish-list {
    grid-template-columns: 1fr;
  }
  .campus-embedded .zone-cards {
    grid-template-columns: 1fr;
  }
  .campus-embedded .zone-cards .route-map :deep(.campus-map-frame) {
    height: 300px;
  }
}
</style>
