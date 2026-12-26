<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useDetailStore } from '../../stores/detail'
import { useSiteStore } from '../../stores/site'
import { useUserStore } from '../../stores/user'
import { DAYN, SLOT_TIME } from '../../lib/timetable'
import { publicSourceLabel } from '../../lib/presentation'

const site = useSiteStore()
const user = useUserStore()
const detail = useDetailStore()

const base = import.meta.env.BASE_URL || '/'
const xiaoqiImg = `${base}img/brand/xiaoqi.png`
const sceneTimes = ['07:50', '12:10', '15:30', '21:00']
// 免费素材（Mixkit Stock Video Free License），见 HOME-LAB.md 的素材出处
const sceneMedia = {
  morning: {
    video: `${base}media/story/morning-campus-1080-web.mp4`,
    poster: `${base}media/story/morning-campus-1080.jpg`,
  },
  lunch: {
    video: `${base}media/story/lunch-food-1080-web.mp4`,
    poster: `${base}media/story/lunch-food-1080.jpg`,
  },
  errand: {
    video: `${base}media/story/afternoon-desk-1080-web.mp4`,
    poster: `${base}media/story/afternoon-desk-1080.jpg`,
  },
  night: {
    video: `${base}media/story/night-park-1080-web.mp4`,
    poster: `${base}media/story/night-park-1080.jpg`,
  },
}

const root = ref<HTMLElement | null>(null)
const active = ref(0)
const reduced = ref(false)
const lunchSpin = ref(0)

const todayIndex = (new Date().getDay() + 6) % 7
const todayDay = todayIndex + 1
const todayName = `周${DAYN[todayIndex]}`
const week = computed(() => user.timetable.week || 1)
const hasTimetable = computed(() => Boolean(user.timetable.list?.length))
const todayLessons = computed(() =>
  (user.timetable.list || [])
    .filter((lesson) => lesson.day === todayDay && (!lesson.w?.length || lesson.w.includes(week.value)))
    .slice()
    .sort((a, b) => a.s - b.s),
)
const nextLesson = computed(() => todayLessons.value[0] || null)

function slotStart(slot: number): string {
  return (SLOT_TIME[slot - 1] || '').split('-')[0] || '—'
}

function asset(path: string): string {
  if (!path) return ''
  if (/^(?:https?:)?\/\//.test(path) || path.startsWith('/')) return path
  return `${base}${path.replace(/^\/+/, '')}`
}

const dishIds = [10, 28, 31, 42, 49]
const dishPool = computed(() =>
  site.dishes.filter((dish) => Boolean(dish.img) && dishIds.includes(Number(dish.i))),
)
const boardDishes = computed(() => {
  const pool = dishPool.value
  if (!pool.length) return []
  const offset = lunchSpin.value % pool.length
  return Array.from({ length: Math.min(4, pool.length) }, (_, index) => pool[(offset + index) % pool.length])
})
function spinLunch(): void {
  if (dishPool.value.length > 1) lunchSpin.value += 1
}
function openDish(id: number): void {
  detail.openDish(Number(id))
}

const leaveDoc = computed(() => site.docs.find((item) => item.id === 'doc-leave') || site.docs[0] || null)
const leaveTitle = computed(() => leaveDoc.value?.t || '请假怎么办理（含病假/事假/公假）')
const leaveSource = computed(() => publicSourceLabel(leaveDoc.value?.s?.title || '学校公开文件'))
const leaveMaterials = ['《个人请假申请书》', '《家长知情同意书》', '学院请假条']
const guideCount = computed(() => site.docsCount ?? site.docs.length ?? 0)

const sceneNames = ['早八', '午饭', '办事', '夜晚']
const sceneThemes = ['dark', 'light', 'light', 'dark']
const stageClass = computed(() => `theme-${sceneThemes[active.value] || 'dark'}`)

let ticking = false
function updateScene(): void {
  const el = root.value
  if (!el) return
  const top = el.getBoundingClientRect().top + window.scrollY
  const per = window.innerHeight || 1
  const y = window.scrollY - top
  const hidePet = y >= 0 && y < el.offsetHeight
  document.body.classList.toggle('showreel-pinned', hidePet)
  const total = Math.max(1, el.offsetHeight - window.innerHeight)
  const progress = Math.min(1, Math.max(0, y / total))
  el.style.setProperty('--story-progress', progress.toFixed(4))
  if (reduced.value) return
  const index = Math.min(3, Math.max(0, Math.floor((y + 2) / per)))
  if (index !== active.value) active.value = index
}
function onScroll(): void {
  if (ticking) return
  ticking = true
  window.requestAnimationFrame(() => {
    ticking = false
    updateScene()
  })
}
function syncHeaderHeight(): void {
  const header = document.querySelector<HTMLElement>('.hdr')
  if (!header || !root.value) return
  root.value.style.setProperty('--mobile-header-h', `${Math.ceil(header.getBoundingClientRect().height)}px`)
}
function onResize(): void {
  syncHeaderHeight()
  onScroll()
}
function goScene(index: number): void {
  const el = root.value
  if (!el) return
  const top = el.getBoundingClientRect().top + window.scrollY
  window.scrollTo({ top: top + index * window.innerHeight + 4, behavior: reduced.value ? 'auto' : 'smooth' })
}
onMounted(() => {
  reduced.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  syncHeaderHeight()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onResize)
  updateScene()
})
onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('resize', onResize)
  document.body.classList.remove('showreel-pinned')
})
</script>

