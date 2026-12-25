<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useSiteStore } from '../../stores/site'
import { useUserStore } from '../../stores/user'
import { FILM_SCENES } from '../../data/filmStrip'
import { showreelData } from '../../data/showreel'
import { SLOTS } from '../../lib/timetable'

const site = useSiteStore()
const user = useUserStore()

const base = import.meta.env.BASE_URL || '/'
const mapImage = base + showreelData.map.image
const xiaoqiHead = base + 'img/brand/xiaoqi-head.png?v=4'

/** 胶片条本体：横向滚动 + scroll-snap，每一格吸附到中间。 */
const track = ref<HTMLElement | null>(null)
const active = ref(0)
const reduced = ref(false)

const GATE_KEYS = ['g1', 'g2'] as const
const GATE_COLOR: Record<'g1' | 'g2', string> = {
  g1: '#c4681c',
  g2: '#173f7a',
}

const MAP_W = showreelData.map.width
const MAP_H = showreelData.map.height
const MAP_LABEL_TYPES = new Set(['canteen', 'library', 'gate'])

/** 没导入课表时的示例课，与 HomeShowreel 同一份，界面上标「示例」。 */
const DEMO_LESSONS = [
  { d: 0, s: 0, span: 1, n: '高等数学', r: '吉贤楼 301' },
  { d: 0, s: 2, span: 1, n: '线性代数', r: '吉贤楼 205' },
  { d: 1, s: 1, span: 1, n: '数据结构', r: '吉芯楼 202' },
]

const realLessons = computed(() =>
  (user.timetable.list ?? [])
    .filter((course) => course.day >= 1 && course.day <= 5 && course.s >= 1 && course.s <= 5)
    .slice(0, 2)
    .map((course) => ({
      d: course.day - 1,
      s: course.s - 1,
      span: Math.min(2, Math.max(1, course.span || 1)),
      n: course.n,
      r: course.r || '',
    })),
)

const gridLessons = computed(() => (realLessons.value.length ? realLessons.value : DEMO_LESSONS))
/** 只有真的没课可显示时才标「示例」。 */
const demoTimetable = computed(() => realLessons.value.length === 0)

/** 数字走站内实时值；showreel.ts 里的静态数已经和线上不一致了。 */
const counts = computed(() => ({
  kb: site.kbCount ?? showreelData.counts.kb,
  flows: showreelData.counts.flows,
  dishes: site.dishCount ?? showreelData.counts.dishes,
  shops: site.shopCount ?? showreelData.counts.shops,
  jobs: site.opportunityCount ?? showreelData.geely.total,
}))

/** 搜索结果取真实条目；没有数据时退回 showreel 的静态条目。
 *  KbItem 的出处挂在 s（SourceRef）上，showreel 的静态条目是 src 字符串，这里统一成同一个形状。 */
const searchHit = computed(() => {
  // 搜索框里打的是「请假怎么办理」，结果就必须是这条，不能拿第一条凑数
  const live = site.kb.find((item) => item.t.includes('请假')) ?? site.kb[0]
  if (live) {
    return { t: live.t, src: live.s?.ch || live.s?.title || '校内公开文件' }
  }
  const fallback = showreelData.docs.find((doc) => doc.t.includes('请假')) ?? showreelData.docs[0]
  return { t: fallback?.t ?? '', src: fallback?.src ?? '' }
})

/** 菜品取有图的前三道，没图的不进胶片格。 */
const dishPicks = computed(() => site.dishes.filter((dish) => dish.img).slice(0, 4))

/** 岗位取真实两条。 */
const jobPicks = computed(() => site.opportunities.slice(0, 2))

const mapLabels = computed(() => showreelData.map.pois.filter((poi) => MAP_LABEL_TYPES.has(poi.type)))

function routePath(pts: [number, number][]): string {
  return pts
    .map(([x, y], index) => (index ? 'L' : 'M') + (x * MAP_W).toFixed(1) + ' ' + (y * MAP_H).toFixed(1))
    .join(' ')
}

