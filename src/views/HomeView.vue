<script setup lang="ts">
import { computed, defineAsyncComponent, h, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useSiteStore } from '../stores/site'
import { useUserStore } from '../stores/user'
import { useDetailStore } from '../stores/detail'
import { publicSourceLabel } from '../lib/presentation'
import { DAYN, SLOT_TIME } from '../lib/timetable'
import { GUIDE_FLOW_TOTAL } from '../data/guideCatalog'
import ToolIcon from '../components/ToolIcon.vue'
import SearchIcon from '../components/SearchIcon.vue'

// 宣传片按需加载：首屏不请求它的代码，也不把它的深色画面露在首页底部。
// 加载前不占高度，等用户往下滚到入口处再挂载并淡入。
const HomeStory = defineAsyncComponent({
  loader: () => import('../components/home/HomeStory.vue'),
  loadingComponent: {
    render: () => h('div', { style: { height: '500svh' }, 'aria-hidden': 'true' }),
  },
  delay: 0,
})

const router = useRouter()
const site = useSiteStore()
const user = useUserStore()
const detail = useDetailStore()
const heroQuery = ref('')
const base = import.meta.env.BASE_URL || '/'
const campusImg = `${base}img/showreel-campus.webp`
const campusImgSm = `${base}img/showreel-campus-sm.webp`
const storyAnchor = ref<HTMLElement | null>(null)
const storyReady = ref(false)
let storyGate: (() => void) | null = null

// 顶部加了地图横卡（168px）后，右侧通知栏相应从尾部裁掉 2 条，
// 让左右两栏高度回到加地图前的比例，避免左侧工具区被挤出一大段空白。
const docList = computed(() => site.docs.slice(0, 7))
// 顶部食堂大卡：横铺占两格，随机轮播有图菜品（每 4 秒换一批，悬停暂停）
const dishPool = computed(() => site.dishes.filter((dish) => dish.img))
const dishSpin = ref(0)
const dishPaused = ref(false)
let dishTimer: number | null = null
const heroBigDishes = computed(() => {
  const pool = dishPool.value
  if (!pool.length) return []
  const size = Math.min(3, pool.length)
  const start = dishSpin.value % pool.length
  return Array.from({ length: size }, (_, index) => {
    const dish = pool[(start + index) % pool.length]
    return {
      key: String(dish.i),
      name: dish.n,
      shop: dish.shopName,
      img: dish.img,
      open: () => detail.openDish(Number(dish.i)),
    }
  })
})
function spinDishes(): void {
  const pool = dishPool.value
  if (dishPaused.value || pool.length <= 3) return
  dishSpin.value = Math.floor(Math.random() * pool.length)
}
function releaseStoryGate(): void {
  if (!storyGate) return
  window.removeEventListener('scroll', storyGate)
  window.removeEventListener('resize', storyGate)
  storyGate = null
}
function maybeLoadStory(): void {
  if (storyReady.value || !storyAnchor.value) return
  const rect = storyAnchor.value.getBoundingClientRect()
  // 首屏不管多高都不渲染宣传片；必须真的往下滚过，并且入口已经靠近视口底部才挂载。
  if (window.scrollY > 8 && rect.top < window.innerHeight + 240) {
    storyReady.value = true
    releaseStoryGate()
  }
}
// 宽屏整屏但高度有限时，等比收一下首屏内容，保证底部“向下滚动”箭头完整落在视口内。
const heroZoom = ref(1)
function updateHeroZoom(): void {
  const w = window.innerWidth
  const h = window.innerHeight
  if (w < 1800) {
    heroZoom.value = 1
    return
  }
  // 1200 容器下首屏内容自然高度约 1099px，加上顶部/底部留白共 1205px（不含 73px 顶栏）。
  const fit = (h - 205) / 1099
  heroZoom.value = fit < 1 ? Math.max(0.45, Math.round(fit * 1000) / 1000) : 1
}
updateHeroZoom()
onMounted(() => {
  dishTimer = window.setInterval(spinDishes, 4000)
  storyGate = maybeLoadStory
  window.addEventListener('scroll', storyGate, { passive: true })
  window.addEventListener('resize', storyGate)
  window.addEventListener('resize', updateHeroZoom)
  maybeLoadStory()
})
onBeforeUnmount(() => {
  if (dishTimer) window.clearInterval(dishTimer)
  window.removeEventListener('resize', updateHeroZoom)
  releaseStoryGate()
})
const heroBig = computed(() => ({
  count: `${site.dishCount ?? 0} 道菜`,
  dishes: heroBigDishes.value,
}))
// 工具区：顶部食堂卡；下排左=今日课表大卡，右=2×2 正方形小卡
const todayIndex = (new Date().getDay() + 6) % 7
const todayDay = todayIndex + 1
const todayText = `${new Date().getMonth() + 1}/${new Date().getDate()} 周${DAYN[todayIndex]}`
const hasTimetable = computed(() => Boolean(user.timetable.list?.length))
const todayLessons = computed(() =>
  (user.timetable.list || [])
    .filter(
      (lesson) =>
        lesson.day === todayDay && (!lesson.w?.length || lesson.w.includes(user.timetable.week || 1)),
    )
    .slice()
    .sort((a, b) => a.s - b.s),
)
const weekOverview = computed(() => {
  const weekNo = user.timetable.week || 1
  return DAYN.map((label, index) => {
    const day = index + 1
    const count = (user.timetable.list || []).filter(
      (lesson) => lesson.day === day && (!lesson.w?.length || lesson.w.includes(weekNo)),
    ).length
    return { day, label, count, isToday: index === todayIndex }
  })
})
// 课表大卡高度固定；只有 0/1 节课时才有位置展示本周概览，两节课以上让课表行优先
const showWeekStrip = computed(() => hasTimetable.value && todayLessons.value.length <= 1)
function slotStart(slot: number): string {
  return (SLOT_TIME[slot - 1] || '').split('-')[0] || '—'
}
const heroSmall = computed(() => [
  {
    key: 'web',
    title: '常用网站',
    /* 点开就是站内的教务系统本身，不是再给一张站点清单 */
    to: { path: '/web', query: { site: 'jw' } },
    icon: 'web',
    count: '教务系统',
  },
  {
    key: 'book',
    title: '校园百科',
    to: '/campus?tab=wiki',
    icon: 'book',
    count: `${site.kbCount ?? 0} 条`,
  },
  {
    key: 'case',
    title: '吉利专区',
    to: '/geely',
    icon: 'case',
    count: `${site.opportunityCount ?? 0} 个机会`,
  },
  {
    key: 'globe',
    title: '东盟专区',
    to: '/asean',
    icon: 'globe',
    count: '十国速查',
  },
])
const hotSearches = [
  { q: '请假怎么办理', d: '办事流程' },
  { q: '快递在哪取', d: '生活服务' },
  { q: '螺蛳粉', d: '食堂菜单' },
  { q: '图书馆怎么借书', d: '百科条目' },
]