<template>
  <section ref="root" class="daystory" :class="{ 'is-reduced': reduced }" aria-label="数科云栖校园的一天">
    <div class="daystory-stage" :class="stageClass">
      <div class="daystory-progress" aria-hidden="true"><i></i></div>
      <div class="daystory-chrome" aria-hidden="true">
        <div class="dc-brand">
          <i class="dc-rec"></i>
          <span>校园的一天</span>
          <small>ONE DAY AT SHUKE YUNQI</small>
        </div>
        <div class="dc-clock">
          <small>SCENE {{ active + 1 }} / 4</small>
          <b>{{ sceneTimes[active] }}</b>
        </div>
      </div>

      <!-- 01 · 早八 -->
      <article class="daystory-act act-morning" :class="{ 'is-current': active === 0 }">
        <img class="act-fallback" :src="sceneMedia.morning.poster" alt="" aria-hidden="true" />
        <video
          v-if="active === 0 && !reduced"
          class="act-video"
          :poster="sceneMedia.morning.poster"
          muted
          loop
          playsinline
          autoplay
          preload="metadata"
          disablepictureinpicture
          aria-hidden="true"
        >
          <source :src="sceneMedia.morning.video" type="video/mp4" />
        </video>
        <div class="morning-shade" aria-hidden="true"></div>
        <div class="container act-inner act-inner--morning">
          <div class="story-copy story-copy--light">
            <p class="story-eyebrow"><span>07:50</span> 早八还有 30 分钟 <i>01 / 04</i></p>
            <h2>先别慌，<br /><em>教室在几楼？</em></h2>
            <p class="story-lead">
              课表已经告诉你下一节几点、在哪栋楼。<br />找不到路？从校门到教室的路线，也能直接看。
            </p>
            <div class="story-ctas">
              <RouterLink class="story-pill story-pill--light" to="/timetable"
                >看我的课表 <span>→</span></RouterLink
              >
              <RouterLink class="story-pill story-pill--ghost" to="/campus"
                >校园地图 <span>↗</span></RouterLink
              >
            </div>
          </div>
          <aside class="morning-card">
            <div class="mc-head">
              <span>今天 · 第 {{ week }} 周</span>
              <span class="mc-live"><i></i>{{ todayName }}</span>
            </div>
            <template v-if="nextLesson">
              <div class="mc-time">{{ slotStart(nextLesson.s) }}</div>
              <h3>{{ nextLesson.n }}</h3>
              <p class="mc-room">{{ nextLesson.r || '地点待定' }}</p>
              <div class="mc-foot">
                <span>今天的课</span>
                <span>{{ todayLessons.length }} 节</span>
              </div>
            </template>
            <template v-else>
              <div class="mc-empty-title">{{ hasTimetable ? '今天没有课' : '课表还没有导入' }}</div>
              <p class="mc-empty-text">
                {{
                  hasTimetable
                    ? '去校园里走走吧，或者看看本周还有什么安排。'
                    : '导入课表后，这里会显示下一节的时间、课程和教室。'
                }}
              </p>
              <RouterLink class="mc-empty-link" to="/timetable">
                {{ hasTimetable ? '看本周课表 →' : '去导入课表 →' }}
              </RouterLink>
            </template>
          </aside>
        </div>
      </article>

      <!-- 02 · 午饭 -->
      <article class="daystory-act act-lunch" :class="{ 'is-current': active === 1 }">
        <img class="act-fallback" :src="sceneMedia.lunch.poster" alt="" aria-hidden="true" />
        <video
          v-if="active === 1 && !reduced"
          class="act-video"
          :poster="sceneMedia.lunch.poster"
          muted
          loop
          playsinline
          autoplay
          preload="metadata"
          disablepictureinpicture
          aria-hidden="true"
        >
          <source :src="sceneMedia.lunch.video" type="video/mp4" />
        </video>
        <div class="act-shade act-shade--lunch" aria-hidden="true"></div>
        <div class="container act-inner act-inner--lunch">
          <div class="story-copy">
            <p class="story-eyebrow"><span>12:10</span> 下课铃响 <i>02 / 04</i></p>
            <h2>午饭，<br /><em>不用靠猜。</em></h2>
            <p class="story-lead">{{ site.dishCount ?? '—' }} 道菜，按档口、口味、距离排开。先看图。</p>
            <div class="story-ctas">
              <RouterLink class="story-pill story-pill--blue" to="/food"
                >去食堂菜单 <span>→</span></RouterLink
              >
              <button class="story-pill story-pill--outline" type="button" @click="spinLunch">
                换一换 <span>↻</span>
              </button>
            </div>
            <p class="story-note">每道菜都来自真实档口。点开图片，可以看搜索和菜名详情。</p>
          </div>
          <div class="dish-board" aria-label="真实菜品图">
            <button
              v-for="dish in boardDishes"
              :key="dish.i"
              type="button"
              class="dish-tile"
              :aria-label="`查看菜品：${dish.n}`"
              @click="openDish(dish.i)"
            >
              <img :src="asset(dish.img)" :alt="dish.n" loading="lazy" />
              <span class="dish-meta">
                <b>{{ dish.n }}</b>
                <small>{{ dish.shopName }}</small>
              </span>
            </button>
          </div>
        </div>
      </article>

      <!-- 03 · 办事 -->
      <article class="daystory-act act-errand" :class="{ 'is-current': active === 2 }">
        <img class="act-fallback" :src="sceneMedia.errand.poster" alt="" aria-hidden="true" />
        <video
          v-if="active === 2 && !reduced"
          class="act-video"
          :poster="sceneMedia.errand.poster"
          muted
          loop
          playsinline
          autoplay
          preload="metadata"
          disablepictureinpicture
          aria-hidden="true"
        >
          <source :src="sceneMedia.errand.video" type="video/mp4" />
        </video>
        <div class="act-shade act-shade--errand" aria-hidden="true"></div>
        <div class="container act-inner act-inner--errand">
          <div class="story-copy">
            <p class="story-eyebrow"><span>15:30</span> 去辅导员办公室前 <i>03 / 04</i></p>
            <h2>材料要带什么？<br /><em>一次说清。</em></h2>
            <p class="story-lead">{{ guideCount }} 条办事流程：带什么、去哪办、找谁，每条都能点回原文。</p>
            <div class="story-ctas">
              <RouterLink class="story-pill story-pill--blue" to="/campus?tab=guide"
                >打开办事指南 <span>→</span></RouterLink
              >
              <RouterLink class="story-pill story-pill--outline" to="/xiaoqi"
                >问小栖 <span>↗</span></RouterLink
              >
            </div>
          </div>
          <div class="paper-stack">
            <div class="paper-sheet paper-sheet--back" aria-hidden="true"></div>
            <div class="paper-sheet paper-sheet--mid" aria-hidden="true"></div>
            <div class="paper-sheet paper-sheet--main">
              <div class="paper-head">
                <span>办事指南 · 材料清单</span>
                <span class="paper-stamp">提前 3 小时</span>
              </div>
              <h3>{{ leaveTitle }}</h3>
              <ul class="checklist">
                <li v-for="material in leaveMaterials" :key="material">
                  <i aria-hidden="true"></i><span>{{ material }}</span>
                </li>
              </ul>
              <div class="paper-foot">
                <span>找辅导员办理</span>
                <span>材料按原件要求准备</span>
              </div>
              <p class="paper-source">出处：{{ leaveSource }}</p>
            </div>
          </div>
        </div>
      </article>

      <!-- 04 · 夜晚 -->
      <article class="daystory-act act-night" :class="{ 'is-current': active === 3 }">
        <img class="act-fallback" :src="sceneMedia.night.poster" alt="" aria-hidden="true" />
        <video
          v-if="active === 3 && !reduced"
          class="act-video"
          :poster="sceneMedia.night.poster"
          muted
          loop
          playsinline
          autoplay
          preload="metadata"
          disablepictureinpicture
          aria-hidden="true"
        >
          <source :src="sceneMedia.night.video" type="video/mp4" />
        </video>
        <div class="act-shade act-shade--night" aria-hidden="true"></div>
        <div class="night-glow" aria-hidden="true"></div>
        <div class="container act-inner act-inner--night">
          <div class="story-copy story-copy--light">
            <p class="story-eyebrow"><span>21:00</span> 夜里的最后一个问题 <i>04 / 04</i></p>
            <h2>还有问题？<br /><em>问小栖。</em></h2>
            <p class="story-lead">奖学金、入团、办事、选课、吉利校招……把问题说出来，答案带出处。</p>
            <div class="story-ctas">
              <RouterLink class="story-pill story-pill--orange" to="/xiaoqi"
                >问小栖 <span>→</span></RouterLink
              >
              <RouterLink class="story-pill story-pill--ghost" to="/geely"
                >吉利专区 <span>↗</span></RouterLink
              >
            </div>
          </div>
          <div class="chat-scene">
            <img class="chat-mascot" :src="xiaoqiImg" alt="小栖" loading="lazy" />
            <div class="chat-bubble chat-bubble--q">入团申请书怎么写？</div>
            <div class="chat-bubble chat-bubble--a">
              <span class="chat-who">小栖</span>
              <p>先看材料清单，再按格式写。要不要我把步骤和原文一起给你？</p>
            </div>
            <div class="chat-input" aria-hidden="true"><span>问问小栖…</span><i>↑</i></div>
          </div>
        </div>
      </article>

      <nav class="daystory-rail" role="tablist" aria-label="切换故事章节">
        <button
          v-for="(name, index) in sceneNames"
          :key="name"
          type="button"
          role="tab"
          class="rail-step"
          :aria-selected="active === index"
          :aria-label="`跳到第 ${index + 1} 幕：${name}`"
          :class="{ 'is-on': active === index }"
          @click="goScene(index)"
        >
          <span class="rail-no">0{{ index + 1 }}</span>
          <span class="rail-text"
            ><b>{{ sceneTimes[index] }}</b
            ><small>{{ name }}</small></span
          >
        </button>
      </nav>
    </div>
  </section>