/** 跳到第 index 格：把目标格滚到轨道中间，滚动行为跟随减弱动效设置。 */
function goTo(index: number): void {
  const el = track.value
  if (!el) return
  const cell = el.children[index] as HTMLElement | undefined
  if (!cell) return
  // 吸附为 start 对齐，目标就是让格左边缘对齐轨道左边缘。
  // 用视口坐标算差值，避免容器自身偏移导致的错位。
  const target = el.scrollLeft + (cell.getBoundingClientRect().left - el.getBoundingClientRect().left)
  el.scrollTo({ left: Math.max(0, target), behavior: reduced.value ? 'auto' : 'smooth' })
  // 当前幕在这里直接定，不要等滚动结束再反推：末两格的目标位置相同，反推会认错。
  active.value = index
  jumpUntil = Date.now() + 700
}

function step(delta: number): void {
  const next = Math.min(FILM_SCENES.length - 1, Math.max(0, active.value + delta))
  goTo(next)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    step(1)
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    step(-1)
  }
}

/** 横向滚动时反推当前格：谁最接近轨道中线，谁就是当前幕。 */
function syncActive(): void {
  const el = track.value
  if (!el) return
  // 刚主动跳转过就不反推，等用户自己滚
  if (Date.now() < jumpUntil) return
  // 吸附是 start 对齐，「已经滚到位」的最后一格就是当前幕。
  // 但末几格后面没有内容可滚，浏览器会把它们顶到最右，所以还要看「已经滚到底」这种情况。
  const trackLeft = el.getBoundingClientRect().left
  const trackRight = trackLeft + el.clientWidth
  const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2
  let best = 0
  for (let index = 0; index < el.children.length; index += 1) {
    const cell = el.children[index] as HTMLElement
    if (cell.getBoundingClientRect().left - trackLeft <= 8) best = index
    else break
  }
  // 滚到底时，最靠右且仍完整可见的那一格就是当前幕
  if (atEnd) {
    for (let index = el.children.length - 1; index >= 0; index -= 1) {
      const cell = el.children[index] as HTMLElement
      if (cell.getBoundingClientRect().right <= trackRight + 2) {
        best = index
        break
      }
    }
  }
  active.value = best
}

let media: MediaQueryList | null = null
/** 主动跳转后的短暂窗口内，不让滚动反推覆盖当前幕。 */
let jumpUntil = 0

function syncReduced(): void {
  reduced.value = media?.matches ?? false
}

let observer: IntersectionObserver | null = null

/** 胶片条进入视口时收起小栖浮标，避免压住右侧的胶片格（与上段 showreel-pinned 同一套做法）。 */
function syncFab(): void {
  const el = document.querySelector('.film-sec')
  const visible = el ? el.getBoundingClientRect().top < window.innerHeight * 0.9 : false
  document.body.classList.toggle('filmstrip-active', visible)
}

onMounted(() => {
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  media.addEventListener('change', syncReduced)
  syncReduced()
  // 首格默认居中：scroll-snap 只在滚动后才吸附，初始位置要自己摆正
  requestAnimationFrame(() => goTo(0))
  observer = new IntersectionObserver(syncFab)
  const el = document.querySelector('.film-sec')
  if (el) observer.observe(el)
  window.addEventListener('scroll', syncFab, { passive: true })
})