function goSearch(): void {
  const value = heroQuery.value.trim()
  if (!value) return
  router.push({ path: '/search', query: { q: value } })
}

const pad = (value: number): string =>
  `${0}${value}`.slice(-2) === '00' ? '00' : `${value < 10 ? '0' : ''}${value}`
</script>

<template>
  <section class="hero home-hero" :style="{ '--hero-zoom': String(heroZoom) }">
    <div class="container hero-in">
      <div class="hero-copy">
        <span class="eyebrow">非官方 · 校园信息与工具</span>
        <h1>校园的事，<br /><span>一页查完</span>。</h1>
        <p class="lead">
          {{ site.kbCount ?? '—' }} 条校内资料、{{ GUIDE_FLOW_TOTAL }} 条办事流程、{{
            site.shopCount ?? '—'
          }}
          家商户、{{ site.opportunityCount ?? '—' }} 个校企岗位——按公开文件整理，每条标出处，不编、不猜。
        </p>
        <div class="hsearch big">
          <SearchIcon :size="17" />
          <input
            v-model="heroQuery"
            placeholder="搜办事流程、图书馆、快递、课表…"
            @keydown.enter="goSearch"
          />
          <button class="go" @click="goSearch">搜索</button>
        </div>
        <div class="hero-stats">
          <div>
            <b>{{ site.kbCount ?? '—' }}</b><span>条校内资料</span>
          </div>
          <div>
            <b>{{ GUIDE_FLOW_TOTAL }}</b><span>条办事流程</span>
          </div>
          <div>
            <b>{{ site.opportunityCount ?? '—' }}</b><span>个校企岗位</span>
          </div>
        </div>

        <div class="tools hero-tools">
          <RouterLink
            class="tool tl tl-big"
            to="/food"
            @mouseenter="dishPaused = true"
            @mouseleave="dishPaused = false"
          >
            <div class="tl-head">
              <div class="ic"><ToolIcon name="food" /></div>
              <h3>食堂菜单</h3>
              <span class="tl-count">{{ heroBig.count }}</span>
            </div>
            <ul class="tl-dishes">
              <li v-if="!heroBig.dishes.length" class="tl-empty">数据加载中…</li>
              <li
                v-for="dish in heroBig.dishes"
                :key="dish.key"
                role="button"
                tabindex="0"
                @click.prevent.stop="dish.open()"
                @keydown.enter.prevent.stop="dish.open()"
                @keydown.space.prevent.stop="dish.open()"
              >
                <img class="tl-thumb" :src="dish.img" :alt="dish.name" loading="lazy" />
                <span class="tl-dinfo">
                  <span class="tl-dname">{{ dish.name }}</span>
                  <span class="tl-dshop">{{ dish.shop }}</span>
                </span>
              </li>
            </ul>
            <div class="arrow">打开 →</div>
          </RouterLink>
          <div class="tl-bottom">
            <RouterLink class="tool tl tl-today" to="/timetable">
              <div class="tl-head">
                <div class="ic"><ToolIcon name="calendar" /></div>
                <h3>今日课表</h3>
                <span class="tl-count">{{ todayText }}</span>
              </div>
              <ul v-if="todayLessons.length" class="today-list">
                <li v-for="lesson in todayLessons.slice(0, 2)" :key="`${lesson.s}-${lesson.n}`">
                  <span class="today-time">{{ slotStart(lesson.s) }}</span>
                  <span class="today-name">{{ lesson.n }}</span>
                  <span class="today-room">{{ lesson.r || '地点待定' }}</span>
                </li>
              </ul>
              <div v-else class="today-empty">
                <b>{{ hasTimetable ? '今天没课' : '课表还没导入' }}</b>
                <span>
                  {{
                    hasTimetable
                      ? `周${DAYN[todayIndex]}没有排课，休息一下。`
                      : '导入教务文本后，这里显示当天要上的课。'
                  }}
                </span>
              </div>
              <p v-if="todayLessons.length > 2" class="today-more">
                还有 {{ todayLessons.length - 2 }} 节，打开课表看全部
              </p>
              <div v-if="showWeekStrip" class="week-strip" aria-label="本周课表概览">
                <span class="week-strip-label">本周 · 第 {{ user.timetable.week || 1 }} 周</span>
                <div class="week-days">
                  <span
                    v-for="day in weekOverview"
                    :key="day.day"
                    class="week-day"
                    :class="{ 'is-today': day.isToday, 'has-class': day.count > 0 }"
                  >
                    <small>{{ day.label }}</small>
                    <b v-if="day.count">{{ day.count }}</b>
                    <i v-else></i>
                  </span>
                </div>
              </div>
              <div class="arrow">{{ todayLessons.length ? '看本周课表 →' : '去导入课表 →' }}</div>
            </RouterLink>
            <div class="tl-sq-grid">
              <RouterLink
                v-for="card in heroSmall"
                :key="card.key"
                class="tool tl tl-sq"
                :class="`tl-sq--${card.key}`"
                :to="card.to"
              >
                <span class="tl-sq-arrow" aria-hidden="true">↗</span>
                <div class="ic">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.7"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <template v-if="card.key === 'web'">
                      <rect x="3" y="4" width="18" height="16" rx="2.5" />
                      <path d="M3 9h18M6.5 6.6h.01M9 6.6h.01M11.5 6.6h.01" />
                    </template>
                    <template v-else-if="card.key === 'book'">
                      <path d="M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2z" />
                      <path d="M8 7h8M8 11h6" />
                    </template>
                    <template v-else-if="card.key === 'case'">
                      <rect x="3" y="7" width="18" height="13" rx="2" />
                      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18" />
                    </template>
                    <template v-else>
                      <circle cx="12" cy="12" r="9" />
                      <path
                        d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"
                      />
                    </template>
                  </svg>
                </div>
                <h3>{{ card.title }}</h3>
                <span class="tl-count">{{ card.count }}</span>
              </RouterLink>
            </div>
          </div>
        </div>
      </div>

      <div class="notice-hero">
        <RouterLink class="hero-map" to="/campus" aria-label="打开校园 3D 地图">
          <img
            :src="campusImgSm"
            :srcset="`${campusImgSm} 900w, ${campusImg} 1600w`"
            sizes="(min-width: 2000px) 720px, (min-width: 981px) 560px, 100vw"
            width="1600"
            height="900"
            alt="校园 3D 地图"
            fetchpriority="high"
          />
          <span class="hero-map-shade" aria-hidden="true"></span>
          <span class="hero-map-copy">
            <small>CAMPUS MAP</small>
            <b>校园 3D 地图</b>
            <em>看全貌、找楼、规划路线 →</em>
          </span>
        </RouterLink>
        <div class="nh-h">
          <div>
            <span class="k">NOTICE</span>
            <h2>通知与文件</h2>
          </div>
          <span class="cnt">{{ site.docsCount ?? '—' }} 条办事文件</span>
        </div>
        <div class="nh-list">
          <div
            v-for="(item, index) in docList"
            :key="item.id"
            class="nh-row"
            role="button"
            tabindex="0"
            @click="detail.openKb(item.id)"
            @keydown.enter.prevent="detail.openKb(item.id)"
            @keydown.space.prevent="detail.openKb(item.id)"
          >
            <span class="no">{{ pad(index + 1) }}</span>
            <div class="bd">
              <b>{{ item.t }}</b><span>{{ publicSourceLabel(item.s?.title) }}</span>
            </div>
            <span class="tag">{{ (item.tags || [])[0] || '文件' }}</span>
          </div>
        </div>
        <div class="nh-f">
          <span>按公开通知整理</span><RouterLink to="/campus?tab=guide">全部办事指南 →</RouterLink>
        </div>
      </div>
    </div>
    <a class="hero-cue" href="#home-story" aria-label="向下查看校园的一天">
      <span>向下滚动 · 校园的一天</span>
      <i aria-hidden="true"></i>
    </a>
  </section>

  <div id="home-story" ref="storyAnchor" class="home-story-lazy" :class="{ 'is-visible': storyReady }">
    <HomeStory v-if="storyReady" />
    <div v-else class="home-story-placeholder" aria-hidden="true"></div>
  </div>

  <section class="quickfind" aria-labelledby="quickfind-title">
    <span class="qf-watermark" aria-hidden="true">SEARCH</span>
    <div class="container qf-in">
      <div class="qf-head">
        <div class="qf-copy">
          <span class="qf-eyebrow"><i aria-hidden="true"></i>QUICK FIND</span>
          <h2 id="quickfind-title">搜一下，<em>就知道。</em></h2>
          <p>办事流程、百科条目、食堂菜名，一次搜完。</p>
        </div>
        <span class="qf-hint">点任意词条直达结果 <i aria-hidden="true">→</i></span>
      </div>
      <nav class="qf-grid" aria-label="热门搜索">
        <RouterLink
          v-for="(item, index) in hotSearches"
          :key="item.q"
          class="qf-item"
          :to="{ path: '/search', query: { q: item.q } }"
        >
          <span class="qf-no" aria-hidden="true">{{ pad(index + 1) }}</span>
          <span class="qf-body">
            <b>{{ item.q }}</b>
            <em>{{ item.d }}</em>
          </span>
          <span class="qf-arrow" aria-hidden="true">↗</span>
        </RouterLink>
      </nav>
    </div>
  </section>