</template>

<style scoped>
.daystory {
  position: relative;
  height: 500svh;
  background: #0e2038;
}

.daystory-stage {
  position: sticky;
  top: 0;
  height: 100svh;
  overflow: hidden;
}

/* 电影感顶层：滚动进度、片头信息、章节轨、颗粒与暗角 */
.daystory-stage::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 4;
  background: radial-gradient(ellipse at center, transparent 55%, rgba(3, 12, 25, 0.28) 100%);
  pointer-events: none;
}
.daystory-stage::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 4;
  background-image: radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px);
  background-size: 3px 3px;
  opacity: 0.18;
  mix-blend-mode: overlay;
  pointer-events: none;
}
.daystory-progress {
  position: absolute;
  top: 73px;
  right: 0;
  left: 0;
  z-index: 8;
  height: 2px;
  background: rgba(255, 255, 255, 0.14);
  pointer-events: none;
}
.daystory-progress i {
  display: block;
  width: calc(var(--story-progress, 0) * 100%);
  height: 100%;
  background: linear-gradient(90deg, #f2c58e, #fffdf8);
  transition: width 0.12s linear;
}

.daystory-chrome {
  position: absolute;
  top: 86px;
  right: clamp(26px, 4vw, 64px);
  left: clamp(26px, 4vw, 64px);
  z-index: 6;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  color: #fffdf8;
  text-shadow: 0 2px 16px rgba(3, 12, 25, 0.45);
  pointer-events: none;
}
.dc-brand {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 1.5px;
}
.dc-brand small {
  margin-left: 4px;
  color: currentColor;
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 2px;
  opacity: 0.5;
}
.dc-rec {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: #f0a25f;
  box-shadow: 0 0 0 3px rgba(240, 162, 95, 0.18);
  animation: dc-rec 2.2s ease-in-out infinite;
}
.dc-clock {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}
.dc-clock small {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 2px;
  opacity: 0.58;
}
.dc-clock b {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(23px, 2vw, 30px);
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.6px;
  font-variant-numeric: tabular-nums;
}
.daystory-stage.theme-light .daystory-chrome {
  color: var(--blue);
  text-shadow: none;
}
.daystory-stage.theme-light .daystory-progress {
  background: rgba(23, 63, 122, 0.14);
}
.daystory-stage.theme-light .daystory-progress i {
  background: linear-gradient(90deg, var(--orange), #e5a55f);
}
@keyframes dc-rec {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.38;
  }
}

.daystory-act {
  position: absolute;
  inset: 0;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity 0.55s ease,
    visibility 0.55s ease;
}

.daystory-act.is-current {
  z-index: 1;
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
}

/* 四幕实拍背景：视频只在当前幕挂载，首尾用真实照片兜底 */
.act-fallback,
.act-video {
  position: absolute;
  inset: 0;
  z-index: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}
.act-morning .act-fallback,
.act-morning .act-video {
  filter: saturate(0.82) brightness(0.7) contrast(1.05);
}
.act-lunch .act-fallback,
.act-lunch .act-video {
  filter: saturate(0.94) brightness(1.02);
}
.act-errand .act-fallback,
.act-errand .act-video {
  filter: saturate(0.8) brightness(1.06) sepia(0.14);
}
.act-night .act-fallback,
.act-night .act-video {
  filter: saturate(0.9) brightness(0.72);
}
.act-morning.is-current .act-video,
.act-morning.is-current .act-fallback,
.act-lunch.is-current .act-video,
.act-lunch.is-current .act-fallback,
.act-errand.is-current .act-video,
.act-errand.is-current .act-fallback,
.act-night.is-current .act-video,
.act-night.is-current .act-fallback {
  animation: story-zoom 16s ease-out both;
}
@keyframes story-zoom {
  from {
    transform: scale(1.025);
  }
  to {
    transform: scale(1.11);
  }
}

.act-shade {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}
.act-shade--lunch {
  background:
    linear-gradient(
      90deg,
      rgba(247, 241, 229, 0.98) 0%,
      rgba(247, 241, 229, 0.93) 35%,
      rgba(247, 241, 229, 0.6) 68%,
      rgba(247, 241, 229, 0.3) 100%
    ),
    linear-gradient(0deg, rgba(247, 241, 229, 0.35), transparent 42%);
}
.act-shade--errand {
  background:
    linear-gradient(
      90deg,
      rgba(247, 241, 229, 0.98) 0%,
      rgba(247, 241, 229, 0.94) 40%,
      rgba(247, 241, 229, 0.62) 72%,
      rgba(247, 241, 229, 0.36) 100%
    ),
    linear-gradient(0deg, rgba(247, 241, 229, 0.3), transparent 40%);
}
.act-shade--night {
  background:
    linear-gradient(
      90deg,
      rgba(6, 17, 34, 0.95) 0%,
      rgba(6, 17, 34, 0.88) 38%,
      rgba(6, 17, 34, 0.4) 74%,
      rgba(6, 17, 34, 0.58) 100%
    ),
    linear-gradient(0deg, rgba(6, 17, 34, 0.65), transparent 45%);
}

.act-inner {
  position: relative;
  z-index: 3;
  height: 100%;
  padding-top: 126px;
  padding-bottom: 86px;
}

.story-copy {
  max-width: 600px;
  position: relative;
  z-index: 2;
}

.story-copy--light {
  color: #fffdf8;
}

.story-copy--light .story-lead {
  color: rgba(255, 253, 248, 0.76);
}

.story-eyebrow {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 18px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1.7px;
  text-transform: uppercase;
  color: var(--orange);
}

.story-copy--light .story-eyebrow {
  color: #f2c58e;
}

.story-eyebrow span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 56px;
  padding: 4px 9px;
  border-radius: 6px;
  background: var(--orange);
  color: #fff;
  letter-spacing: 0.5px;
}