onBeforeUnmount(() => {
  media?.removeEventListener('change', syncReduced)
  observer?.disconnect()
  window.removeEventListener('scroll', syncFab)
  document.body.classList.remove('filmstrip-active')
})
</script>
<template>
  <section id="film-strip" class="film-sec" aria-label="一天里怎么用这个站">
    <div class="container">
      <div class="film-head">
        <div>
          <span class="eyebrow">A DAY</span>
          <h2>一天里，这些事不用再跑一趟</h2>
          <p>
            七个时刻，七次具体的麻烦。上面那段讲这个站有什么，这一段讲它怎么帮你把一天过完——
            每一格都是站里的真实数据。
          </p>
        </div>
        <div class="film-nav">
          <button
            type="button"
            class="film-arrow"
            :disabled="active === 0"
            aria-label="上一格"
            @click="step(-1)"
          >
            ←
          </button>
          <ul class="film-ticks">
            <li v-for="(scene, index) in FILM_SCENES" :key="scene.time">
              <button
                type="button"
                :class="{ on: active === index }"
                :aria-label="'跳到「' + scene.title + '」'"
                @click="goTo(index)"
              ></button>
            </li>
          </ul>
          <button
            type="button"
            class="film-arrow"
            :disabled="active === FILM_SCENES.length - 1"
            aria-label="下一格"
            @click="step(1)"
          >
            →
          </button>
        </div>
      </div>

      <div
        ref="track"
        class="film-track"
        tabindex="0"
        role="group"
        aria-label="胶片条，左右方向键切换"
        @scroll.passive="syncActive"
        @keydown="onKeydown"
      >
        <article
          v-for="(scene, index) in FILM_SCENES"
          :key="scene.ghost"
          class="fs-cell"
          :class="{ dark: scene.kind === 'asean' || scene.kind === 'xiaoqi' }"
          :data-ghost="scene.ghost"
        >
          <div class="fs-perf" aria-hidden="true"></div>

          <div class="fs-frame">
            <div v-if="scene.kind === 'search'" class="fs-art fs-search">
              <div class="fs-searchbar">
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <circle cx="9" cy="9" r="6" fill="none" stroke="currentColor" stroke-width="1.8" />
                  <path
                    d="M13.5 13.5 17 17"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                  />
                </svg>
                <span class="fs-typed">请假怎么办理</span>
                <span class="fs-caret"></span>
              </div>
              <div class="fs-hit">
                <span class="fs-hit-cat">办事流程</span>
                <b>{{ searchHit?.t }}</b>
                <span class="fs-hit-src">{{ searchHit?.src }}</span>
              </div>
            </div>

            <div v-else-if="scene.kind === 'timetable'" class="fs-art fs-week">
              <div class="fs-week-head">
                <span></span>
                <span>周一</span>
                <span>周二</span>
                <span>周三</span>
              </div>
              <div class="fs-week-body">
                <div
                  v-for="(slot, slotIndex) in SLOTS.slice(0, 3)"
                  :key="slot.k"
                  class="fs-slot"
                  :style="{ gridColumn: 1, gridRow: slotIndex + 1 }"
                >
                  <b>{{ slot.n.replace('第', '').replace('大节', '') }}</b>
                  <span>{{ slot.time.split('-')[0] }}</span>
                </div>
                <div
                  v-for="lesson in gridLessons"
                  :key="lesson.n"
                  class="fs-lesson"
                  :style="{
                    gridColumn: lesson.d + 2,
                    gridRow: lesson.s + 1 + ' / span ' + Math.min(lesson.span, 3 - lesson.s),
                  }"
                >
                  <b>{{ lesson.n }}</b>
                  <span>{{ lesson.r }}</span>
                </div>
              </div>
              <span v-if="demoTimetable" class="fs-note">示例课表，导入教务文本后换成你的</span>
            </div>

            <div v-else-if="scene.kind === 'food'" class="fs-art fs-food">
              <figure v-for="dish in dishPicks" :key="dish.n">
                <img :src="base + dish.img" :alt="dish.n" loading="lazy" decoding="async" />
                <figcaption>{{ dish.n }}</figcaption>
              </figure>
              <div class="fs-counts">
                <div>
                  <b>{{ counts.dishes }}</b><span>道菜</span>
                </div>
                <div>
                  <b>{{ counts.shops }}</b><span>家档口</span>
                </div>
              </div>
            </div>

            <div v-else-if="scene.kind === 'map'" class="fs-art fs-map">
              <div class="fs-map-frame">
                <img
                  class="fs-map-img"
                  :src="mapImage"
                  alt="校园 3D 鸟瞰图"
                  loading="lazy"
                  decoding="async"
                />
                <svg
                  class="fs-map-svg"
                  :viewBox="'0 0 ' + MAP_W + ' ' + MAP_H"
                  preserveAspectRatio="xMidYMid slice"
                  aria-hidden="true"
                >
                  <circle
                    v-for="poi in mapLabels"
                    :key="poi.id"
                    class="fs-poi"
                    :cx="poi.x * MAP_W"
                    :cy="poi.y * MAP_H"
                    r="9"
                  />
                  <path
                    v-for="(seg, si) in showreelData.map.network"
                    :key="`net-${si}`"
                    class="fs-route"
                    :d="routePath(seg.pts)"
                    :style="{ stroke: GATE_COLOR[seg.src] }"
                  />
                </svg>
              </div>
              <ul class="fs-chips">
                <li v-for="key in GATE_KEYS" :key="key" :style="{ '--c': GATE_COLOR[key] }">
                  <b>{{ showreelData.map.gates[key].name }}</b>
                  <span>{{ showreelData.map.gates[key].edges }} 段</span>
                </li>
              </ul>
            </div>

            <div v-else-if="scene.kind === 'asean'" class="fs-art fs-asean">
              <ul class="fs-flag-list">
                <li v-for="country in showreelData.asean.countries.slice(0, 4)" :key="country.id">
                  <span class="fs-flag">{{ country.id.toUpperCase() }}</span>
                  <div>
                    <b>{{ country.n }}</b>
                    <em>{{ country.cap }} · {{ country.sym }}</em>
                  </div>
                </li>
              </ul>
              <ul class="fs-asean-foot">
                <li>
                  <b>{{ showreelData.asean.phrases }}</b><span>句常用语</span>
                </li>
                <li>
                  <b>{{ showreelData.asean.checklist }}</b><span>条出行清单</span>
                </li>
              </ul>
            </div>

            <div v-else-if="scene.kind === 'geely'" class="fs-art fs-geely">
              <ul class="fs-jobs">
                <li v-for="job in jobPicks" :key="job.id || job.title">
                  <span class="fs-job-kind">{{ job.kind }}</span>
                  <b>{{ job.title }}</b>
                  <em v-if="job.org">{{ job.org }}</em>
                  <i v-if="job.d">{{ job.d }}</i>
                </li>
              </ul>
              <div class="fs-counts">
                <div>
                  <b>{{ counts.jobs }}</b><span>个校企机会</span>
                </div>
                <div>
                  <b>{{ counts.kb }}</b><span>条校内资料</span>
                </div>
              </div>
            </div>

            <div v-else class="fs-art fs-xq">
              <div class="fs-xq-side">
                <img :src="xiaoqiHead" alt="小栖" loading="lazy" decoding="async" />
                <b>小栖</b>
              </div>
              <div class="fs-qa">
                <p class="fs-q">问：{{ showreelData.qa.q }}</p>
                <ol class="fs-steps">
                  <li v-for="stepText in showreelData.qa.first.slice(0, 3)" :key="stepText">
                    {{ stepText }}
                  </li>
                </ol>
                <ul class="fs-meta">
                  <li>
                    <b>办理</b><span>{{ showreelData.qa.dept }}</span>
                  </li>
                  <li>
                    <b>地点</b><span>{{ showreelData.qa.place }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div class="fs-foot">
            <span class="fs-time">
              {{ scene.time }}
              <i>{{ String(index + 1).padStart(2, '0') }} / {{ FILM_SCENES.length }}</i>
            </span>
            <h3>{{ scene.title }}</h3>
            <p>{{ scene.note }}</p>
            <RouterLink class="fs-cta" :to="scene.to">{{ scene.cta }} →</RouterLink>
          </div>

          <div class="fs-perf" aria-hidden="true"></div>
        </article>
      </div>

      <div class="film-times">
        <button
          v-for="(scene, index) in FILM_SCENES"
          :key="scene.time"
          type="button"
          :class="{ on: active === index }"
          @click="goTo(index)"
        >
          <b>{{ scene.time }}</b>
          <span>{{ scene.title }}</span>
        </button>
      </div>
    </div>
  </section>
</template>
<style scoped>
/* 整段保持米色纸面：深蓝全站只有 stats-band 一处，影片区不跟它撞色 */
.film-sec {
  position: relative;
  isolation: isolate;
  padding: 8px 0 56px;
}
/* 背景别只剩一块平色：左上暖、右下冷，两层极淡的光把胶片托起来 */
.film-sec::before {
  content: '';
  position: absolute;
  inset: -60px 0 0;
  z-index: -1;
  background:
    radial-gradient(58% 42% at 10% 0%, rgba(196, 104, 28, 0.09), transparent 62%),
    radial-gradient(52% 38% at 92% 100%, rgba(23, 63, 122, 0.08), transparent 60%),
    radial-gradient(70% 30% at 50% 42%, rgba(255, 252, 244, 0.65), transparent 70%);
  pointer-events: none;
}
/* 一层 14px 的纸纹点阵，滚动时会轻微「咬」住视线，不至于是一块空奶油 */
.film-sec::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background-image:
    radial-gradient(circle, rgba(24, 34, 54, 0.055) 1px, transparent 1px),
    repeating-linear-gradient(115deg, rgba(24, 34, 54, 0.018) 0 1px, transparent 1px 10px);
  background-size:
    14px 14px,
    auto;
  mask-image: linear-gradient(180deg, transparent, #000 16%, #000 84%, transparent);
  pointer-events: none;
}
.film-head {
  display: flex;
  align-items: flex-end;
  gap: 24px;
  margin-bottom: 22px;
}
.film-head h2 {
  margin: 10px 0 0;
  font-size: 26px;
  letter-spacing: -0.2px;
  line-height: 1.25;
}
.film-head p {
  margin: 8px 0 0;
  font-size: 13.5px;
  color: var(--sub);
  max-width: 560px;
  line-height: 1.75;
}

/* 导航：箭头 + 刻度点，和上段 .sr-ticks 同一套做法，只是横排 */
.film-nav {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-left: auto;
  flex-shrink: 0;
}
.film-arrow {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--blue);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  transition: 0.2s;
}
.film-arrow:hover:not(:disabled) {
  border-color: var(--blue);
  transform: translateX(-1px);
}
.film-arrow:disabled {
  opacity: 0.35;
  cursor: default;
}
.film-ticks {
  display: flex;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.film-ticks button {
  width: 9px;
  height: 9px;
  padding: 0;
  border-radius: 999px;
  background: rgba(23, 63, 122, 0.22);
  border: 0;
  cursor: pointer;
  transition: 0.25s;
}
.film-ticks button.on {
  background: var(--orange);
  width: 22px;
}

/* 胶片条：横向滚动 + 吸附。一格宽度按「一屏整几格」算，不再出现半格 */
.film-track {
  --gap: 18px;
  --per: 3;
  display: flex;
  gap: var(--gap);
  overflow-x: auto;
  scroll-snap-type: x proximity;
  scroll-behavior: smooth;
  padding: 4px 0 14px;
  margin: 0;
  scrollbar-width: none;
}
@media (max-width: 1180px) {
  .film-track {
    --per: 2;
  }
}
@media (max-width: 720px) {
  .film-track {
    --per: 1;
  }
}
.film-track::-webkit-scrollbar {
  display: none;
}
.film-track:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 6px;
  border-radius: var(--r);
}