</template>
<style scoped>
.hero-tools .tl {
  padding: 20px;
  gap: 12px;
}
.hero-tools .tl-big {
  grid-column: 1 / -1;
}
.hero-tools .tl-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.hero-tools .tl-head .ic {
  width: 50px;
  height: 50px;
  padding: 7px;
  border-radius: 12px;
  flex-shrink: 0;
}
.hero-tools .tl-head h3 {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 17px;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hero-tools .tl-count {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--blue);
  background: var(--blue-soft);
  padding: 2px 9px;
  border-radius: 999px;
}
.hero-tools .tl-dishes {
  margin: 0;
  padding: 12px;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: start;
  gap: 12px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px dashed rgba(186, 165, 122, 0.5);
  border-radius: 10px;
}
.hero-tools .tl-dishes li {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0;
  min-width: 0;
  overflow: hidden;
  border-radius: 10px;
  cursor: pointer;
  animation: tl-fade 0.5s ease;
}
@keyframes tl-fade {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.hero-tools .tl-dishes li:hover .tl-dname {
  color: var(--blue);
}
.hero-tools .tl-thumb {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 4 / 3;
  object-fit: cover;
  flex-shrink: 0;
  border: 0;
  transition: transform 0.35s ease;
}
.hero-tools .tl-dishes li:hover .tl-thumb {
  transform: scale(1.04);
}
.hero-tools .tl-dinfo {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 26px 9px 8px;
  background: linear-gradient(180deg, transparent 10%, rgba(9, 18, 34, 0.82) 100%);
}
.hero-tools .tl-dname {
  font-size: 13.5px;
  font-weight: 700;
  color: #fff;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hero-tools .tl-dshop {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.8);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hero-tools .tl-empty {
  color: var(--mute);
  font-size: 12px;
  cursor: default;
}
.hero-tools .tl-empty {
  color: var(--mute);
  font-size: 12px;
  cursor: default;
}
.hero-tools .tl-sq-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.hero-tools .tl-sq {
  aspect-ratio: 1 / 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 10px;
  text-align: center;
}
.hero-tools .tl-sq .ic {
  width: 40px;
  height: 40px;
  padding: 6px;
  border-radius: 12px;
}
.hero-tools .tl-sq h3 {
  margin: 0;
  font-size: 13.5px;
  color: var(--ink);
}
.hero-tools .tl-sq .tl-count {
  font-size: 10px;
  color: var(--mute);
}
/* 底部行：左今日课表大卡 + 右 2×2 正方形小卡 */
.hero-tools .tl-bottom {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.hero-tools .today-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  min-height: 0;
}
.hero-tools .today-list li {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr);
  column-gap: 8px;
  padding: 6px 8px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.hero-tools .today-time {
  grid-row: 1 / span 2;
  align-self: center;
  color: var(--blue);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.hero-tools .today-name {
  overflow: hidden;
  color: var(--ink);
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hero-tools .today-room {
  overflow: hidden;
  color: var(--mute);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hero-tools .today-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  padding: 12px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px dashed rgba(186, 165, 122, 0.5);
  border-radius: 10px;
}
.hero-tools .today-empty b {
  color: var(--ink);
  font-size: 13px;
}
.hero-tools .today-empty span {
  color: var(--mute);
  font-size: 11px;
  line-height: 1.6;
}
.hero-tools .today-more {
  margin: 0;
  color: var(--mute);
  font-size: 10.5px;
}
/* 窄桌面（981–1199）：栏宽不够「课表卡 + 2×2 小卡」并排，改成课表卡整行、四张小卡一行平铺，
   所有卡片高度随内容走，标题不再被挤成“今…”，小卡里的胶囊也不再被裁切 */
@media (min-width: 981px) and (max-width: 1199.98px) {
  .tools.hero-tools {
    grid-template-columns: minmax(0, 1fr);
    width: 100%;
    flex: 0 0 auto;
    margin-top: auto;
  }
  .hero-tools .tl-bottom {
    grid-template-columns: minmax(0, 1fr);
  }
  .hero-tools .tl-today {
    min-height: 0;
  }
  .hero-tools .tl-sq-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-template-rows: none;
    gap: 10px;
  }
  .hero-tools .tl-sq {
    aspect-ratio: auto;
    gap: 6px;
    padding: 10px 6px;
  }
  .hero-tools .tl-sq .ic {
    width: 36px;
    height: 36px;
    padding: 5px;
    border-radius: 10px;
  }
  .hero-tools .tl-sq .ic svg {
    width: 18px;
    height: 18px;
  }
  .hero-tools .tl-sq h3 {
    font-size: 12.5px;
    line-height: 1.25;
  }
  .hero-tools .tl-sq .tl-count {
    font-size: 10px;
    line-height: 1.4;
    white-space: nowrap;
  }
  .hero-tools .tl-sq-arrow {
    top: 6px;
    right: 6px;
    width: 18px;
    height: 18px;
    font-size: 9px;
  }
}

/* 平板 / 手机（≤980）：工具区同样改成课表单行 + 小卡一行平铺，高度随内容 */
@media (max-width: 980px) {
  .tools.hero-tools {
    grid-template-columns: minmax(0, 1fr);
  }
  .hero-tools .tl-bottom {
    grid-template-columns: minmax(0, 1fr);
  }
  .hero-tools .tl-sq-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-template-rows: none;
    gap: 10px;
  }
  .hero-tools .tl-sq {
    aspect-ratio: auto;
    min-height: 112px;
  }
}

/* 小手机（≤620）：四张小卡改回 2×2，避免每张只有七八十像素宽 */
@media (max-width: 620px) {
  .hero-tools .tl {
    padding: 16px;
  }
  .hero-tools .tl-sq-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .hero-tools .tl-sq {
    min-height: 108px;
  }
  .hero-tools .tl-head .ic {
    width: 44px;
    height: 44px;
    padding: 6px;
    border-radius: 10px;
  }
}

/* 桌面端（存档版尺寸）：左块按 2×2 四个等大正方形排，整块正方形底边对齐右栏 */
@media (min-width: 1200px) {
  .hero-tools {
    display: grid;
    grid-template-rows: repeat(2, minmax(0, 1fr));
    width: 100%;
    aspect-ratio: 1 / 1;
    flex: 0 0 auto;
    margin-top: auto;
    min-height: 0;
  }
  .hero-tools .tl-big {
    min-height: 0;
    overflow: hidden;
  }
  .hero-tools .tl-dishes {
    flex: 1;
    min-height: 0;
  }
  .hero-tools .tl-dishes li {
    min-height: 0;
  }
  /* 下排两格等宽：左今日课表大卡、右 2×2 小卡一格 */
  .hero-tools .tl-bottom {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* 地图保留为新版主视觉：放在右侧通知栏顶部，不再做“我的今天”整张卡 */
.hero-map {
  position: relative;
  display: block;
  height: 168px;
  overflow: hidden;
  color: #fff;
  text-decoration: none;
}
.hero-map img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
  transition: transform 0.5s ease;
}
.hero-map:hover img {
  transform: scale(1.035);
}
.hero-map-shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(7, 25, 56, 0.06) 20%, rgba(7, 25, 56, 0.78) 100%);
}
.hero-map-copy {
  position: absolute;
  left: 20px;
  right: 18px;
  bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.hero-map-copy small {
  font-size: 10px;
  letter-spacing: 2px;
  font-weight: 700;
  color: rgba(255, 255, 255, 0.78);
}
.hero-map-copy b {
  font-size: 21px;
  line-height: 1.25;
  letter-spacing: 0.2px;
}
.hero-map-copy em {
  font-size: 12px;
  font-style: normal;
  color: rgba(255, 255, 255, 0.86);
}

/* 宣传片懒加载：先把位置和高度占好，保证顺序永远是 hero → 宣传片 → 搜索条 → 页脚。
   首屏由 hero 自己填满，占位在首屏之外，不会看见空白或半张卡片；
   用户开始往下滚才挂载并淡入，挂载前后页面高度不变，不会跳。 */
.home-story-lazy {
  position: relative;
  opacity: 0;
  transition: opacity 0.9s ease;
  pointer-events: none;
}
.home-story-lazy.is-visible {
  opacity: 1;
  pointer-events: auto;
}
.home-story-placeholder {
  height: 500svh;
}

/* 首屏至少占满一屏：内容自然居中、不拉伸卡片；底部只有一个小滚动提示 */
@media (min-width: 981px) {
  .hero {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: calc(100svh - 73px);
    padding: 64px 0 68px;
  }
  .hero-cue {
    display: flex;
  }
}
.hero-cue {
  position: absolute;
  left: 50%;
  bottom: 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  transform: translateX(-50%);
  color: #958b78;
  font-size: 10.5px;
  line-height: 1.4;
  letter-spacing: 1.8px;
  text-decoration: none;
  transition: color 0.18s ease;
}
.hero-cue:hover {
  color: var(--blue);
}
.hero-cue i {
  width: 7px;
  height: 7px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: translateY(-2px) rotate(45deg);
  transition: transform 0.2s ease;
}
.hero-cue:hover i {
  transform: translateY(2px) rotate(45deg);
}
@media (max-width: 980px) {
  .hero-cue {
    display: none;
  }
}

/* 全屏保持窗口态尺寸，不再随视口放大；超高屏也不把工具区拉离标题 */
@media (min-width: 2000px) {
  .hero {
    min-height: min(calc(100svh - 73px), 1367px);
  }
}

/* ---------- 左侧工具区：暖色食堂卡 + 冷色课表卡 + 四张主题色入口小卡 ---------- */
.hero-tools .tl-big {
  position: relative;
  overflow: hidden;
  border-color: rgba(196, 104, 28, 0.18);
  background:
    radial-gradient(circle at 100% 0%, rgba(243, 164, 95, 0.18), transparent 36%),
    linear-gradient(145deg, #fffdf8 0%, #fff7e9 58%, #fff2dd 100%);
  box-shadow: 0 18px 34px -26px rgba(94, 55, 14, 0.45);
}
.hero-tools .tl-big::before {
  content: 'MENU';
  position: absolute;
  right: 16px;
  bottom: 2px;
  color: rgba(196, 104, 28, 0.06);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 56px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: -2px;
  pointer-events: none;
}
.hero-tools .tl-big > * {
  position: relative;
  z-index: 1;
}
.hero-tools .tl-big .tl-head .ic {
  color: var(--orange);
  background: linear-gradient(145deg, #fff6e6, #ffe8c9);
  box-shadow:
    inset 0 0 0 1px rgba(196, 104, 28, 0.16),
    0 8px 16px -10px rgba(196, 104, 28, 0.45);
}
.hero-tools .tl-big .tl-count {
  color: #a55a18;
  background: #f8e7cf;
}
.hero-tools .tl-dishes {
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid rgba(196, 104, 28, 0.16);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.95);
}
.hero-tools .tl-dishes li {
  border-radius: 12px;
  box-shadow: 0 10px 18px -14px rgba(54, 33, 10, 0.55);
}
.hero-tools .tl-big .arrow {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  background: #fff3e1;
  color: var(--orange);
  font-weight: 700;
}

.hero-tools .tl-today {
  position: relative;
  overflow: hidden;
  border-color: rgba(23, 63, 122, 0.16);
  background: linear-gradient(155deg, #f9fbff 0%, #eff4fc 60%, #e7effb 100%);
  box-shadow: 0 18px 34px -26px rgba(23, 63, 122, 0.42);
}
.hero-tools .tl-today::after {
  content: '';
  position: absolute;
  top: -52px;
  right: -48px;
  width: 150px;
  height: 150px;
  border: 24px solid rgba(23, 63, 122, 0.045);
  border-radius: 50%;
  pointer-events: none;
}
.hero-tools .tl-today > * {
  position: relative;
  z-index: 1;
}
.hero-tools .tl-today .tl-head .ic {
  color: var(--blue);
  background: rgba(255, 255, 255, 0.86);
  box-shadow:
    inset 0 0 0 1px rgba(23, 63, 122, 0.12),
    0 8px 16px -10px rgba(23, 63, 122, 0.35);
}
.hero-tools .tl-today .tl-count {
  color: var(--blue);
  background: #e1ecfa;
}
.hero-tools .tl-today .today-list li {
  background: #fff;
  border-color: rgba(23, 63, 122, 0.12);
  border-left: 3px solid var(--blue);
  box-shadow: 0 8px 14px -12px rgba(23, 63, 122, 0.3);
}
.hero-tools .tl-today .today-time {
  color: var(--blue);
  font-weight: 700;
}
.hero-tools .tl-today .today-empty {
  background: rgba(255, 255, 255, 0.76);
  border-color: rgba(23, 63, 122, 0.18);
}
.hero-tools .tl-today .arrow {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  background: #e7f0fc;
  color: var(--blue);
  font-weight: 700;
}

.hero-tools .week-strip {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px 8px;
  border: 1px solid rgba(23, 63, 122, 0.1);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.62);
}
.hero-tools .week-strip-label {
  color: #77869c;
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.8px;
}
.hero-tools .week-days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  align-items: end;
  gap: 3px;
}
.hero-tools .week-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 4px 0 3px;
  border-radius: 8px;
  color: #9aa5b5;
  font-size: 10px;
  line-height: 1;
}
.hero-tools .week-day small {
  font-size: 10px;
  line-height: 1;
}
.hero-tools .week-day i {
  display: block;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #cbd5e2;
}
.hero-tools .week-day b {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--blue);
  color: #fff;
  font-size: 9px;
  font-weight: 800;
  line-height: 1;
}
.hero-tools .week-day.has-class {
  color: var(--blue);
  font-weight: 700;
}
.hero-tools .week-day.is-today {
  background: #fff;
  color: var(--orange);
  box-shadow: 0 3px 8px -5px rgba(23, 63, 122, 0.35);
  font-weight: 800;
}
.hero-tools .week-day.is-today b {
  background: var(--orange);
}
.hero-tools .week-strip.is-empty {
  opacity: 0.8;
}