.story-copy--light .story-eyebrow span {
  background: #f2c58e;
  color: #11243c;
}

.story-eyebrow i {
  margin-left: auto;
  font-style: normal;
  color: currentColor;
  opacity: 0.5;
  letter-spacing: 1.4px;
}

.story-copy h2 {
  margin: 0 0 22px;
  font-size: clamp(50px, 5.3vw, 80px);
  line-height: 1.08;
  letter-spacing: -2.6px;
  font-weight: 900;
}

.story-copy h2 em {
  font-family: 'Noto Serif SC', 'Songti SC', 'SimSun', Georgia, serif;
  font-style: normal;
  font-weight: 700;
  letter-spacing: -1.8px;
}

.story-lead {
  max-width: 490px;
  margin: 0;
  font-size: 15px;
  line-height: 1.9;
  color: var(--sub);
}

.story-ctas {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 28px;
}

.story-pill {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  min-height: 45px;
  padding: 0 21px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  transition:
    transform 0.18s ease,
    background 0.18s ease;
}

.story-pill:hover {
  transform: translateY(-2px);
}

.story-pill span {
  font-size: 16px;
}

.story-pill--light {
  background: #fffdf8;
  color: var(--blue);
}

.story-pill--ghost {
  border-color: rgba(255, 255, 255, 0.36);
  color: #fffdf8;
  background: rgba(255, 255, 255, 0.06);
}