/* 一格画格：宽度由轨道上的 --per 决定，一屏正好整 3 / 2 / 1 格 */
.fs-cell {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  width: calc((100% - (var(--per) - 1) * var(--gap)) / var(--per));
  min-width: 0;
  scroll-snap-align: start;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r);
  box-shadow: var(--sh);
  overflow: hidden;
  transition:
    transform 0.35s cubic-bezier(0.22, 0.61, 0.36, 1),
    box-shadow 0.35s ease;
}
.fs-cell:hover {
  transform: translateY(-4px);
  box-shadow: var(--sh-lift);
}

/* 纸纹：整个站是米色纸面，胶片格也得是纸 */
.fs-cell::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.28;
  z-index: 2;
  mix-blend-mode: multiply;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='120' height='120' filter='url(%23n)' opacity='0.5'/></svg>");
}

/* 胶片齿孔：上下两条 */
.fs-perf {
  height: 12px;
  background-image: repeating-linear-gradient(
    90deg,
    transparent 0 9px,
    rgba(23, 63, 122, 0.16) 9px 17px,
    transparent 17px 26px
  );
  background-size: 26px 100%;
  background-repeat: repeat-x;
  background-position: center;
}

/* 巨号描边水印：抄上段 data-ghost 的视觉语言 */
.fs-cell::after {
  content: attr(data-ghost);
  position: absolute;
  right: 14px;
  top: 20px;
  z-index: 1;
  font-size: 40px;
  font-weight: 800;
  letter-spacing: -1px;
  line-height: 1;
  color: transparent;
  -webkit-text-stroke: 1.4px rgba(23, 63, 122, 0.13);
  pointer-events: none;
  user-select: none;
}
.fs-cell.dark::after {
  -webkit-text-stroke-color: rgba(247, 241, 230, 0.14);
}