.hero-tools .tl-sq {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  border: 1px solid var(--sq-line, rgba(23, 63, 122, 0.12));
  background: var(--sq-bg, linear-gradient(160deg, #fffdf8, #f8f2e8));
  transition:
    transform 0.2s ease,
    border-color 0.2s ease,
    box-shadow 0.2s ease;
}
.hero-tools .tl-sq:hover {
  transform: translateY(-2px);
  border-color: var(--sq-line, rgba(23, 63, 122, 0.12));
  box-shadow: 0 14px 22px -18px var(--sq-tone, rgba(23, 63, 122, 0.5));
}
.hero-tools .tl-sq--web {
  --sq-tone: #245a9e;
  --sq-soft: #e4eefb;
  --sq-line: rgba(36, 90, 158, 0.18);
  --sq-bg: linear-gradient(160deg, #fbfdff 0%, #ebf3fd 100%);
}
.hero-tools .tl-sq--book {
  --sq-tone: #2d7d70;
  --sq-soft: #e4f4ef;
  --sq-line: rgba(45, 125, 112, 0.18);
  --sq-bg: linear-gradient(160deg, #fbfefc 0%, #e9f5f1 100%);
}
.hero-tools .tl-sq--case {
  --sq-tone: #b7631f;
  --sq-soft: #fbeedc;
  --sq-line: rgba(183, 99, 31, 0.2);
  --sq-bg: linear-gradient(160deg, #fffdf9 0%, #fbf1e2 100%);
}
.hero-tools .tl-sq--globe {
  --sq-tone: #7b5d9e;
  --sq-soft: #f1eaf9;
  --sq-line: rgba(123, 93, 158, 0.18);
  --sq-bg: linear-gradient(160deg, #fefcff 0%, #f2ecfa 100%);
}
.hero-tools .tl-sq .ic {
  position: relative;
  z-index: 1;
  color: var(--sq-tone, var(--blue));
  background: rgba(255, 255, 255, 0.82);
  box-shadow:
    inset 0 0 0 1px var(--sq-line, rgba(23, 63, 122, 0.12)),
    0 7px 14px -10px var(--sq-tone, var(--blue));
}
.hero-tools .tl-sq h3 {
  position: relative;
  z-index: 1;
  color: var(--ink);
}
.hero-tools .tl-sq .tl-count {
  position: relative;
  z-index: 1;
  padding: 2px 8px;
  border: 1px solid var(--sq-line, rgba(23, 63, 122, 0.12));
  border-radius: 999px;
  color: var(--sq-tone, var(--blue));
  background: rgba(255, 255, 255, 0.66);
}
.hero-tools .tl-sq-wm {
  position: absolute;
  right: -7px;
  bottom: -16px;
  z-index: -1;
  color: var(--sq-tone, var(--blue));
  opacity: 0.085;
  font-family: 'Noto Serif SC', 'Songti SC', SimSun, serif;
  font-size: 78px;
  font-weight: 800;
  line-height: 1;
  pointer-events: none;
  user-select: none;
}
.hero-tools .tl-sq-arrow {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--sq-line, rgba(23, 63, 122, 0.12));
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.72);
  color: var(--sq-tone, var(--blue));
  font-size: 10px;
  line-height: 1;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    transform 0.2s ease;
}
.hero-tools .tl-sq:hover .tl-sq-arrow {
  background: var(--sq-tone, var(--blue));
  color: #fff;
  transform: translate(1px, -1px);
}

/* ---------- 工具区收敛：统一暖纸卡基底，只保留少量强调色（吉利蓝 / 东盟绿） ---------- */
.hero-tools .tl-big {
  border-color: rgba(196, 104, 28, 0.14);
  background:
    radial-gradient(circle at 100% 0%, rgba(243, 164, 95, 0.1), transparent 36%),
    linear-gradient(160deg, #fffdf8 0%, #fdf8ee 100%);
  box-shadow: 0 12px 24px -22px rgba(54, 43, 28, 0.35);
}
.hero-tools .tl-big::before {
  display: none;
}
.hero-tools .tl-big .tl-head .ic {
  color: var(--orange);
  background: #fff4e4;
  box-shadow: inset 0 0 0 1px rgba(196, 104, 28, 0.14);
}
.hero-tools .tl-big .tl-count,
.hero-tools .tl-today .tl-count,
.hero-tools .tl-sq .tl-count {
  color: var(--blue);
  background: rgba(232, 238, 248, 0.78);
  border: 1px solid rgba(23, 63, 122, 0.08);
}
.hero-tools .tl-big .tl-dishes {
  background: rgba(255, 255, 255, 0.7);
  border-color: rgba(196, 104, 28, 0.14);
  box-shadow: none;
}
.hero-tools .tl-big .arrow {
  padding: 0;
  border-radius: 0;
  background: none;
  color: var(--orange);
  font-weight: 700;
}
.hero-tools .tl-today {
  border-color: rgba(23, 63, 122, 0.12);
  background: linear-gradient(160deg, #fffdf8 0%, #f8f5ee 100%);
  box-shadow: 0 12px 24px -22px rgba(54, 43, 28, 0.35);
}
.hero-tools .tl-today::after {
  display: none;
}
.hero-tools .tl-today .tl-head .ic {
  color: var(--blue);
  background: #edf3fb;
  box-shadow: inset 0 0 0 1px rgba(23, 63, 122, 0.1);
}
.hero-tools .tl-today .today-list li {
  background: #fff;
  border-color: var(--line);
  border-left: 2px solid rgba(23, 63, 122, 0.55);
  box-shadow: none;
}
.hero-tools .tl-today .today-empty {
  background: rgba(255, 255, 255, 0.6);
  border-color: rgba(186, 165, 122, 0.45);
}
.hero-tools .tl-today .arrow {
  padding: 0;
  border-radius: 0;
  background: none;
  color: var(--blue);
  font-weight: 700;
}
.hero-tools .week-strip {
  background: rgba(255, 255, 255, 0.55);
  border-color: rgba(23, 63, 122, 0.08);
}
.hero-tools .week-day.is-today {
  background: rgba(255, 255, 255, 0.9);
  box-shadow: none;
}

.hero-tools .tl-sq {
  background: var(--sq-bg, linear-gradient(160deg, #fffdf8, #faf6ee));
  border-color: var(--sq-line, rgba(186, 165, 122, 0.35));
  box-shadow: 0 8px 18px -18px rgba(54, 43, 28, 0.35);
}
.hero-tools .tl-sq:hover {
  border-color: var(--sq-line, rgba(186, 165, 122, 0.6));
  box-shadow: 0 12px 20px -18px rgba(54, 43, 28, 0.45);
}
.hero-tools .tl-sq--web {
  --sq-tone: #4b6486;
  --sq-line: rgba(75, 100, 134, 0.25);
  --sq-bg: linear-gradient(160deg, #fffdf8 0%, #f7f9fc 100%);
}
.hero-tools .tl-sq--book {
  --sq-tone: #b06a26;
  --sq-line: rgba(176, 106, 38, 0.25);
  --sq-bg: linear-gradient(160deg, #fffdf8 0%, #fbf7ef 100%);
}
/* 吉利蓝 */
.hero-tools .tl-sq--case {
  --sq-tone: #1f5fa8;
  --sq-line: rgba(31, 95, 168, 0.25);
  --sq-bg: linear-gradient(160deg, #fffdf8 0%, #f6f9fd 100%);
}
/* 东盟绿 */
.hero-tools .tl-sq--globe {
  --sq-tone: #2f7d62;
  --sq-line: rgba(47, 125, 98, 0.25);
  --sq-bg: linear-gradient(160deg, #fffdf8 0%, #f6faf7 100%);
}
.hero-tools .tl-sq .ic {
  color: var(--sq-tone, var(--blue));
  background: rgba(255, 255, 255, 0.72);
  box-shadow: inset 0 0 0 1px var(--sq-line, rgba(186, 165, 122, 0.3));
}
.hero-tools .tl-sq .ic svg {
  width: 20px;
  height: 20px;
}
.hero-tools .tl-sq .tl-count {
  background: rgba(255, 253, 247, 0.7);
}
.hero-tools .tl-sq-arrow {
  top: 10px;
  right: 11px;
  width: auto;
  height: auto;
  border: 0;
  border-radius: 0;
  background: none;
  color: #aa9f8d;
  font-size: 12px;
}
.hero-tools .tl-sq:hover .tl-sq-arrow {
  background: none;
  color: var(--sq-tone, var(--blue));
}

/* ---------- 工具区中间档：统一纸卡，但把色彩对比拉回来，避免发灰发淡 ---------- */
.hero-tools .tl-big {
  border-color: rgba(196, 104, 28, 0.24);
  background:
    radial-gradient(circle at 100% 0%, rgba(243, 164, 95, 0.22), transparent 38%),
    linear-gradient(160deg, #fffbf2 0%, #fdf1dd 100%);
  box-shadow: 0 18px 32px -24px rgba(94, 55, 14, 0.42);
}
.hero-tools .tl-big .tl-head .ic {
  color: var(--orange);
  background: linear-gradient(145deg, #fff5e4, #ffe7c8);
  box-shadow:
    inset 0 0 0 1px rgba(196, 104, 28, 0.2),
    0 8px 16px -10px rgba(196, 104, 28, 0.5);
}
.hero-tools .tl-big .tl-count {
  color: #a55a18;
  background: #f8e7cf;
  border-color: rgba(196, 104, 28, 0.12);
}
.hero-tools .tl-big .tl-dishes {
  background: rgba(255, 255, 255, 0.78);
  border-color: rgba(196, 104, 28, 0.22);
}
.hero-tools .tl-big .arrow {
  padding: 5px 12px;
  border-radius: 999px;
  background: #fff1de;
  color: #b7631f;
}
.hero-tools .tl-today {
  border-color: rgba(23, 63, 122, 0.2);
  background: linear-gradient(155deg, #f8fbff 0%, #e9f1fc 100%);
  box-shadow: 0 18px 32px -24px rgba(23, 63, 122, 0.38);
}
.hero-tools .tl-today .tl-head .ic {
  color: var(--blue);
  background: linear-gradient(145deg, #f2f8ff, #dfeefc);
  box-shadow:
    inset 0 0 0 1px rgba(23, 63, 122, 0.16),
    0 8px 16px -10px rgba(23, 63, 122, 0.4);
}
.hero-tools .tl-today .tl-count {
  color: var(--blue);
  background: #dfeafa;
  border-color: rgba(23, 63, 122, 0.12);
}
.hero-tools .tl-today .today-list li {
  border-left: 3px solid var(--blue);
  box-shadow: 0 8px 14px -12px rgba(23, 63, 122, 0.3);
}
.hero-tools .tl-today .week-strip {
  background: rgba(255, 255, 255, 0.72);
  border-color: rgba(23, 63, 122, 0.12);
}
.hero-tools .tl-today .arrow {
  padding: 5px 12px;
  border-radius: 999px;
  background: #e4effc;
  color: var(--blue);
}

.hero-tools .tl-sq {
  border-color: var(--sq-line);
  box-shadow: 0 12px 22px -20px rgba(54, 43, 28, 0.4);
}
.hero-tools .tl-sq--web {
  --sq-tone: #2c5f9e;
  --sq-line: rgba(44, 95, 158, 0.24);
  --sq-bg: linear-gradient(160deg, #f9fcff 0%, #e9f1fb 100%);
}
.hero-tools .tl-sq--book {
  --sq-tone: #b06a26;
  --sq-line: rgba(176, 106, 38, 0.26);
  --sq-bg: linear-gradient(160deg, #fffaf1 0%, #fbf0dd 100%);
}
/* 吉利蓝 */
.hero-tools .tl-sq--case {
  --sq-tone: #1a5cad;
  --sq-line: rgba(26, 92, 173, 0.26);
  --sq-bg: linear-gradient(160deg, #f8fbff 0%, #e8f1fc 100%);
}
/* 东盟绿 */
.hero-tools .tl-sq--globe {
  --sq-tone: #27765b;
  --sq-line: rgba(39, 118, 91, 0.26);
  --sq-bg: linear-gradient(160deg, #f8fcf9 0%, #e8f4ee 100%);
}
.hero-tools .tl-sq .ic {
  color: #fff;
  background: var(--sq-tone);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.2),
    0 9px 16px -10px var(--sq-tone);
}
.hero-tools .tl-sq .ic svg {
  width: 21px;
  height: 21px;
  color: #fff;
}
.hero-tools .tl-sq .tl-count {
  color: var(--sq-tone);
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid var(--sq-line);
  font-weight: 700;
}
.hero-tools .tl-sq-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--sq-line);
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.45);
  color: var(--sq-tone);
  font-size: 10px;
}
.hero-tools .tl-sq:hover .tl-sq-arrow {
  background: var(--sq-tone);
  color: #fff;
}

/* ---------- 背景点缀：细点阵 + 淡圆环，只做纹理，不抢内容 ---------- */
.hero-tools .tl-big::before {
  content: '';
  display: block;
  position: absolute;
  top: 0;
  right: 6px;
  width: 150px;
  height: 90px;
  background-image: radial-gradient(rgba(196, 104, 28, 0.42) 1.2px, transparent 1.4px);
  background-size: 11px 11px;
  opacity: 0.3;
  mask-image: radial-gradient(ellipse at top right, #000 18%, transparent 74%);
  -webkit-mask-image: radial-gradient(ellipse at top right, #000 18%, transparent 74%);
  pointer-events: none;
}
.hero-tools .tl-big::after {
  content: '';
  position: absolute;
  left: -78px;
  bottom: -92px;
  width: 160px;
  height: 160px;
  border: 1px solid rgba(196, 104, 28, 0.2);
  border-radius: 50%;
  box-shadow:
    0 0 0 16px rgba(196, 104, 28, 0.045),
    0 0 0 32px rgba(196, 104, 28, 0.025);
  pointer-events: none;
}
.hero-tools .tl-today::before {
  content: '';
  position: absolute;
  bottom: 8px;
  left: 8px;
  width: 84px;
  height: 54px;
  background-image: radial-gradient(rgba(23, 63, 122, 0.34) 1.2px, transparent 1.4px);
  background-size: 9px 9px;
  opacity: 0.22;
  mask-image: linear-gradient(135deg, transparent 12%, #000 88%);
  -webkit-mask-image: linear-gradient(135deg, transparent 12%, #000 88%);
  pointer-events: none;
}
.hero-tools .tl-today::after {
  content: '';
  display: block;
  position: absolute;
  top: -54px;
  right: -44px;
  width: 154px;
  height: 154px;
  border: 1px solid rgba(23, 63, 122, 0.14);
  border-radius: 50%;
  box-shadow:
    0 0 0 16px rgba(23, 63, 122, 0.04),
    0 0 0 32px rgba(23, 63, 122, 0.022);
  pointer-events: none;
}
.hero-tools .tl-sq::before {
  content: '';
  position: absolute;
  right: 7px;
  bottom: 7px;
  z-index: 0;
  width: 76px;
  height: 52px;
  background-image: radial-gradient(var(--sq-tone, var(--blue)) 1.2px, transparent 1.4px);
  background-size: 9px 9px;
  opacity: 0.2;
  mask-image: linear-gradient(135deg, transparent 12%, #000 88%);
  -webkit-mask-image: linear-gradient(135deg, transparent 12%, #000 88%);
  pointer-events: none;
}

/* 存档版保持整块 548×548；课表卡在正方形内收紧间距，内容不再顶出底边 */
@media (min-width: 1200px) {
  .hero-tools .tl-today {
    padding: 16px 18px;
    gap: 8px;
  }
  .hero-tools .tl-today .today-empty {
    padding: 8px 10px;
  }
  .hero-tools .tl-today .arrow {
    padding: 3px 10px;
  }
  .hero-tools .tl-today .week-strip {
    gap: 5px;
    padding: 7px 10px 6px;
  }
}

/* 首屏缩放由脚本按视口高度计算（窄屏不缩），让向下滚动箭头完整显示 */
.hero .container.hero-in {
  zoom: var(--hero-zoom, 1);
}

/* 首页底部快捷搜索：接住夜晚一幕的深蓝，做成一条整幅编辑式索引带 */
.quickfind {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: clamp(54px, 5vw, 86px) 0 clamp(50px, 4.4vw, 78px);
  background:
    radial-gradient(820px 420px at 88% -15%, rgba(243, 164, 95, 0.2), transparent 70%),
    radial-gradient(720px 440px at 6% 112%, rgba(59, 124, 214, 0.22), transparent 72%),
    linear-gradient(135deg, #07182f 0%, #0b2240 48%, #11335f 100%);
  color: #fff;
}
.quickfind::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  background-image: radial-gradient(rgba(255, 255, 255, 0.13) 1px, transparent 1.2px);
  background-size: 26px 26px;
  mask-image: linear-gradient(100deg, transparent 8%, #000 42%, transparent 86%);
  -webkit-mask-image: linear-gradient(100deg, transparent 8%, #000 42%, transparent 86%);
  opacity: 0.34;
  pointer-events: none;
}
.qf-watermark {
  position: absolute;
  right: -0.04em;
  bottom: -0.22em;
  z-index: 0;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(150px, 21vw, 360px);
  font-weight: 800;
  font-style: italic;
  line-height: 0.72;
  letter-spacing: -0.08em;
  color: rgba(255, 255, 255, 0.04);
  white-space: nowrap;
  user-select: none;
  pointer-events: none;
}
.qf-in {
  position: relative;
  z-index: 1;
}
.qf-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: clamp(24px, 2.8vw, 38px);
}
.qf-copy {
  min-width: 0;
}
.qf-eyebrow {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.4;
  letter-spacing: 2.8px;
  color: #ffc28d;
}
.qf-eyebrow i {
  width: 18px;
  height: 2px;
  border-radius: 2px;
  background: #f3a45f;
  box-shadow: 0 0 12px rgba(243, 164, 95, 0.9);
}
.qf-head h2 {
  margin: 14px 0 0;
  font-size: clamp(36px, 3.6vw, 54px);
  line-height: 1.04;
  letter-spacing: -1.6px;
  font-weight: 900;
  color: #fff;
}
.qf-head h2 em {
  font-family: 'Noto Serif SC', 'Songti SC', 'SimSun', Georgia, serif;
  font-style: normal;
  font-weight: 700;
  letter-spacing: -1px;
  color: #ffd2a6;
}
.qf-head p {
  margin: 14px 0 0;
  font-size: clamp(13px, 1.05vw, 15px);
  line-height: 1.75;
  letter-spacing: 0.2px;
  color: rgba(255, 255, 255, 0.62);
}
.qf-hint {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 16px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  font-size: 11.5px;
  line-height: 1.4;
  letter-spacing: 0.4px;
  color: rgba(255, 255, 255, 0.72);
  white-space: nowrap;
}
.qf-hint i {
  font-style: normal;
  font-size: 14px;
  color: #ffc28d;
}
.qf-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  border-bottom: 1px solid rgba(255, 255, 255, 0.14);
}
.qf-item {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 18px;
  min-height: 138px;
  padding: 20px 22px 18px;
  border-left: 1px solid rgba(255, 255, 255, 0.1);
  color: #fff;
  transition: background 0.25s ease;
}
.qf-item:first-child {
  border-left: 0;
}
.qf-item::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: linear-gradient(90deg, #f2a25c, #ffd4a8);
  transform: scaleX(0);
  transform-origin: left;
  transition: transform 0.25s ease;
}
.qf-item:hover {
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.07), rgba(255, 255, 255, 0.02));
}
.qf-item:hover::after {
  transform: scaleX(1);
}
.qf-item:focus-visible {
  outline: 2px solid #ffc28d;
  outline-offset: -2px;
}
.qf-no {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 1.8px;
  color: #ffc28d;
}
.qf-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 34px;
}
.qf-body b {
  font-size: clamp(18px, 1.4vw, 22px);
  font-weight: 700;
  line-height: 1.32;
  letter-spacing: 0.2px;
  color: #fff;
}
.qf-body em {
  font-style: normal;
  font-size: 11.5px;
  line-height: 1.4;
  letter-spacing: 0.6px;
  color: rgba(255, 255, 255, 0.5);
}
.qf-arrow {
  position: absolute;
  right: 20px;
  top: 18px;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 50%;
  color: rgba(255, 255, 255, 0.72);
  font-size: 12px;
  line-height: 1;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    color 0.2s ease,
    transform 0.2s ease;
}
.qf-item:hover .qf-arrow {
  border-color: #f2a25c;
  background: #f2a25c;
  color: #0b2240;
  transform: translate(2px, -2px);
}

@media (min-width: 2000px) {
  .quickfind .container {
    max-width: clamp(1200px, min(70vw, calc(200svh - 1400px)), 1480px);
  }
}

@media (min-width: 981px) and (max-width: 1100px) {
  .qf-item {
    padding: 18px 16px 16px;
  }
  .qf-body {
    padding-right: 28px;
  }
  .qf-body b {
    font-size: 18px;
  }
  .qf-arrow {
    right: 14px;
    top: 16px;
    width: 28px;
    height: 28px;
  }
}

@media (max-width: 980px) {
  .quickfind {
    padding: 46px 0 42px;
  }
  .qf-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 26px;
  }
  .qf-head h2 {
    font-size: clamp(32px, 5.2vw, 42px);
  }
  .qf-hint {
    padding: 7px 13px;
    font-size: 11px;
  }
  .qf-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .qf-item {
    min-height: 120px;
    padding: 18px 18px 16px;
    border-left: 0;
    border-top: 1px solid rgba(255, 255, 255, 0.1);
  }
  .qf-item:nth-child(-n + 2) {
    border-top: 0;
  }
  .qf-item:nth-child(even) {
    border-left: 1px solid rgba(255, 255, 255, 0.1);
  }
}

@media (max-width: 640px) {
  .quickfind {
    padding: 38px 0 34px;
  }
  .qf-head h2 {
    font-size: 34px;
    letter-spacing: -1px;
  }
  .qf-grid {
    grid-template-columns: 1fr;
  }
  .qf-item {
    min-height: 98px;
    gap: 12px;
    padding: 16px 16px 14px;
    border-left: 0 !important;
    border-top: 1px solid rgba(255, 255, 255, 0.1);
  }
  .qf-item:first-child {
    border-top: 0;
  }
  .qf-body b {
    font-size: 18px;
  }
  .qf-arrow {
    right: 16px;
    top: 16px;
  }
}
</style>