.story-pill--blue {
  background: var(--blue);
  color: #fff;
}

.story-pill--outline {
  border-color: rgba(23, 63, 122, 0.26);
  color: var(--blue);
  background: rgba(255, 255, 255, 0.52);
}

.story-pill--orange {
  background: var(--orange);
  color: #fff;
}

.story-note {
  margin: 16px 0 0;
  color: var(--mute);
  font-size: 11.5px;
}

/* 01 · 早八 */
.act-morning {
  background: #071a2d;
}

.act-morning::before {
  content: '07:50';
  position: absolute;
  right: -10px;
  bottom: -44px;
  z-index: 2;
  color: rgba(255, 255, 255, 0.075);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(170px, 25vw, 360px);
  font-weight: 700;
  line-height: 0.8;
  letter-spacing: -10px;
  pointer-events: none;
}

.morning-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
  filter: saturate(0.86) brightness(0.88);
  transform: scale(1.025);
}

.morning-shade {
  position: absolute;
  inset: 0;
  z-index: 1;
  background:
    linear-gradient(
      90deg,
      rgba(5, 19, 35, 0.95) 0%,
      rgba(6, 22, 40, 0.82) 34%,
      rgba(6, 22, 40, 0.24) 67%,
      rgba(6, 22, 40, 0.38) 100%
    ),
    linear-gradient(0deg, rgba(5, 19, 35, 0.58) 0%, transparent 44%);
}

.act-inner--morning {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(290px, 340px);
  align-items: center;
  gap: 56px;
}

.morning-card {
  width: 100%;
  justify-self: end;
  padding: 27px 28px 22px;
  border: 1px solid rgba(255, 255, 255, 0.65);
  border-radius: 22px;
  background: rgba(255, 252, 244, 0.94);
  color: var(--ink);
  box-shadow: 0 28px 70px -28px rgba(0, 0, 0, 0.46);
  backdrop-filter: blur(10px);
}

.mc-head,
.mc-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--mute);
  font-size: 11px;
  letter-spacing: 0.4px;
}

.mc-live {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.mc-live i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--orange);
}

.mc-time {
  margin-top: 22px;
  color: var(--blue);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 52px;
  line-height: 1;
  letter-spacing: -2px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.morning-card h3 {
  margin: 10px 0 5px;
  font-size: 22px;
  line-height: 1.35;
}

.mc-room {
  margin: 0;
  color: var(--sub);
  font-size: 14px;
}

.mc-foot {
  margin-top: 22px;
  padding-top: 13px;
  border-top: 1px dashed var(--line);
  color: var(--blue);
  font-weight: 700;
}

.mc-empty-title {
  margin: 22px 0 7px;
  font-size: 25px;
  font-weight: 800;
  line-height: 1.35;
}

.mc-empty-text {
  margin: 0;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.75;
}

.mc-empty-link {
  display: inline-flex;
  margin-top: 16px;
  color: var(--blue);
  font-size: 12.5px;
  font-weight: 700;
}

/* 02 · 午饭 */
.act-lunch {
  overflow: hidden;
  background:
    radial-gradient(circle at 88% 18%, rgba(196, 104, 28, 0.13), transparent 28%),
    radial-gradient(circle at 8% 84%, rgba(23, 63, 122, 0.08), transparent 28%), var(--bg);
  color: var(--ink);
}

.act-lunch::before {
  content: '12:10';
  position: absolute;
  right: -24px;
  bottom: -52px;
  z-index: 2;
  color: rgba(196, 104, 28, 0.055);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(170px, 25vw, 360px);
  font-weight: 700;
  line-height: 0.8;
  letter-spacing: -10px;
  pointer-events: none;
}

.act-inner--lunch {
  display: grid;
  grid-template-columns: minmax(0, 0.86fr) minmax(0, 1.14fr);
  align-items: center;
  gap: 58px;
}

.act-lunch .story-eyebrow span {
  background: var(--orange);
}

.dish-board {
  display: grid;
  grid-template-columns: 1.12fr 0.88fr;
  grid-template-rows: repeat(3, minmax(0, 1fr));
  gap: 13px;
  width: 100%;
  height: min(590px, 69vh);
  min-height: 420px;
}

.dish-tile {
  position: relative;
  display: block;
  min-width: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 19px;
  background: #d9cdbb;
  box-shadow: 0 16px 34px -24px rgba(49, 32, 12, 0.6);
  text-align: left;
  cursor: pointer;
}

.dish-tile:nth-child(1) {
  grid-row: span 2;
}

.dish-tile:nth-child(4) {
  grid-column: 1 / -1;
}

.dish-tile img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.6s ease;
}