/* 画格内的真实数据 */
.fs-frame {
  position: relative;
  z-index: 1;
  margin: 0 16px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: #fff;
  overflow: hidden;
  min-height: 236px;
  display: flex;
  flex-direction: column;
}

/* 搜索 */
.fs-search {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.fs-searchbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  background: var(--blue-soft);
  border-radius: 999px;
  color: var(--blue);
}
.fs-searchbar svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}
.fs-typed {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}
.fs-caret {
  width: 1.5px;
  height: 14px;
  background: var(--orange);
  animation: fs-blink 1.1s steps(1) infinite;
}
@keyframes fs-blink {
  50% {
    opacity: 0;
  }
}
.fs-hit {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--card);
}
.fs-hit-cat {
  align-self: flex-start;
  font-size: 10.5px;
  font-weight: 700;
  color: var(--orange);
  background: var(--orange-soft);
  padding: 2px 8px;
  border-radius: 999px;
}
.fs-hit b {
  font-size: 14px;
  color: var(--ink);
  line-height: 1.5;
}
.fs-hit-src {
  font-size: 11.5px;
  color: var(--mute);
}

/* 课表 */
.fs-week {
  padding: 12px 14px 10px;
}
.fs-week-head {
  display: grid;
  grid-template-columns: 58px repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--line);
  font-size: 10.5px;
  color: var(--mute);
}
.fs-week-body {
  display: grid;
  grid-template-columns: 58px repeat(3, minmax(0, 1fr));
  grid-auto-rows: 44px;
  gap: 6px;
  margin-top: 9px;
  flex: 1;
}
.fs-slot {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 0 6px;
  background: rgba(23, 63, 122, 0.05);
  border-radius: 6px;
}
.fs-slot b {
  font-size: 10px;
  color: var(--sub);
  font-weight: 600;
  white-space: nowrap;
}
.fs-slot span {
  font-size: 9.5px;
  color: var(--mute);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.fs-lesson {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  padding: 6px 8px;
  background: var(--blue-soft);
  border-left: 2px solid var(--blue);
  border-radius: 6px;
  overflow: hidden;
}
.fs-lesson b {
  font-size: 11.5px;
  color: var(--ink);
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fs-lesson span {
  font-size: 9.5px;
  color: var(--sub);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fs-note {
  display: block;
  margin-top: 8px;
  font-size: 10.5px;
  color: var(--mute);
}

/* 食堂 */
.fs-food {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr)) auto;
  gap: 8px;
  padding: 12px 14px 12px;
}
.fs-food figure {
  position: relative;
  margin: 0;
  min-width: 0;
  min-height: 0;
  border-radius: 8px;
  overflow: hidden;
}
.fs-food figure img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.fs-food figcaption {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 16px 7px 5px;
  font-size: 10.5px;
  color: #fff;
  background: linear-gradient(180deg, transparent, rgba(9, 18, 34, 0.85));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 地图 */
.fs-map {
  padding: 0;
}
.fs-map-frame {
  position: relative;
  flex: 1;
  overflow: hidden;
  min-height: 172px;
}
.fs-map-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.fs-map-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.fs-poi {
  fill: #fff;
  stroke: var(--blue);
  stroke-width: 3;
}
.fs-route {
  fill: none;
  stroke-width: 7;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.9;
}
.fs-chips {
  display: flex;
  gap: 6px;
  margin: 0;
  padding: 9px 12px;
  list-style: none;
  background: var(--card);
  border-top: 1px solid var(--line);
}
.fs-chips li {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding-left: 7px;
  border-left: 2px solid var(--c);
}
.fs-chips b {
  font-size: 11px;
  color: var(--ink);
}
.fs-chips span {
  font-size: 10px;
  color: var(--mute);
  font-variant-numeric: tabular-nums;
}

/* 东盟（夜戏格） */
.fs-cell.dark .fs-frame {
  background: linear-gradient(154deg, #102a52 0%, #173f7a 52%, #1d4a86 100%);
  border-color: rgba(247, 241, 230, 0.16);
}
.fs-cell.dark .fs-counts {
  border-top-color: rgba(247, 241, 230, 0.16);
}
.fs-cell.dark .fs-counts b {
  color: #fffcf4;
}
.fs-cell.dark .fs-counts span {
  color: rgba(247, 241, 230, 0.58);
}
.fs-asean {
  padding: 13px 14px;
  gap: 10px;
}
.fs-flag-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.fs-flag-list li {
  display: flex;
  align-items: center;
  gap: 9px;
}
.fs-flag {
  width: 30px;
  height: 20px;
  border-radius: 3px;
  background: rgba(255, 252, 244, 0.9);
  color: #10453a;
  font-size: 9.5px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.fs-flag-list div {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.fs-flag-list b {
  font-size: 12.5px;
  color: #fffcf4;
}
.fs-flag-list em {
  font-size: 10.5px;
  font-style: normal;
  color: rgba(247, 241, 230, 0.6);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fs-asean-foot {
  display: flex;
  gap: 14px;
  margin: auto 0 0;
  padding: 9px 0 0;
  list-style: none;
  border-top: 1px solid rgba(247, 241, 230, 0.16);
}
.fs-asean-foot li {
  display: flex;
  flex-direction: column;
}
.fs-asean-foot b {
  font-size: 15px;
  color: #fffcf4;
}
.fs-asean-foot span {
  font-size: 10px;
  color: rgba(247, 241, 230, 0.58);
}

/* 吉利 */
.fs-geely {
  padding: 13px 14px 10px;
  gap: 10px;
}
.fs-jobs {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.fs-jobs li {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card);
}
.fs-job-kind {
  align-self: flex-start;
  font-size: 10px;
  font-weight: 700;
  color: var(--blue);
  background: var(--blue-soft);
  padding: 2px 7px;
  border-radius: 999px;
}
.fs-jobs b {
  font-size: 12.5px;
  color: var(--ink);
  line-height: 1.45;
}
.fs-jobs em {
  font-size: 10.5px;
  font-style: normal;
  color: var(--sub);
}
.fs-jobs i {
  font-size: 10px;
  font-style: normal;
  color: var(--mute);
}
/* 计数条：数字压后做证据，和站内 .sr-kpi 同一套「大—微」对比 */
.fs-counts {
  display: flex;
  grid-column: 1 / -1;
  gap: 18px;
  margin: auto 0 0;
  padding-top: 9px;
  border-top: 1px solid var(--line);
}
.fs-counts div {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}
.fs-counts b {
  font-size: 17px;
  font-weight: 800;
  letter-spacing: -0.4px;
  color: var(--ink);
}
.fs-counts span {
  font-size: 10px;
  color: var(--mute);
}

/* 小栖（夜戏格） */
.fs-xq {
  display: flex;
  gap: 12px;
  padding: 13px 14px;
}
.fs-xq-side {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}
.fs-xq-side img {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  object-fit: cover;
}
.fs-xq-side b {
  font-size: 11px;
  color: #fffcf4;
}
.fs-qa {
  min-width: 0;
  flex: 1;
}
.fs-q {
  margin: 0 0 7px;
  font-size: 12px;
  color: #fffcf4;
  line-height: 1.5;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.fs-steps {
  margin: 0;
  padding-left: 15px;
  color: rgba(247, 241, 230, 0.74);
  font-size: 10px;
  line-height: 1.6;
}
.fs-steps li {
  margin-bottom: 2px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.fs-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin: 9px 0 0;
  padding: 8px 0 0;
  list-style: none;
  border-top: 1px solid rgba(247, 241, 230, 0.16);
}
.fs-meta li {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.fs-meta b {
  font-size: 9.5px;
  color: rgba(247, 241, 230, 0.5);
  font-weight: 600;
}
.fs-meta span {
  font-size: 10.5px;
  color: #fffcf4;
  line-height: 1.5;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

/* 格脚：时刻 + 标题 + 说明 + 入口 */
.fs-foot {
  position: relative;
  z-index: 3;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px 16px;
}
.fs-time {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.6px;
  color: var(--orange);
}
/* 画格号：让七个格读起来是同一卷片上的 01—07，而不是七张散卡 */
.fs-time i {
  color: var(--mute);
  font-size: 9.5px;
  font-style: normal;
  font-weight: 600;
  letter-spacing: 0.8px;
}
.fs-foot h3 {
  margin: 0;
  font-size: 17px;
  color: var(--ink);
  letter-spacing: -0.2px;
}
.fs-foot p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--sub);
}
.fs-cta {
  align-self: flex-start;
  margin-top: auto;
  padding: 9px 18px;
  border-radius: 999px;
  background: var(--blue);
  color: #fff;
  font-size: 13.5px;
  font-weight: 600;
  transition: 0.2s;
}
.fs-cta:hover {
  background: var(--blue-2);
}

/* 底部时刻标签条 */
.film-times {
  display: flex;
  gap: 6px;
  margin-top: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}
.film-times::-webkit-scrollbar {
  display: none;
}
.film-times button {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1 0 auto;
  min-width: 96px;
  padding: 9px 12px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: 0.2s;
}
.film-times button:hover {
  background: rgba(255, 252, 244, 0.7);
}
.film-times button.on {
  background: var(--card);
  border-color: var(--line);
  box-shadow: var(--sh);
}
.film-times b {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 11px;
  color: var(--mute);
  font-variant-numeric: tabular-nums;
}
.film-times button.on b {
  color: var(--orange);
}
.film-times span {
  font-size: 12.5px;
  color: var(--sub);
  white-space: nowrap;
}
.film-times button.on span {
  color: var(--ink);
  font-weight: 600;
}

@media (max-width: 980px) {
  .film-head {
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
  }
  .film-nav {
    margin-left: 0;
    justify-content: space-between;
  }
}

@media (max-width: 720px) {
  /* 手机一格一屏，画格各按自己内容高矮，不再被旁边那格拉成一条长白框 */
  .film-track {
    align-items: start;
  }
  /* 手机上一格就是一屏，时刻条换成上面的刻度点，省下两行高度 */
  .film-times {
    display: none;
  }
  .film-sec {
    padding-bottom: 40px;
  }
  .film-head h2 {
    font-size: 21px;
  }
  /* 箭头在窄屏没用，位置留给手势 */
  .film-arrow {
    display: none;
  }
  .film-ticks {
    margin: 0 auto;
  }
  .fs-cell {
    width: 88vw;
  }
  .fs-cell::after {
    font-size: 42px;
    bottom: 128px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .film-track {
    scroll-behavior: auto;
  }
  .fs-cell {
    transition: none;
  }
  .fs-cell:hover {
    transform: none;
  }
  .fs-caret {
    animation: none;
  }
}
</style>