.dish-tile:hover img {
  transform: scale(1.06);
}

.dish-tile::after {
  content: '';
  position: absolute;
  inset: 45% 0 0;
  background: linear-gradient(transparent, rgba(5, 15, 25, 0.82));
  pointer-events: none;
}

.dish-meta {
  position: absolute;
  left: 16px;
  right: 12px;
  bottom: 13px;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: #fff;
}

.dish-meta b {
  font-size: 16px;
  font-weight: 800;
  line-height: 1.25;
}

.dish-meta small {
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.75);
}

/* 03 · 办事 */
.act-errand {
  overflow: hidden;
  background:
    radial-gradient(rgba(23, 63, 122, 0.15) 1px, transparent 1.5px) 0 0 / 26px 26px,
    linear-gradient(120deg, #f4ecdd 0%, #f8f2e7 54%, #eee5d4 100%);
  color: var(--ink);
}

.act-errand::before {
  content: '';
  position: absolute;
  top: -130px;
  right: -90px;
  width: 380px;
  height: 380px;
  border-radius: 50%;
  border: 70px solid rgba(196, 104, 28, 0.055);
  pointer-events: none;
  z-index: 2;
}
.act-errand::after {
  content: '15:30';
  position: absolute;
  bottom: -48px;
  left: -16px;
  z-index: 2;
  color: rgba(23, 63, 122, 0.065);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(170px, 25vw, 360px);
  font-weight: 700;
  line-height: 0.8;
  letter-spacing: -10px;
  pointer-events: none;
}

.act-inner--errand {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
  gap: 48px;
}

.paper-stack {
  position: relative;
  justify-self: end;
  width: min(100%, 540px);
  padding: 18px 0 0;
}

.paper-sheet {
  position: absolute;
  inset: 0;
  border-radius: 14px;
  background: #fdf8ec;
  border: 1px solid rgba(119, 92, 54, 0.16);
  box-shadow: 0 25px 42px -30px rgba(71, 46, 14, 0.55);
}

.paper-sheet--back {
  transform: translate(26px, -12px) rotate(4deg);
  background: #eee0c8;
  opacity: 0.75;
}

.paper-sheet--mid {
  transform: translate(13px, -4px) rotate(1.5deg);
  background: #f6eddb;
}

.paper-sheet--main {
  position: relative;
  inset: auto;
  padding: 30px 33px 25px;
  transform: rotate(-1.2deg);
  box-shadow: 0 30px 56px -32px rgba(64, 40, 12, 0.62);
}

.paper-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--mute);
  font-size: 11px;
  letter-spacing: 1px;
}

.paper-stamp {
  padding: 4px 10px;
  border: 1px solid rgba(196, 104, 28, 0.55);
  border-radius: 5px;
  color: var(--orange);
  font-weight: 700;
  letter-spacing: 0;
  transform: rotate(2deg);
}

.paper-sheet h3 {
  margin: 17px 0 12px;
  font-size: 24px;
  line-height: 1.38;
  letter-spacing: -0.5px;
}

.checklist {
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--line);
}

.checklist li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 0;
  border-bottom: 1px dashed var(--line);
  font-size: 14px;
}

.checklist i {
  width: 19px;
  height: 19px;
  flex: 0 0 auto;
  border: 2px solid #9db3d1;
  border-radius: 5px;
  background: #fffdf7;
}

.paper-foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  margin-top: 16px;
  color: var(--blue);
  font-size: 12px;
  font-weight: 700;
}

.paper-source {
  margin: 14px 0 0;
  color: var(--mute);
  font-size: 10.5px;
  line-height: 1.5;
}

/* 04 · 夜晚 */
.act-night {
  overflow: hidden;
  background:
    radial-gradient(circle at 84% 44%, rgba(65, 117, 182, 0.42), transparent 28%),
    linear-gradient(140deg, #0b182c 0%, #102b4d 44%, #173f7a 100%);
  color: #fffdf8;
}

.act-night::before {
  content: '21:00';
  position: absolute;
  left: -16px;
  bottom: -54px;
  z-index: 2;
  color: rgba(255, 255, 255, 0.035);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(170px, 25vw, 360px);
  font-weight: 700;
  letter-spacing: -10px;
  line-height: 0.8;
  pointer-events: none;
}

.night-glow {
  position: absolute;
  top: 12%;
  right: 10%;
  width: 430px;
  height: 430px;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 50%;
  box-shadow:
    0 0 0 32px rgba(255, 255, 255, 0.02),
    0 0 0 88px rgba(255, 255, 255, 0.018);
  pointer-events: none;
  z-index: 2;
}

.act-inner--night {
  display: grid;
  grid-template-columns: minmax(0, 0.88fr) minmax(0, 1.12fr);
  align-items: center;
  gap: 64px;
}

.chat-scene {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 13px;
  min-height: 420px;
  padding: 42px 10px 42px 130px;
}

.chat-mascot {
  position: absolute;
  left: 0;
  bottom: 12px;
  z-index: 2;
  width: 180px;
  height: 180px;
  padding: 6px;
  border-radius: 50%;
  background: #fffdf8;
  box-shadow: 0 24px 42px -22px rgba(0, 0, 0, 0.55);
  object-fit: contain;
}

.chat-bubble {
  position: relative;
  z-index: 1;
  padding: 16px 20px;
  border-radius: 19px;
  font-size: 14px;
  line-height: 1.7;
}

.chat-bubble--q {
  align-self: flex-end;
  max-width: 360px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-bottom-right-radius: 5px;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 253, 248, 0.92);
}

.chat-bubble--a {
  align-self: flex-start;
  max-width: 390px;
  border-bottom-left-radius: 5px;
  background: #fffaf2;
  color: var(--ink);
  box-shadow: 0 22px 45px -25px rgba(0, 0, 0, 0.55);
}

.chat-who {
  display: block;
  margin-bottom: 4px;
  color: var(--orange);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1px;
}

.chat-bubble p {
  margin: 0;
}

.chat-input {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  align-self: flex-end;
  width: min(100%, 400px);
  margin-top: 8px;
  padding: 13px 15px 13px 19px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 14px;
  background: rgba(4, 15, 29, 0.4);
  color: rgba(255, 255, 255, 0.55);
  font-size: 12.5px;
}

.chat-input i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 31px;
  height: 31px;
  border-radius: 50%;
  background: var(--orange);
  color: #fff;
  font-style: normal;
  font-size: 17px;
}

/* progress dots */
.daystory-dots {
  position: absolute;
  bottom: 20px;
  left: 50%;
  z-index: 5;
  display: flex;
  gap: 8px;
  transform: translateX(-50%);
}

.daystory-dots button {
  position: relative;
  width: 30px;
  height: 20px;
  padding: 0;
  background: transparent;
  transition: width 0.25s ease;
}

.daystory-dots button::after {
  content: '';
  position: absolute;
  top: 8px;
  right: 0;
  left: 0;
  height: 3px;
  border-radius: 99px;
  background: rgba(255, 255, 255, 0.32);
  transition: background 0.25s ease;
}

.daystory-dots button.is-on {
  width: 46px;
}

.daystory-dots button.is-on::after {
  background: #f1b26e;
}

.daystory-stage.theme-light .daystory-dots button::after {
  background: rgba(23, 63, 122, 0.22);
}

.daystory-stage.theme-light .daystory-dots button.is-on::after {
  background: var(--orange);
}

/* 章节轨：四个时间点 + 幕名，替代原来的小圆点 */
.daystory-rail {
  position: absolute;
  bottom: 20px;
  left: 50%;
  z-index: 7;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px;
  transform: translateX(-50%);
  border: 1px solid rgba(255, 255, 255, 0.13);
  border-radius: 999px;
  background: rgba(6, 18, 34, 0.4);
  box-shadow: 0 10px 30px -18px rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(16px);
}
.rail-step {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 13px;
  border: 1px solid transparent;
  border-radius: 999px;
  color: rgba(255, 253, 248, 0.58);
  text-align: left;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    border-color 0.2s ease;
}
.rail-step:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}
.rail-step.is-on {
  border-color: rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
}
.rail-no {
  color: currentColor;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 10.5px;
  letter-spacing: 0.8px;
  opacity: 0.55;
}
.rail-step.is-on .rail-no {
  color: #f2c58e;
  opacity: 1;
}
.rail-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  line-height: 1.15;
}
.rail-text b {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.5px;
  font-variant-numeric: tabular-nums;
}
.rail-text small {
  font-size: 10px;
  letter-spacing: 0.6px;
  opacity: 0.65;
}
.rail-step.is-on small {
  opacity: 0.88;
}
.daystory-stage.theme-light .daystory-rail {
  border-color: rgba(23, 63, 122, 0.12);
  background: rgba(255, 253, 248, 0.74);
  box-shadow: 0 10px 30px -18px rgba(45, 35, 20, 0.35);
}
.daystory-stage.theme-light .rail-step {
  color: rgba(23, 63, 122, 0.55);
}
.daystory-stage.theme-light .rail-step:hover {
  background: rgba(23, 63, 122, 0.06);
  color: var(--blue);
}
.daystory-stage.theme-light .rail-step.is-on {
  border-color: rgba(23, 63, 122, 0.14);
  background: #fffdf8;
  color: var(--blue);
}
.daystory-stage.theme-light .rail-step.is-on .rail-no {
  color: var(--orange);
}

/* in-scene micro animation */
.daystory-act.is-current .story-copy {
  animation: story-copy-in 0.8s 0.04s both;
}

@keyframes story-copy-in {
  from {
    opacity: 0;
    transform: translateY(18px);
  }
}

.act-morning.is-current .morning-card {
  animation: morning-card-in 0.8s 0.12s both;
}

.act-lunch.is-current .dish-tile {
  animation: dish-in 0.65s both;
}

.act-lunch.is-current .dish-tile:nth-child(2) {
  animation-delay: 0.08s;
}

.act-lunch.is-current .dish-tile:nth-child(3) {
  animation-delay: 0.16s;
}

.act-lunch.is-current .dish-tile:nth-child(4) {
  animation-delay: 0.24s;
}

.act-errand.is-current .paper-sheet--main {
  animation: paper-in 0.8s 0.08s both;
}

.act-night.is-current .chat-bubble--q {
  animation: bubble-in 0.55s 0.12s both;
}

.act-night.is-current .chat-bubble--a {
  animation: bubble-in 0.55s 0.28s both;
}

.act-night.is-current .chat-mascot {
  animation: mascot-in 0.8s 0.1s both;
}

@keyframes morning-card-in {
  from {
    opacity: 0;
    transform: translateY(22px);
  }
}

@keyframes dish-in {
  from {
    opacity: 0;
    transform: translateY(16px) scale(0.98);
  }
}

@keyframes paper-in {
  from {
    opacity: 0;
    transform: translateY(20px) rotate(-4deg);
  }
}

@keyframes bubble-in {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
}

@keyframes mascot-in {
  from {
    opacity: 0;
    transform: translateY(18px) rotate(-5deg);
  }
}

/* static fallback for reduced motion */
.daystory.is-reduced {
  height: auto;
}

.daystory.is-reduced .daystory-stage {
  position: relative;
  height: auto;
  overflow: visible;
}

.daystory.is-reduced .daystory-act {
  position: relative;
  inset: auto;
  min-height: 100svh;
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition: none;
}

.daystory.is-reduced .daystory-dots {
  display: none;
}
.daystory.is-reduced .daystory-chrome,
.daystory.is-reduced .daystory-rail,
.daystory.is-reduced .daystory-progress {
  display: none;
}

@media (prefers-reduced-motion: reduce) {
  .daystory-act *,
  .daystory-act *::before,
  .daystory-act *::after {
    animation: none !important;
    transition: none !important;
  }
}

@media (max-width: 900px) {
  .daystory-chrome,
  .daystory-rail,
  .daystory-progress {
    display: none;
  }

  .act-video {
    display: none;
  }

  .act-morning::before,
  .act-lunch::before,
  .act-errand::after,
  .act-night::before {
    display: none;
  }

  .act-morning .morning-shade {
    background: linear-gradient(180deg, rgba(5, 19, 35, 0.92) 0%, rgba(5, 19, 35, 0.74) 100%);
  }

  .act-shade--lunch {
    background: linear-gradient(180deg, rgba(247, 241, 229, 0.96) 0%, rgba(247, 241, 229, 0.85) 100%);
  }

  .act-shade--errand {
    background: linear-gradient(180deg, rgba(247, 241, 229, 0.96) 0%, rgba(247, 241, 229, 0.86) 100%);
  }

  .act-shade--night {
    background: linear-gradient(180deg, rgba(6, 17, 34, 0.93) 0%, rgba(6, 17, 34, 0.8) 100%);
  }

  .daystory {
    height: auto;
  }

  .daystory-stage {
    position: relative;
    height: auto;
    overflow: visible;
  }

  .daystory-act {
    position: relative;
    inset: auto;
    min-height: 0;
    padding: calc(var(--mobile-header-h, 114px) + 20px) 0 56px;
    overflow: hidden;
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
  }

  .act-inner {
    height: auto;
    padding-top: 16px;
    padding-bottom: 18px;
  }

  .daystory-dots {
    display: none;
  }

  .act-inner--morning,
  .act-inner--lunch,
  .act-inner--errand,
  .act-inner--night {
    grid-template-columns: 1fr;
    gap: 34px;
  }

  .act-inner--morning .story-copy,
  .act-inner--night .story-copy {
    text-shadow: 0 2px 16px rgba(0, 0, 0, 0.4);
  }

  .morning-card,
  .paper-stack {
    justify-self: start;
    max-width: 600px;
  }

  .act-errand::before {
    width: 210px;
    height: 210px;
    top: -70px;
    right: -70px;
    border-width: 40px;
  }

  .act-errand::after {
    background: none;
  }

  .act-lunch::before {
    font-size: 200px;
  }

  .dish-board {
    height: 520px;
  }

  .chat-scene {
    min-height: 400px;
    padding-left: 110px;
  }

  .chat-mascot {
    width: 148px;
    height: 148px;
    bottom: 0;
  }

  .act-night::before {
    font-size: 180px;
  }
}

@media (max-width: 600px) {
  .story-copy h2 {
    font-size: clamp(46px, 15vw, 72px);
  }

  .act-errand .story-copy h2 {
    font-size: clamp(42px, 12.5vw, 54px);
  }

  .story-lead {
    font-size: 14px;
  }

  .act-inner--morning {
    grid-template-columns: 1fr;
  }

  .morning-card {
    width: min(100%, 340px);
  }

  .dish-board {
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1.2fr 1fr 1fr;
    height: 460px;
  }

  .dish-tile:nth-child(1) {
    grid-row: span 1;
    grid-column: 1 / -1;
  }

  .dish-tile:nth-child(4) {
    grid-column: auto;
  }

  .paper-sheet--main {
    padding: 24px 20px 20px;
  }

  .chat-scene {
    padding-left: 38px;
    padding-top: 60px;
  }

  .chat-mascot {
    left: 2px;
    top: 0;
    bottom: auto;
    width: 118px;
    height: 118px;
  }
}
</style>
