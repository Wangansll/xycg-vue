<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useSiteStore } from '../../stores/site'
import { useUserStore } from '../../stores/user'
import { showreelData } from '../../data/showreel'
import { SLOTS } from '../../lib/timetable'
import { EMBED_SITES, EMBED_TREE } from '../../lib/webEmbed'

const BEATS = 8
/** 右侧进度点，顺序与模板里的 .sr-beat 一一对应。 */
const BEAT_NAMES = ['搜索', '课表', '食堂', '地图', '东盟', '吉利', '工具', '小栖']
const MAP_W = showreelData.map.width
const MAP_H = showreelData.map.height
/** 两个出发点：一号门、二号校门。整张路网从这两点同时往外扩。 */
const GATE_KEYS = ['g1', 'g2'] as const
const GATE_COLOR: Record<(typeof GATE_KEYS)[number], string> = {
  g1: '#c4681c',
  g2: '#173f7a',
}
const WEEK_DAYS = ['周一', '周二', '周三', '周四', '周五']
/** 周表里点亮今天那一列；周末没课，整列都不亮 */
const todayCol = computed(() => {
  const day = new Date().getDay()
  return day >= 1 && day <= 5 ? day - 1 : -1
})
/** 地图上标出名字的 POI 类型：食堂、图书馆、校门，正好对应三条路线的起终点。 */
const MAP_LABEL_TYPES = new Set(['canteen', 'library', 'gate'])
/** 没导入课表时的占位课表，界面上会标「示例」。 */
const DEMO_LESSONS = [
  { d: 0, s: 0, span: 1, n: '高等数学', r: '吉贤楼 301' },
  { d: 0, s: 2, span: 1, n: '线性代数', r: '吉贤楼 205' },
  { d: 1, s: 1, span: 1, n: '数据结构', r: '吉芯楼 202' },
  { d: 1, s: 3, span: 1, n: '大学英语', r: '吉智楼 410' },
  { d: 2, s: 0, span: 1, n: '软件工程', r: '吉芯楼 202' },
  { d: 2, s: 2, span: 2, n: '计算机网络', r: '吉美楼 108' },
  { d: 3, s: 1, span: 1, n: '操作系统', r: '吉芯楼 305' },
  { d: 4, s: 0, span: 1, n: '数据库原理', r: '吉美楼 210' },
  { d: 4, s: 3, span: 1, n: '体育', r: '田径场' },
]
const LESSON_TONES = ['#e8eef8', '#f7e8d3', '#e4f1ec', '#f1e8f4', '#f6eee0']
/** 每门课左边一道竖色条，色块才有「标签」的实感，不是一块糊上去的荧光贴 */
const LESSON_ACCENTS = ['#173f7a', '#c4681c', '#1a6b50', '#7a4a8c', '#8a6a3a']

const site = useSiteStore()
const user = useUserStore()

const root = ref<HTMLElement | null>(null)
/** 当前屏号：只在跨屏那一刻变，滚动本身不再进 Vue 响应式，避免每帧 diff 整棵片子 */
const beatIndex = ref(0)
const reduced = ref(false)
/** 视口太矮，吸顶舞台撑不开——只有这种情况才退回静态排开 */
const stacked = ref(false)
/** 片子离视口还远就整块不挂：八屏 DOM、几十张图、所有监听都不进内存。
    滑到前后一屏半以内才挂上，滑出去再拆掉——不跟首屏抢，也不跟别的页面段抢 */
const near = ref(true)

const base = import.meta.env.BASE_URL || '/'
const mapImage = `${base}${showreelData.map.image}`
const xiaoqiHead = `${base}img/brand/xiaoqi-head.png?v=4`

const counts = computed(() => ({
  kb: site.kbCount ?? showreelData.counts.kb,
  flows: showreelData.counts.flows,
  dishes: site.dishCount ?? showreelData.counts.dishes,
  shops: site.shopCount ?? showreelData.counts.shops,
}))

/** 常用网站的分组与条数直接读站内那张站点表，首页不另抄一份名单，改一处两边一起变 */
const SITE_TONES: Record<string, string> = { college: 'school', asean: 'asean', geely: 'geely' }
const siteGroups = computed(() =>
  EMBED_TREE.map((node) => {
    const children = (node.children ?? []).map((child) => {
      const list = child.sites ?? []
      return { name: child.name, count: list.length, embed: list.filter((s) => s.embeddable).length }
    })
    const own = node.sites ?? []
    const count = own.length + children.reduce((sum, child) => sum + child.count, 0)
    // 能不能真的站内打开，是这张表里唯一不能吹的数字：9 个嵌得进，39 个被 iframe 拦在外面
    const embed = own.filter((s) => s.embeddable).length + children.reduce((sum, c) => sum + c.embed, 0)
    // 每组挑三个真站点名当例子，卡片里能看出这一栏到底放的是什么
    const sample = [
      ...(node.sites ?? []).map((s) => s.name),
      ...(node.children ?? []).flatMap((child) => (child.sites ?? []).map((s) => s.name)),
    ].slice(0, 3)
    return {
      key: node.key,
      name: node.name,
      count,
      embed,
      tone: SITE_TONES[node.key] ?? '',
      children,
      sample,
    }
  }),
)
const siteTotal = computed(() => EMBED_SITES.length)
/** 真能站内嵌的只有 9 个（教务、智圩、五个招聘站、微博、B 站），其余 39 个只能开新窗口 */
const siteEmbed = computed(() => EMBED_SITES.filter((s) => s.embeddable).length)
const siteOpen = computed(() => siteTotal.value - siteEmbed.value)
/** 首页只给三张专区牌留位（学校 / 东盟 / 吉利），其余四类压成一行 */
const ZONE_KEYS = ['college', 'asean', 'geely']
const siteZones = computed(() =>
  ZONE_KEYS.map((key) => siteGroups.value.find((group) => group.key === key)).filter(
    (group): group is (typeof siteGroups.value)[number] => Boolean(group),
  ),
)
const siteRest = computed(() => siteGroups.value.filter((group) => !ZONE_KEYS.includes(group.key)))
const restTotal = computed(() => siteRest.value.reduce((sum, group) => sum + group.count, 0))

/** 刻度条按专区上色：校园暖米、东盟墨绿、吉利蓝，和上一轮定的三色对齐 */
const BEAT_TONE = ['#c4681c', '#c4681c', '#c4681c', '#c4681c', '#1a6b50', '#1f62b8', '#c4681c', '#c4681c']
/** 深色镜头：这些屏的刻度条要换成浅色，不然压在深底上看不见 */
const DARK_BEATS = [2, 4, 7]

function beatProgressAt(p: number, index: number): number {
  return Math.min(1, Math.max(0, p * BEATS - index))
}
/** 8 屏共用一套运镜公式，但机位逐镜给：入场方向、起始倍率、停留推近/拉远、
   出场收放、水印漂移各不相同。一条规则复制 8 遍就是「平」的来源。
   --ex/--ey 文案入场偏移 · --cx/--cy 文案出场偏移
   --vx/--vy 卡片入场偏移 · --vy2 停留期漂移
   --z0 卡片起始倍率 · --zp 停留推近 · --zx 出场再推 · --zo 缩放原点 · --gx 水印漂移 */
const MOVES: Array<Record<string, string>> = [
  // 0 搜一下就知道：右侧推进 + 最猛的一次推近，开场要把人拽进来
  {
    '--ex': '-30px',
    '--ey': '0px',
    '--cx': '-26px',
    '--cy': '-28px',
    '--vx': '40px',
    '--vy': '0px',
    '--vy2': '-22px',
    '--z0': '0.94',
    '--zp': '0.04',
    '--zx': '0.03',
    '--zo': '100% 60%',
    '--gx': '96px',
  },
  // 1 课表自己会排：反着来——左侧推入 + 一路拉远，跟上一镜对冲
  {
    '--ex': '30px',
    '--ey': '0px',
    '--cx': '24px',
    '--cy': '-22px',
    '--vx': '-38px',
    '--vy': '8px',
    '--vy2': '-18px',
    '--z0': '1.05',
    '--zp': '-0.05',
    '--zx': '0.02',
    '--zo': '0% 56%',
    '--gx': '-120px',
  },
  // 2 食堂：满幅没有卡片，机位就是那两排反向横摇，文案只做升起
  {
    '--ex': '0px',
    '--ey': '20px',
    '--cx': '0px',
    '--cy': '-18px',
    '--vx': '0px',
    '--vy': '0px',
    '--vy2': '0px',
    '--z0': '1',
    '--zp': '0',
    '--zx': '0',
    '--zo': '50% 50%',
    '--gx': '-70px',
  },
  // 3 地图：航拍推镜，卡片自右下切入，底图另有 1.02→1.09 的独立推镜
  {
    '--ex': '26px',
    '--ey': '0px',
    '--cx': '24px',
    '--cy': '-26px',
    '--vx': '-34px',
    '--vy': '26px',
    '--vy2': '-30px',
    '--z0': '0.95',
    '--zp': '0.035',
    '--zx': '0.03',
    '--zo': '0% 62%',
    '--gx': '-104px',
  },
  // 4 东盟：斜切——文案左下、卡片右上，深色屏走对角线不显空
  {
    '--ex': '-26px',
    '--ey': '14px',
    '--cx': '-22px',
    '--cy': '-24px',
    '--vx': '36px',
    '--vy': '22px',
    '--vy2': '-26px',
    '--z0': '0.96',
    '--zp': '0.03',
    '--zx': '0.03',
    '--zo': '100% 60%',
    '--gx': '118px',
  },
  // 5 吉利：纯走位——横移 46px、几乎不缩放，跟前后两镜区分开
  {
    '--ex': '34px',
    '--ey': '0px',
    '--cx': '28px',
    '--cy': '-20px',
    '--vx': '-46px',
    '--vy': '0px',
    '--vy2': '-16px',
    '--z0': '0.97',
    '--zp': '0.025',
    '--zx': '0.02',
    '--zo': '0% 58%',
    '--gx': '-92px',
  },
  // 6 工具：回到右侧推进，网格自己还要逐格亮，卡片只轻推
  {
    '--ex': '-34px',
    '--ey': '0px',
    '--cx': '-26px',
    '--cy': '-26px',
    '--vx': '34px',
    '--vy': '18px',
    '--vy2': '-24px',
    '--z0': '0.93',
    '--zp': '0.02',
    '--zx': '0.03',
    '--zo': '100% 58%',
    '--gx': '110px',
  },
  // 7 小栖：收尾镜头——从 1.06 往里收，最后一句「每条都带出处」要收得住
  {
    '--ex': '-22px',
    '--ey': '0px',
    '--cx': '-18px',
    '--cy': '-28px',
    '--vx': '30px',
    '--vy': '0px',
    '--vy2': '-20px',
    '--z0': '1.06',
    '--zp': '-0.06',
    '--zx': '0.02',
    '--zo': '100% 54%',
    '--gx': '88px',
  },
]
/** 机位是静态的，挂载时一次性写到每屏根节点上。滚动时只改 --p/--e/--x/--d 四个变量，
    由 CSS 自己算位移——把每帧的活从 Vue 的 diff 挪给合成器，这是这条片子不卡的关键。 */
function camVars(index: number): Record<string, string> {
  return MOVES[index] ?? MOVES[0]
}
function writeBeat(el: HTMLElement, index: number, p: number): void {
  // 开场镜头一开始就得是「已就位」的样子：p 从 0 起算时整套文案都在 0 透明度，
  // 观众滚进来先看到一大块空版，还以为没加载出来
  const q = index === 0 ? Math.min(1, 0.24 + p * 0.76) : p
  const enter = index === 0 ? 1 : Math.min(1, p / 0.2)
  // --x 出场：最后 20% 再往镜头方向推一把，切镜才不是硬闪
  const exit = Math.max(0, (q - 0.8) / 0.2)
  // 内容揭示比镜头早 8%：切镜落地那一瞬卡片里已经有东西，不会先空 0.2 屏再逐条长出来
  const revealed = Math.min(1, q + 0.08)
  const s = el.style
  s.setProperty('--p', revealed.toFixed(4))
  s.setProperty('--e', enter.toFixed(4))
  s.setProperty('--x', exit.toFixed(4))
  // --d 停留：-0.5 → 0.5 的漂移量，撑住「画面没死」这件事
  s.setProperty('--d', (q - 0.5).toFixed(4))
}
/** 数字滚动也是命令式的：只动两个 textContent，不让它触发整屏重渲染 */
function rollNumbers(): void {
  const el = root.value
  if (!el) return
  const nodes = Array.from(el.querySelectorAll<HTMLElement>('[data-count]'))
  const targets = nodes.map((node) => Number(node.dataset.count) || 0)
  const start = performance.now()
  const tick = (): void => {
    const t = Math.min(1, (performance.now() - start) / 520)
    const eased = 1 - Math.pow(1 - t, 3)
    nodes.forEach((node, i) => {
      node.textContent = String(Math.round(targets[i] * eased))
    })
    if (t < 1) rollRaf = requestAnimationFrame(tick)
    else rollRaf = 0
  }
  if (rollRaf) cancelAnimationFrame(rollRaf)
  rollRaf = requestAnimationFrame(tick)
}

const realLessons = computed(() => {
  const list = user.timetable.list ?? []
  return list
    .filter((course) => course.day >= 1 && course.day <= 5 && course.s >= 1 && course.s <= 5)
    .slice(0, 12)
    .map((course) => ({
      d: course.day - 1,
      s: course.s - 1,
      span: Math.min(2, Math.max(1, course.span || 1)),
      n: course.n,
      r: course.r || '',
    }))
})
const gridLessons = computed(() => (realLessons.value.length ? realLessons.value : DEMO_LESSONS))
/** 只有真的没课可显示时才标「示例」，避免周末上课的同学看到空表却没有说明。 */
const demoTimetable = computed(() => realLessons.value.length === 0)

const dishRows = computed(() => {
  const all = showreelData.dishes
  const half = Math.ceil(all.length / 2)
  return [all.slice(0, half), all.slice(half)]
})

const mapLabels = computed(() => showreelData.map.pois.filter((poi) => MAP_LABEL_TYPES.has(poi.type)))

function routePath(pts: [number, number][]): string {
  return pts
    .map(([x, y], index) => `${index ? 'L' : 'M'}${(x * MAP_W).toFixed(1)} ${(y * MAP_H).toFixed(1)}`)
    .join(' ')
}

function jump(index: number): void {
  const el = root.value
  if (!el) return
  const total = el.offsetHeight - window.innerHeight
  const top = el.getBoundingClientRect().top + window.scrollY + (total * (index + 0.72)) / BEATS
  window.scrollTo({ top, behavior: reduced.value ? 'auto' : 'smooth' })
}

let raf = 0
let rafFallback = 0
let rollRaf = 0
let pinned = false
let headerHeight = 73
/** 滚动里每帧读 offsetHeight 会强制同步布局，高度只在尺寸变化时量一次 */
let totalScroll = 0
let beats: HTMLElement[] = []
function cacheBeats(): void {
  const el = root.value
  if (!el) return
  beats = Array.from(el.querySelectorAll<HTMLElement>('.sr-beat'))
  beats.forEach((beat, index) => {
    const cam = camVars(index)
    for (const key of Object.keys(cam)) beat.style.setProperty(key, cam[key])
    writeBeat(beat, index, index === 0 ? 1 : 0)
  })
}
function measure(): void {
  const el = root.value
  if (!el) return
  totalScroll = Math.max(0, el.offsetHeight - window.innerHeight)
}
function syncHeader(): void {
  const el = root.value
  const header = document.querySelector<HTMLElement>('.hdr')
  if (el && header) {
    headerHeight = header.offsetHeight
    el.style.setProperty('--hdr-h', `${headerHeight}px`)
  }
}
/** 舞台够大时把整条片子按 1440×810 设计稿缩放，别让 2K/4K 全屏缩成中间一小块 */
function syncScale(): void {
  const stage = root.value?.querySelector<HTMLElement>('.sr-stage')
  if (!stage) return
  // 静态排开时舞台不是定位盒子，缩放和画幅都得让路
  if (stacked.value) {
    stage.classList.remove('scaled')
    return
  }
  // 先挂上 scaled（去掉竖长窗口那套画框），再量高度，缩放系数才对
  stage.classList.add('scaled')
  const w = stage.clientWidth
  const h = stage.clientHeight
  // 画幅固定 16:9，缩放取「宽、高都能装下」的较小值；多出来的边由底色层盖住
  const k = Math.min(w / 1440, h / 810)
  if (k <= 1.04) {
    stage.classList.remove('scaled')
    stage.style.setProperty('--bw', '0px')
    stage.style.setProperty('--bh', '0px')
    return
  }
  stage.style.setProperty('--k', k.toFixed(4))
  // 画幅 1440 缩放后装不满左右时，剩下的那条边要让人知道有多宽：
  // 满幅镜头（食堂）要把图墙铺到屏幕边缘，不能停在画幅里留一条底色
  const bleed = Math.max(0, (w - 1440 * k) / 2 / k)
  stage.style.setProperty('--bw', `${bleed.toFixed(2)}px`)
  // 纵向同理：宽屏 21:9 / 带鱼屏上画幅高度装不满舞台，上下各剩一条。
  // 满幅镜头的图墙要往上下也铺出去，否则露出的就是那层带菱形网格的深蓝底
  const bleedY = Math.max(0, (h - 810 * k) / 2 / k)
  stage.style.setProperty('--bh', `${bleedY.toFixed(2)}px`)
}
function update(): void {
  raf = 0
  const el = root.value
  if (!el) return
  // 片子没挂上（离视口还远）就别算：这时候没有任何东西要动
  if (!near.value) return
  // 静态排开没有"吸顶"这回事：直接给满
  if (stacked.value) {
    if (pinned) {
      pinned = false
      document.body.classList.remove('showreel-pinned')
    }
    if (coverNow !== 1) {
      coverNow = 1
      el.style.setProperty('--cover', '1')
    }
    return
  }
  const rect = el.getBoundingClientRect()
  const p = totalScroll > 0 ? Math.min(1, Math.max(0, -rect.top / totalScroll)) : 0
  const index = Math.min(BEATS - 1, Math.floor(p * BEATS))
  if (index !== beatIndex.value) {
    beatIndex.value = index
    rollNumbers()
  }
  // 只写当前屏和左右各一屏。看不见的屏（visibility:hidden）跳过，
  // 每帧要重算的节点从八屏几百个降到最多三屏
  const from = Math.max(0, index - 1)
  const to = Math.min(BEATS - 1, index + 1)
  for (let i = from; i <= to; i += 1) {
    const beat = beats[i]
    if (beat) writeBeat(beat, i, beatProgressAt(p, i))
  }
  // 「淡进来」跟着滚动走：舞台顶边从视口底部往上走多少，露出多少。
  // cover=0 完全看不见（整页只有一张底色），cover=1 正好盖满视口、实心。
  // 不是硬开关，也不是到点才切——手一滑就开始淡，滑到盖满才实。
  const stageEl = el.querySelector<HTMLElement>('.sr-stage')
  const sr = stageEl?.getBoundingClientRect()
  if (stageEl && sr) {
    const cover = Math.min(1, Math.max(0, (window.innerHeight - sr.top) / Math.max(1, sr.height)))
    if (Math.abs(cover - coverNow) > 0.002) {
      coverNow = cover
      el.style.setProperty('--cover', cover.toFixed(3))
    }
    // 吸顶后收起小栖浮标（浮标压在片子上很碍事）
    const now = sr.bottom <= window.innerHeight + 1
    if (now !== pinned) {
      pinned = now
      document.body.classList.toggle('showreel-pinned', now)
    }
  }
}
function onScroll(): void {
  // rAF 的编号不能当锁用：窗口被遮挡时回调可能一整段时间都不来，
  // 编号就一直挂在那里，后面每次滚动都在第一行 return，整条片子彻底不动。
  // 所以每次都先挂一个定时器兜底（到点就取消挂起的 rAF 并直接算一遍）。
  window.clearTimeout(rafFallback)
  rafFallback = window.setTimeout(() => {
    if (raf) {
      window.cancelAnimationFrame(raf)
      raf = 0
    }
    update()
  }, 80)
  if (!raf) raf = window.requestAnimationFrame(update)
}
/** 片子露出多少（0 看不见，1 盖满）。只在数值有明显变化时写一次 CSS 变量 */
let coverNow = -1
function onResize(): void {
  syncHeader()
  syncMode()
  syncScale()
  onScroll()
}

let media: MediaQueryList | null = null
/** 系统开了「减少动态效果」只关掉运镜/数字滚动这些装饰动画，
    8 屏吸顶切换是导航结构，照旧保留；只有视口矮到撑不开舞台时才静止态排开。 */
function syncMode(): void {
  reduced.value = media?.matches ?? false
  // 舞台撑不开就退回静态排开：高度不够（横屏手机、矮窗口）**或宽度不够**都算。
  // 只看高度是之前的坑：360×640 这种窄屏高度够，但单列文案+卡片塞不进一屏，
  // 卡片直接被舞台裁掉半截——窄屏根本不该走"八屏吸顶"这套。
  stacked.value = window.innerHeight < 560 || window.innerWidth < 720
  // 静态排开时没有滚动进度可挂，直接把每屏推到「完全揭示」，否则内容停在入场前
  if (stacked.value && beats.length) {
    beats.forEach((beat, index) => writeBeat(beat, index, 1))
  }
}
function onMediaChange(): void {
  syncMode()
  update()
}

let ro: ResizeObserver | null = null
let io: IntersectionObserver | null = null
onMounted(() => {
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  media.addEventListener('change', onMediaChange)
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onResize)
  cacheBeats()
  syncHeader()
  syncMode()
  syncScale()
  measure()
  update()
  // 顶栏高度、字体加载、窗口换屏都会改轨道高度，尺寸变了就重量一次
  if (typeof ResizeObserver !== 'undefined' && root.value) {
    ro = new ResizeObserver(() => {
      measure()
      onScroll()
    })
    ro.observe(root.value)
  }
  // 懒挂载：离视口还有一屏半就开始准备，滑出去一屏半就整块拆掉
  if (typeof IntersectionObserver !== 'undefined' && root.value) {
    io = new IntersectionObserver(
      (entries) => {
        const on = entries.some((entry) => entry.isIntersecting)
        if (on === near.value) return
        near.value = on
        if (on) {
          // 舞台刚重建，量一遍、锁机位，再按当前滚动位置对一次
          void nextTick(() => {
            cacheBeats()
            syncScale()
            measure()
            update()
          })
        } else {
          // 拆掉时把缓存的节点、计时器和压在全站上的类名一起放掉
          beats = []
          if (raf) {
            window.cancelAnimationFrame(raf)
            raf = 0
          }
          if (rollRaf) {
            window.cancelAnimationFrame(rollRaf)
            rollRaf = 0
          }
          if (pinned) {
            pinned = false
            document.body.classList.remove('showreel-pinned')
          }
          // 舞台整个没了，露出度归零：下次挂上要重新按位置算一次
          coverNow = -1
        }
      },
      // 只留一成的提前量：首屏加载时片子还没进视口，八屏一动都不建；
      // 滑到快看见才挂上，挂载那次开销发生在还没露头的时候
      { rootMargin: '10% 0px 10% 0px' },
    )
    io.observe(root.value)
  }
})

onBeforeUnmount(() => {
  media?.removeEventListener('change', onMediaChange)
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('resize', onResize)
  ro?.disconnect()
  ro = null
  io?.disconnect()
  io = null
  beats = []
  document.body.classList.remove('showreel-pinned')
  if (raf) window.cancelAnimationFrame(raf)
  if (rollRaf) window.cancelAnimationFrame(rollRaf)
})
</script>

<template>
  <section ref="root" class="showreel" :class="{ reduced, stacked }" aria-label="站点功能介绍">
    <div class="sr-track">
      <div v-if="near" class="sr-stage">
        <div class="sr-frame">
          <ol
            class="sr-ticks"
            :class="{ dark: DARK_BEATS.includes(beatIndex) }"
            :style="{ '--c': BEAT_TONE[beatIndex] }"
          >
            <li v-for="(name, index) in BEAT_NAMES" :key="name">
              <button
                type="button"
                :class="{ on: beatIndex === index }"
                :aria-label="`跳到「${name}」`"
                @click="jump(index)"
              ></button>
            </li>
          </ol>

          <!-- 1 搜索 -->
          <article class="sr-beat" :class="{ on: beatIndex === 0 }" data-ghost="SEARCH">
            <div class="sr-copy">
              <span class="eyebrow">SEARCH</span>
              <div class="sr-kpi">
                <b>{{ counts.kb }}</b><i>条校内资料</i>
              </div>
              <h2>搜一下就知道</h2>
              <p>{{ counts.flows }} 条办事流程，每条都点得回原文。</p>
              <RouterLink class="sr-cta" to="/search">去搜索 →</RouterLink>
            </div>
            <div class="sr-visual">
              <div class="sr-card sr-search">
                <div class="sr-searchbar">
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <circle cx="9" cy="9" r="6" fill="none" stroke="currentColor" stroke-width="1.8" />
                    <path
                      d="M13.5 13.5 17 17"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                    />
                  </svg>
                  <span class="sr-typed">请假怎么办理</span>
                  <span class="sr-caret"></span>
                </div>
                <ul class="sr-results">
                  <li
                    v-for="(doc, index) in showreelData.docs"
                    :key="doc.t"
                    :style="{ '--o': (0.03 + index * 0.055).toFixed(2) }"
                  >
                    <span class="sr-doc-cat">{{ doc.cat }}</span>
                    <b>{{ doc.t }}</b>
                    <span class="sr-doc-src">{{ doc.src }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </article>

          <!-- 2 课表 -->
          <article
            data-layout="mirror"
            class="sr-beat"
            :class="{ on: beatIndex === 1 }"
            data-ghost="SCHEDULE"
          >
            <div class="sr-copy">
              <span class="eyebrow">TIMETABLE</span>
              <div class="sr-kpi"><b>5</b><i>大节 · 18 教学周</i></div>
              <h2>课表自己会排</h2>
              <p>导一次，整周就排好，冲突也会标。</p>
              <p v-if="demoTimetable" class="sr-hint">没导入课表时，这一屏先拿示例课撑场面。</p>
              <RouterLink class="sr-cta" to="/timetable">打开课表 →</RouterLink>
            </div>
            <div class="sr-visual">
              <div class="sr-card sr-week">
                <div class="sr-week-bar">
                  <b class="sr-week-title">本周课表</b>
                  <span class="sr-week-tag" :class="{ 'is-demo': demoTimetable }">{{
                    demoTimetable ? '示例' : '已同步'
                  }}</span>
                  <span class="sr-week-count">{{ gridLessons.length }} 门课</span>
                </div>
                <div class="sr-week-scroll">
                  <div class="sr-week-head">
                    <span class="sr-week-corner">节次</span>
                    <span
                      v-for="(day, dayIndex) in WEEK_DAYS"
                      :key="day"
                      :class="{ 'is-today': dayIndex === todayCol }"
                      >{{ day }}</span
                    >
                  </div>
                  <div class="sr-week-body" :style="{ '--today': Math.max(todayCol, 0) }">
                    <div
                      v-for="(slot, slotIndex) in SLOTS"
                      :key="slot.k"
                      class="sr-slot"
                      :style="{ gridColumn: 1, gridRow: slotIndex + 1 }"
                    >
                      <b>{{ slot.n }}</b>
                      <span>{{ slot.time }}</span>
                    </div>
                    <div
                      v-for="(lesson, index) in gridLessons"
                      :key="`${lesson.d}-${lesson.s}-${lesson.n}`"
                      class="sr-lesson"
                      :class="{ 'is-long': lesson.span > 1 }"
                      :style="{
                        gridColumn: lesson.d + 2,
                        gridRow: `${lesson.s + 1} / span ${Math.min(lesson.span, SLOTS.length - lesson.s)}`,
                        '--o': (0.01 + index * 0.035).toFixed(3),
                        '--tone': LESSON_TONES[index % LESSON_TONES.length],
                        '--accent': LESSON_ACCENTS[index % LESSON_ACCENTS.length],
                      }"
                    >
                      <b>{{ lesson.n }}</b>
                      <span>{{ lesson.r }}</span>
                      <i v-if="lesson.span > 1">连 {{ lesson.span }} 节</i>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </article>

          <!-- 3 食堂 -->
          <article data-layout="full" class="sr-beat dark" :class="{ on: beatIndex === 2 }" data-ghost="FOOD">
            <div class="sr-copy">
              <span class="eyebrow">FOOD</span>
              <div class="sr-kpi">
                <b>{{ counts.dishes }}</b><i>道菜 · {{ counts.shops }} 家档口</i>
              </div>
              <h2>食堂吃什么，不用猜</h2>
              <p>按档口、评分、距离挑，不混着推荐。</p>
              <RouterLink class="sr-cta" to="/food">看菜单 →</RouterLink>
            </div>
            <div class="sr-visual">
              <div class="sr-card sr-food">
                <div
                  v-for="(row, rowIndex) in dishRows"
                  :key="rowIndex"
                  class="sr-food-row"
                  :style="{ '--dir': rowIndex ? -1 : 1 }"
                >
                  <figure
                    v-for="(dish, di) in row"
                    :key="dish.img"
                    :style="{
                      '--o': (0.02 + (rowIndex ? row.length - 1 - di : di) * 0.05 + rowIndex * 0.06).toFixed(
                        3,
                      ),
                    }"
                  >
                    <img :src="base + dish.img" :alt="dish.n" loading="lazy" decoding="async" />
                    <figcaption>
                      <b>{{ dish.n }}</b>
                      <span>{{ dish.shop }}</span>
                    </figcaption>
                  </figure>
                </div>
                <div class="sr-food-counts">
                  <div>
                    <b :data-count="counts.dishes">{{ counts.dishes }}</b><span>道菜</span>
                  </div>
                  <div>
                    <b :data-count="counts.shops">{{ counts.shops }}</b><span>家档口</span>
                  </div>
                </div>
              </div>
            </div>
          </article>

          <!-- 4 地图 -->
          <article data-layout="mirror" class="sr-beat" :class="{ on: beatIndex === 3 }" data-ghost="MAP">
            <div class="sr-copy">
              <span class="eyebrow">MAP</span>
              <div class="sr-kpi">
                <b>{{ showreelData.map.edges }}</b><i>条路段 · {{ showreelData.map.pois.length }} 个地点</i>
              </div>
              <h2>两个门，走完整张网</h2>
              <p>两个门同时起步，{{ showreelData.map.depth }} 层扩到边，一段不剩。</p>
              <RouterLink class="sr-cta" to="/campus">打开地图 →</RouterLink>
            </div>
            <div class="sr-visual">
              <div class="sr-card sr-map">
                <div class="sr-map-frame">
                  <img
                    class="sr-map-img"
                    :src="mapImage"
                    alt="校园 3D 鸟瞰图"
                    loading="lazy"
                    decoding="async"
                  />
                  <svg
                    class="sr-map-svg"
                    :viewBox="`0 0 ${MAP_W} ${MAP_H}`"
                    preserveAspectRatio="xMidYMid slice"
                    aria-hidden="true"
                  >
                    <!-- 两个门同时往外扩，每一段按自己所在的层数亮起来，最后整张网全亮 -->
                    <path
                      v-for="(seg, si) in showreelData.map.network"
                      :key="`net-${si}`"
                      class="sr-net"
                      :class="`w-${seg.src}`"
                      :d="routePath(seg.pts)"
                      :style="{ '--t0': seg.t }"
                      pathLength="1"
                    />
                    <circle
                      v-for="(poi, index) in showreelData.map.pois"
                      :key="poi.id"
                      class="sr-poi"
                      :class="{ major: poi.label }"
                      :cx="poi.x * MAP_W"
                      :cy="poi.y * MAP_H"
                      :r="poi.label ? 11 : 6"
                      :style="{ '--o': ((index / showreelData.map.pois.length) * 0.22).toFixed(3) }"
                    />
                    <!-- 两个出发点做脉冲，一眼看出线是从哪冒出来的 -->
                    <circle
                      v-for="key in GATE_KEYS"
                      :key="key"
                      class="sr-gate"
                      :class="`w-${key}`"
                      :cx="showreelData.map.gates[key].x * MAP_W"
                      :cy="showreelData.map.gates[key].y * MAP_H"
                      r="13"
                    />
                    <text
                      v-for="poi in mapLabels"
                      :key="`lb-${poi.id}`"
                      class="sr-poi-name"
                      :class="`t-${poi.type}`"
                      :x="poi.x * MAP_W + (poi.x > 0.6 ? -12 : 12)"
                      :y="poi.y * MAP_H + 28"
                      :text-anchor="poi.x > 0.6 ? 'end' : 'start'"
                    >
                      {{ poi.name }}
                    </text>
                  </svg>
                </div>
                <ul class="sr-chips">
                  <li v-for="key in GATE_KEYS" :key="key" :style="{ '--c': GATE_COLOR[key] }">
                    <b>{{ showreelData.map.gates[key].name }}</b>
                    <span>{{ showreelData.map.gates[key].nodes }} 个节点</span>
                    <em>{{ showreelData.map.gates[key].edges }} 段</em>
                  </li>
                  <li style="--c: #7b5aa6">
                    <b>两股合上</b>
                    <span>{{ showreelData.map.depth }} 层铺满全图</span>
                    <em>{{ showreelData.map.edges }} 段</em>
                  </li>
                </ul>
              </div>
            </div>
          </article>

          <!-- 5 东盟 -->
          <article class="sr-beat dark" data-sec="asean" :class="{ on: beatIndex === 4 }" data-ghost="ASEAN">
            <div class="sr-copy">
              <span class="eyebrow">ASEAN</span>
              <div class="sr-kpi">
                <b>{{ showreelData.asean.countries.length }}</b><i>国速查 · 从南宁往南走</i>
              </div>
              <h2>出国前先看这一页</h2>
              <p>一国一行，签证口径以官方为准。</p>
              <RouterLink class="sr-cta" to="/asean">打开东盟专区 →</RouterLink>
            </div>
            <div class="sr-visual">
              <div class="sr-card sr-asean">
                <ul class="sr-flags">
                  <li
                    v-for="(country, index) in showreelData.asean.countries"
                    :key="country.id"
                    :style="{ '--o': (0.02 + index * 0.028).toFixed(3) }"
                  >
                    <span class="sr-flag" :data-visa="country.visa">{{ country.id.toUpperCase() }}</span>
                    <div class="sr-flag-body">
                      <b>{{ country.n }}</b>
                      <em>{{ country.cap }} · {{ country.sym }} {{ country.cur }}</em>
                    </div>
                    <span class="sr-flag-tz">
                      <b>{{ country.visa }}</b>
                      <i>{{ country.tz === 8 ? '同时区' : `慢 ${8 - country.tz}h` }}</i>
                    </span>
                  </li>
                </ul>
                <ul class="sr-asean-foot">
                  <li>
                    <b>{{ showreelData.asean.phrases }}</b><span>句常用语</span>
                  </li>
                  <li>
                    <b>{{ showreelData.asean.checklist }}</b><span>条出行清单</span>
                  </li>
                  <li><b>10</b><span>国汇率同屏</span></li>
                </ul>
              </div>
            </div>
          </article>

          <!-- 6 吉利 -->
          <article data-layout="mirror" class="sr-beat" :class="{ on: beatIndex === 5 }" data-ghost="GEELY">
            <div class="sr-copy">
              <span class="eyebrow">GEELY</span>
              <div class="sr-kpi">
                <b>{{ showreelData.geely.total }}</b><i>条校招 / 实习机会</i>
              </div>
              <h2>吉利不只招汽车</h2>
              <p>五种岗位分开列，每条点回原通知。</p>
              <RouterLink class="sr-cta" to="/geely">看吉利专区 →</RouterLink>
            </div>
            <div class="sr-visual">
              <div class="sr-card sr-geely">
                <ul class="sr-jobs">
                  <li
                    v-for="(job, index) in showreelData.geely.top"
                    :key="job.title"
                    :style="{ '--o': (0.02 + index * 0.045).toFixed(3) }"
                  >
                    <span class="sr-job-kind">{{ job.kind }}</span>
                    <b>{{ job.title }}</b>
                    <em v-if="job.dir || job.scale">{{
                      [job.dir, job.scale].filter(Boolean).join(' · ')
                    }}</em>
                    <i>{{ job.date }}</i>
                  </li>
                </ul>
                <ul class="sr-kindbar">
                  <li v-for="kind in showreelData.geely.kinds" :key="kind.n">
                    <b>{{ kind.c }}</b>
                    <span>{{ kind.n }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </article>

          <!-- 7 工具与常用网站 -->
          <article class="sr-beat" :class="{ on: beatIndex === 6 }" data-ghost="TOOLS">
            <div class="sr-copy">
              <span class="eyebrow">TOOLS &amp; SITES</span>
              <div class="sr-kpi">
                <b>{{ siteEmbed }}</b>
                <i>个站点在站内直接打开 · 共 {{ siteTotal }} 个</i>
              </div>
              <h2>不用再翻收藏夹</h2>
              <p>
                教务系统就开在这张窗里；{{ siteTotal }} 个站点，{{ siteEmbed }} 个嵌得进来，{{ siteOpen }}
                个只给新窗口。
              </p>
              <RouterLink class="sr-cta" to="/service">打开工具箱 →</RouterLink>

              <!-- 工具与站点分组从卡里挪出来，把整张卡让给那扇窗 -->
              <div class="sr-rail">
                <div class="sr-rail-head">
                  <b>工具</b>
                  <span>{{ showreelData.tools.length }} 个入口</span>
                </div>
                <ul class="sr-tool-rail">
                  <li v-for="(tool, index) in showreelData.tools" :key="tool.t">
                    <b>{{ String(index + 1).padStart(2, '0') }}</b>
                    <span>{{ tool.t }}</span>
                  </li>
                </ul>
                <div class="sr-rail-head sr-rail-head-sub">
                  <b>常用网站</b>
                  <span>{{ siteTotal }} 个站点 · {{ siteGroups.length }} 类</span>
                </div>
                <ul class="sr-zone-rail">
                  <li
                    v-for="zone in siteZones"
                    :key="zone.key"
                    :data-tone="zone.tone"
                    :title="zone.sample.join(' · ')"
                  >
                    <b>{{ zone.count }}</b>
                    <span>{{ zone.name }}</span>
                    <i :class="{ off: !zone.embed }">{{ zone.embed ? `嵌 ${zone.embed}` : '全外开' }}</i>
                  </li>
                  <li class="sr-zone-rest">
                    <b>{{ restTotal }}</b>
                    <span>其余四类</span>
                    <i class="off">全外开</i>
                  </li>
                </ul>
                <p class="sr-rail-note">
                  <b>{{ siteEmbed }}</b> 个站内嵌 · <b>{{ siteOpen }}</b> 个被
                  <code>X-Frame-Options</code> 挡住，只给新窗口。
                </p>
              </div>
            </div>
            <div class="sr-visual">
              <!-- 内嵌的证据：一个真开着教务系统的浏览器窗，不是一句「48 个站点」 -->
              <figure class="sr-card sr-jw">
                <div class="sr-jw-bar">
                  <span class="sr-jw-dots"><i></i><i></i><i></i></span>
                  <span class="sr-jw-url">49.234.155.183 / 教务一体化系统 · 用户登录</span>
                  <span class="sr-jw-tag">站内 iframe</span>
                </div>
                <div class="sr-jw-shot">
                  <img
                    src="/img/showreel/jw-login.jpg"
                    alt="教务一体化系统登录页，在本站 iframe 里直接打开"
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              </figure>
            </div>
          </article>

          <!-- 8 小栖 -->
          <article class="sr-beat dark" :class="{ on: beatIndex === 7 }" data-ghost="XIAOQI">
            <div class="sr-copy">
              <span class="eyebrow">XIAOQI</span>
              <div class="sr-kpi">
                <b>{{ showreelData.qa.steps }}</b>
                <i>步流程 · {{ showreelData.qa.materials }} 样材料，一次答完</i>
              </div>
              <h2>小栖，每条都带出处</h2>
              <p>流程、材料、地点一次给全，不编。</p>
              <RouterLink class="sr-cta" to="/xiaoqi">去问小栖 →</RouterLink>
            </div>
            <div class="sr-visual">
              <div class="sr-card sr-xq">
                <div class="sr-xq-side">
                  <img class="sr-xq-ava" :src="xiaoqiHead" alt="小栖" loading="lazy" decoding="async" />
                  <b>小栖</b>
                </div>
                <div class="sr-qa">
                  <div class="sr-turn">
                    <p class="sr-q">问：{{ showreelData.qa.q }}</p>
                    <ol class="sr-steps">
                      <li
                        v-for="(step, index) in showreelData.qa.first"
                        :key="step"
                        :style="{ '--o': (0.04 + index * 0.08).toFixed(2) }"
                      >
                        {{ step }}
                      </li>
                    </ol>
                    <p class="sr-more">共 {{ showreelData.qa.steps }} 步</p>
                  </div>
                  <div class="sr-turn">
                    <p class="sr-q">问：{{ showreelData.qa.followQ }}</p>
                    <ul class="sr-mats">
                      <li
                        v-for="(item, index) in showreelData.qa.followA"
                        :key="item"
                        :style="{ '--o': (0.22 + index * 0.04).toFixed(2) }"
                      >
                        {{ item }}
                      </li>
                    </ul>
                  </div>
                  <ul class="sr-meta">
                    <li>
                      <b>办理</b>
                      <span>{{ showreelData.qa.dept }}</span>
                    </li>
                    <li>
                      <b>地点</b>
                      <span>{{ showreelData.qa.place }}</span>
                    </li>
                    <li v-if="showreelData.qa.src">
                      <b>出处</b>
                      <span>{{ showreelData.qa.src }}</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.showreel {
  position: relative;
  counter-reset: sr-beat;
  /* 背景大字和纹理层是拿绝对定位铺出去的，个别宽度下会比视口多出几十像素，
     手机上就多一条横向滚动条。clip 不生成滚动容器，纵向 sticky 照旧 */
  overflow-x: clip;
}
.sr-beat {
  counter-increment: sr-beat;
}
.sr-track {
  position: relative;
  height: calc(8 * 100vh);
  height: calc(8 * 100svh);
}
.sr-stage {
  position: sticky;
  /* 顶栏是 sticky，会盖住舞台顶部，所以舞台从顶栏下沿开始吸顶（--hdr-h 由脚本按实际高度写入） */
  top: var(--hdr-h, 73px);
  height: calc(100vh - var(--hdr-h, 73px));
  height: calc(100svh - var(--hdr-h, 73px));
  overflow: hidden;
}
.sr-frame {
  position: absolute;
  inset: 0;
  /* 露出度由滚动直接驱动（--cover 0→1）：没滑到位置时整页只有一张底色，
     手一滑开始淡，滑到盖满视口才是实体。不设 transition——它已经逐帧连续了，
     再加缓动只会拖出"半透明挂在那里"的观感。 */
  opacity: var(--cover, 0);
  /* 片内的字号、间距一律按画幅算（cqw/cqh），不跟着视口走：
     这样大屏缩放后排版和 1440 窗口下完全一致 */
  container-type: size;
}
/* 大屏（2K/4K 全屏）：内容还按 1440 的字号排，只会缩成屏幕中间一小块。
   整条片子改成「1440×810 设计稿」整体等比放大，按宽高里较小的比例缩，
   内容一格都不变形；舞台多出来的那条边交给每屏自己的底色层盖住。
   缩放系数由脚本按舞台实测写进 --k */
.sr-stage.scaled {
  display: flex;
  align-items: center;
  justify-content: center;
  /* 铺满之后就不再需要「竖长窗口加画框」那套了 */
  top: var(--hdr-h, 73px);
  height: calc(100vh - var(--hdr-h, 73px));
  height: calc(100svh - var(--hdr-h, 73px));
  outline: none;
  box-shadow: none;
}
.sr-stage.scaled > .sr-frame {
  position: relative;
  inset: auto;
  flex: none;
  width: 1440px;
  height: 810px;
  transform: scale(var(--k, 1));
  transform-origin: 50% 50%;
}
/* 画幅是 16:9、舞台不是 16:9 的时候上下（或左右）会留一条边。
   只把每屏的「底色层」铺出去盖住这条边——内容一格都不许拉伸：
   横向给到 ±260，纵向给到 ±900，缩放后足够盖满任何窗口 */
.sr-stage.scaled .sr-beat::before {
  top: -900px;
  bottom: -900px;
  width: calc(100% + 520px);
}
/* 窗口比片子还高（竖屏、4K 竖放、被拉成近方形的窗口）时，舞台不再拉满整屏——
   拉满的结果是内容缩在中间、上下一大片空纸。这里把画幅封在 1040 高，居中悬着，
   留白变成画框。宽屏（16:10 及更宽）照旧满幅，别给正常显示器莫名其妙加一个边 */
@media (min-width: 901px) and (min-height: 1080px) and (max-aspect-ratio: 1.35) {
  .showreel:not(.stacked) .sr-stage:not(.scaled) {
    --frame-h: min(calc(100svh - var(--hdr-h, 73px)), 1040px);
    top: calc(var(--hdr-h, 73px) + (100svh - var(--hdr-h, 73px) - var(--frame-h)) / 2);
    height: var(--frame-h);
    outline: 1px solid rgba(24, 34, 54, 0.14);
    box-shadow: 0 48px 90px -56px rgba(24, 34, 54, 0.5);
  }
}
/* 胶片颗粒只在深色镜头上压（见下方 .sr-beat.dark::before）：
   米色镜头要跟页面同一张纸，多一层噪点就多半级灰，接缝又回来了。 */
.sr-beat {
  position: absolute;
  inset: 0;
  /* 单屏内的重排重绘不外溢，八屏之间互不牵连 */
  contain: layout;
  display: grid;
  /* 行高必须能被压缩：默认 auto 行会被卡片的最小内容高度顶开，
     卡片就长出舞台下沿（矮窗口实测溢出 3~42px，被 overflow:hidden 切一刀） */
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: minmax(0, 0.66fr) minmax(0, 1.34fr);
  align-items: center;
  gap: clamp(36px, 4cqw, 88px);
  width: min(1620px, 100%);
  margin: 0 auto;
  padding: 0 clamp(24px, 3.4cqw, 64px);
  opacity: 0;
  visibility: hidden;
  transition:
    opacity 0.35s ease,
    visibility 0.35s ease;
}
.sr-beat.on {
  opacity: 1;
  visibility: visible;
  /* 只有当前这屏提到独立合成层，切镜时不需要为八屏都准备图层 */
  will-change: opacity;
}
/* 巨型描边水印：把每屏左下的空白压成版面，去掉「小方块堆在中间」的廉价感。
   字底贴着画幅下沿站住，不再压出画框——压出去会被舞台裁成一条齐刷刷的横切线 */
.sr-beat::after {
  content: attr(data-ghost);
  position: absolute;
  left: clamp(24px, 3.4cqw, 64px);
  bottom: 0.26em;
  z-index: 0;
  color: transparent;
  font-size: clamp(126px, 15cqw, 224px);
  font-weight: 900;
  line-height: 0.72;
  letter-spacing: -0.05em;
  white-space: nowrap;
  -webkit-text-stroke: 1.4px rgba(23, 63, 122, 0.09);
  pointer-events: none;
  user-select: none;
}
.sr-beat.dark::after {
  -webkit-text-stroke-color: rgba(247, 241, 230, 0.12);
}
/* 默认版式（无 data-layout 的四屏：文字在左、卡片在右）：左栏只有 448 宽，
   15cqw 的长词会顶进卡片底下被卡片遮住。收到栏宽以内、整词完整露出来 */
.sr-beat:not([data-layout])::after {
  font-size: clamp(56px, 7cqw, 120px);
}
.sr-copy,
.sr-visual {
  position: relative;
  z-index: 1;
}

/* ── 运镜：8 屏共用这一套公式，机位参数在 script 的 MOVES 里逐镜给 ──
   入场从方向进来，停留期按 --d 继续漂，出场再往镜头方向压一把；
   8 屏走 8 种，不是同一条曲线复制 8 遍 */
.sr-copy {
  transform: translate3d(
    calc((1 - var(--e, 1)) * var(--ex, -34px) + var(--x, 0) * var(--cx, -26px)),
    calc((1 - var(--e, 1)) * var(--ey, 0px) + var(--x, 0) * var(--cy, -28px)),
    0
  );
}
.sr-visual {
  transform: translate3d(
      calc((1 - var(--e, 1)) * var(--vx, 34px) + var(--x, 0) * var(--vx, 34px) * 0.7),
      calc((1 - var(--e, 1)) * var(--vy, 26px) + var(--d, 0) * var(--vy2, -26px)),
      0
    )
    scale(
      calc(
        var(--z0, 0.93) + (1 - var(--z0, 0.93)) * var(--e, 1) + var(--zp, 0.03) * var(--p, 0) +
          var(--zx, 0.06) * var(--x, 0)
      )
    );
  transform-origin: var(--zo, 62% 58%);
}
/* 满幅那屏卡片就是背景，推它等于推整张照片，交给楼下 Ken Burns */
.sr-beat[data-layout='full'] > .sr-visual {
  transform: none;
}
/* 巨型水印反向漂，和前景拉开景深 */
.sr-beat::after {
  transform: translate3d(calc(var(--d, 0) * var(--gx, 110px)), 0, 0);
}

/* ── 版式变体：8 屏如果都是「左窄文 + 右大卡」，滚下来就是 8 张同模板 PPT ── */

/* 镜像：视觉在左、文案在右，滚动时视线左右扫，节奏才不平 */
.sr-beat[data-layout='mirror'] {
  grid-template-columns: minmax(0, 1.26fr) minmax(0, 0.74fr);
}
.sr-beat[data-layout='mirror'] > .sr-copy {
  grid-column: 2;
  grid-row: 1;
}
.sr-beat[data-layout='mirror'] > .sr-visual {
  grid-column: 1;
  grid-row: 1;
}
/* 镜像后卡片占了左半屏，右下角只够放两位分镜号：
   长单词（SCHEDULE）在窄栏里会被裁得只剩三个字母，不如统一换成号码 */
.sr-beat[data-layout='mirror']::after {
  content: counter(sr-beat, decimal-leading-zero);
  right: clamp(24px, 3.4cqw, 64px);
  left: auto;
  bottom: 0.26em;
  font-size: clamp(180px, 20cqw, 300px);
  letter-spacing: -0.08em;
  -webkit-text-stroke-width: 1.6px;
  -webkit-text-stroke-color: rgba(23, 63, 122, 0.18);
}

/* 满幅：视觉铺满整条视口，文案压在左下角的暗角里 */
.sr-beat[data-layout='full'] {
  display: block;
  width: 100%;
  max-width: none;
  padding: 0;
}
.sr-beat[data-layout='full']::after {
  display: none;
}
.sr-beat[data-layout='full'] > .sr-visual {
  position: absolute;
  inset: 0;
  display: block;
  padding: 0;
  z-index: 0;
}
.sr-beat[data-layout='full'] > .sr-visual .sr-card {
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
/* 左下角压一层暗渐变，白字才立得住 */
.sr-beat[data-layout='full'] > .sr-visual::after {
  content: '';
  position: absolute;
  inset: 0;
  background:
    linear-gradient(
      90deg,
      rgba(14, 22, 38, 0.97) 0%,
      rgba(14, 22, 38, 0.93) 20%,
      rgba(14, 22, 38, 0.78) 38%,
      rgba(14, 22, 38, 0.42) 55%,
      rgba(14, 22, 38, 0.14) 68%,
      rgba(14, 22, 38, 0) 80%
    ),
    linear-gradient(0deg, rgba(14, 22, 38, 0.72) 0%, rgba(14, 22, 38, 0.18) 26%, rgba(14, 22, 38, 0) 46%);
  pointer-events: none;
}
.sr-beat[data-layout='full'] > .sr-copy {
  position: absolute;
  left: clamp(24px, 3.4cqw, 64px);
  bottom: clamp(26px, 5cqh, 68px);
  z-index: 2;
  width: min(560px, 31cqw);
  text-shadow: 0 2px 20px rgba(0, 0, 0, 0.45);
}
/* 满幅屏数字太宽，小字排到数字下面，避免被挤成两行 */
.sr-beat[data-layout='full'] .sr-kpi {
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
}
.sr-beat[data-layout='full'] .sr-kpi b {
  line-height: 0.9;
  margin-bottom: 20px;
}
.sr-beat[data-layout='full'] .sr-kpi i {
  padding-bottom: 0;
}
/* 满幅时左栏已有 2365，卡里那组数字重复，收掉 */
.sr-beat[data-layout='full'] .sr-food-counts {
  display: none;
}
/* 画幅装不满左右时：右边让图墙顶到屏幕边（照片铺出去），
   左边只把暗化层铺出去——那边是文案栏，不能塞照片，但也不能留一条没压暗的纸底
   （那正是"左边一块蓝"）。 */
.sr-stage.scaled .sr-beat[data-layout='full'] > .sr-visual {
  /* 显式给高度：绝对定位 + 负 inset 在 grid 子项上会被 stretch 的已用尺寸顶回去，
     只写 inset 时高度仍停在画幅高（实测 1759×1393 差 339px 没铺出去） */
  inset: calc(-1 * var(--bh, 0px)) calc(-1 * var(--bw, 0px));
  height: calc(100% + 2 * var(--bh, 0px));
  /* 基础样式里的 max-height:100% 会把上面这行高度钉回画幅高，必须解掉 */
  max-height: none;
}
.sr-stage.scaled .sr-beat[data-layout='full'] > .sr-visual::after {
  left: calc(-1 * var(--bw, 0px));
}
/* 图墙铺满：两行等高、四列等宽、不留菜名，图只当背景。
   选择器必须压过上面那条 `.sr-card{padding:0}`，否则左栏那 38cqw 的留白会被吃掉，
   照片直接铺到文案底下，整屏就成了一面糊死的图墙（这就是「露馅」）。 */
.sr-beat[data-layout='full'] > .sr-visual .sr-food {
  display: grid;
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 6px;
  height: 100%;
  align-self: stretch;
  padding: 0 0 0 min(38cqw, 520px);
}
.sr-beat[data-layout='full'] .sr-food-row {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 6px;
  margin: 0;
  margin-left: -92px;
  width: calc(100% + 184px);
  min-height: 0;
  /* 满幅这屏是全片唯一没有卡片边框的镜头，两行反向横摇就是它的运镜；
     行比容器左右各宽 92px，摇到头也不会露底 */
  transform: translateX(calc(var(--p) * var(--dir) * 92px));
}
.sr-beat[data-layout='full'] .sr-food-row figure {
  height: 100%;
  min-height: 0;
  margin: 0;
  border: 0;
  border-radius: 0;
  background: #0e1626;
  /* 关键节点：八格按行序依次起，左行右进、右行左进，跟着两排的横摇方向长出来；
     不这么写，整面墙从 --p=0 就全亮，观众一眼看出是贴图 */
  --t: clamp(0, calc((var(--p) - var(--o, 0)) / 0.14), 1);
  opacity: var(--t);
}
.sr-beat[data-layout='full'] .sr-food-row img {
  height: 100%;
  aspect-ratio: auto;
  object-fit: cover;
  transform: scale(calc(1.12 - 0.12 * var(--t)));
}
.sr-beat[data-layout='full'] .sr-food-row figcaption {
  display: none;
}
/* 分镜序号：01 / 08，让它真的像一支片子而不是一页长图 */
.sr-beat .eyebrow::after {
  content: counter(sr-beat, decimal-leading-zero) ' / 08';
  color: var(--mute);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 1.4px;
}
/* 文案不整块出现：眉标 → 标题 → 数字 → 说明 → 按钮，逐层抬上来，
   否则镜头里只有卡片在动，字像贴死在海报上 */
.sr-copy > * {
  --cr: clamp(0, calc((var(--p) - var(--co, 0)) / 0.1), 1);
  opacity: var(--cr);
  transform: translate3d(0, calc((1 - var(--cr)) * 16px), 0);
}
.sr-copy > .eyebrow {
  --co: 0.01;
}
.sr-copy > h2 {
  --co: 0.03;
}
.sr-copy > .sr-kpi {
  --co: 0.05;
}
.sr-copy > p {
  --co: 0.07;
}
.sr-copy > .sr-cta,
.sr-copy > .sr-hint {
  --co: 0.09;
}
.sr-beat.dark .eyebrow::after {
  color: rgba(247, 241, 230, 0.42);
}
/* 明暗节奏：深色镜头铺满整条视口，卡片留米色形成硬对比 */
/* 浅色镜头：底色就是页面那张纸，一层都不多。
   之前这里垫了暖冷两团光 + 斜网格 + 网点 + 上下压深，本意是"成片感"，
   结果整条片子的地面和首页差了十几级亮度：进场变一次色、出场再变回去，
   怎么调接缝都对不上。要缝不存在，只能让两边是同一张纸。 */
.sr-beat::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  z-index: -1;
  width: 100%;
  background: linear-gradient(180deg, #f1ebdd 0%, #f1ebdd 100%);
  transform: translateX(-50%);
}
/* 深色镜头：菱形网纹（和东盟专区页头同一套语言）+ 右上角一团光 + 一层极淡颗粒。
   浅色镜头不铺任何纹理和光斑——它们必须和页面是同一张纸，不然接缝永远对不齐。 */
.sr-beat.dark::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  z-index: -1;
  width: 100%;
  background:
    repeating-linear-gradient(45deg, rgba(255, 250, 240, 0.058) 0 1px, transparent 1px 34px),
    repeating-linear-gradient(-45deg, rgba(255, 250, 240, 0.058) 0 1px, transparent 1px 34px),
    radial-gradient(34% 32% at 76% 6%, rgba(255, 255, 255, 0.12), transparent 70%),
    radial-gradient(120% 80% at 88% 6%, rgba(196, 104, 28, 0.22), transparent 58%),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23g)' opacity='0.2'/%3E%3C/svg%3E"),
    linear-gradient(154deg, #102a52 0%, #173f7a 52%, #1d4a86 100%);
  transform: translateX(-50%);
}
.sr-beat.dark .sr-copy h2 {
  color: #fbf7ee;
}
.sr-beat.dark .sr-copy p {
  color: rgba(247, 241, 230, 0.74);
}
.sr-beat.dark .eyebrow {
  color: #e9b57a;
}
.sr-beat.dark .eyebrow::before {
  background: #e9b57a;
}
.sr-beat.dark .sr-kpi b {
  color: #fffcf4;
}
.sr-beat.dark .sr-kpi i {
  color: rgba(247, 241, 230, 0.58);
}
.sr-beat.dark .sr-cta {
  background: var(--orange);
}
.sr-beat.dark .sr-cta:hover {
  background: #a9550f;
}
/* 专区识别色：校园=米色暖调（就是全站底色），吉利=蓝，东盟=绿。
   东盟这一屏原本跟着深色镜头吃的是全站海军蓝，和专区页的墨绿对不上，单独改掉 */
.sr-beat.dark[data-sec='asean']::before {
  background:
    repeating-linear-gradient(45deg, rgba(232, 193, 122, 0.075) 0 1px, transparent 1px 38px),
    repeating-linear-gradient(-45deg, rgba(232, 193, 122, 0.075) 0 1px, transparent 1px 38px),
    radial-gradient(36% 34% at 78% 8%, rgba(232, 193, 122, 0.16), transparent 70%),
    radial-gradient(120% 80% at 88% 6%, rgba(232, 193, 122, 0.2), transparent 58%),
    linear-gradient(154deg, #06201b 0%, #0b3b2e 52%, #12513f 100%);
}
/* 绿底上再放绿按钮就糊了，这里借东盟专区页的金做强调色，对比度也够 */
.sr-beat.dark[data-sec='asean'] .sr-cta {
  background: #e8c17a;
  color: #0b3b2e;
}
.sr-beat.dark[data-sec='asean'] .sr-cta:hover {
  background: #f2d399;
}
.sr-beat.dark .sr-hint {
  color: rgba(247, 241, 230, 0.48) !important;
}
/* 文案栏改成竖排可控序：标题先立骨，数字压后做证据，阅读顺序才顺 */
.sr-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}
.sr-copy > .eyebrow {
  order: 0;
}
.sr-copy > h2 {
  order: 1;
}
.sr-copy > .sr-kpi {
  order: 2;
}
.sr-copy > p {
  order: 3;
}
.sr-copy > .sr-hint {
  order: 4;
}
.sr-copy > .sr-cta {
  order: 5;
}
/* 巨型数字 = 数据条：上细线压住，数字与标签同基线，形成「巨—微」对比 */
.sr-kpi {
  display: flex;
  align-items: flex-end;
  gap: clamp(8px, 1.1cqw, 14px);
  width: 100%;
  margin: clamp(2px, 0.8cqh, 6px) 0 clamp(8px, 2.2cqh, 18px);
  padding-top: clamp(5px, 1.5cqh, 12px);
  border-top: 1px solid var(--line);
}
.sr-kpi b {
  color: var(--blue);
  font-size: clamp(48px, min(8.2cqw, 13.5cqh), 144px);
  font-weight: 800;
  line-height: 0.72;
  letter-spacing: -0.06em;
  font-variant-numeric: tabular-nums;
}
.sr-kpi i {
  min-width: 0;
  padding-bottom: 8px;
  color: var(--sub);
  font-size: 12.5px;
  font-style: normal;
  line-height: 1.4;
  letter-spacing: 0.02em;
}
.sr-beat.dark .sr-kpi {
  border-top-color: rgba(247, 241, 230, 0.22);
}
/* 尺度：文案区的字与间距都吃「宽 + 高」两条约束（min 取小），
   只跟宽走的话，矮窗口（1280×720、1366×768）宽度够、字照样撑破一屏，
   而 900→901 那次翻栏又会把字号从 29 硬跳到 36——两栏一栏是布局，字号得连续 */
.sr-copy h2 {
  margin: clamp(6px, 1.7cqh, 14px) 0 clamp(5px, 1.5cqh, 12px);
  font-size: clamp(34px, min(3.1cqw, 5.4cqh), 52px);
  line-height: 1.1;
  letter-spacing: -1.4px;
  text-wrap: balance;
}
.sr-copy p {
  max-width: 26em;
  margin: 0 0 clamp(10px, 2.9cqh, 24px);
  color: var(--sub);
  font-size: clamp(12.5px, min(1.16cqw, 1.95cqh), 16.5px);
  line-height: 1.85;
  letter-spacing: 0.01em;
}
.sr-hint {
  margin: 2px 0 18px !important;
  color: var(--mute) !important;
  font-size: 12.5px !important;
}
.sr-cta {
  display: inline-flex;
  align-items: center;
  padding: 12px 22px;
  border-radius: 999px;
  background: var(--blue);
  color: #fff;
  font-size: 15px;
  font-weight: 600;
}
.sr-cta:hover {
  background: var(--blue-2);
}
.sr-visual {
  min-width: 0;
  /* 撑满舞台可用高度：卡片不再是「居中的小盒子」，而是整块版面 */
  align-self: stretch;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
  /* 高度上限必须卡死：矮窗口（1280×720 这类）里卡片会撑出舞台下沿，
     舞台是 overflow:hidden，超出那截直接被切掉 */
  max-height: 100%;
  padding: clamp(26px, 4.4cqh, 54px) 0;
}
/* 卡片后面垫一团光：卡片压在纸上，先有落影和反光，才不会像贴上去的 */
.sr-visual::before {
  content: '';
  position: absolute;
  inset: 4% -4%;
  z-index: -1;
  pointer-events: none;
  background: radial-gradient(56% 50% at 52% 48%, rgba(23, 63, 122, 0.13), transparent 72%);
}
.sr-beat.dark .sr-visual::before {
  background: radial-gradient(56% 50% at 52% 48%, rgba(247, 241, 230, 0.14), transparent 72%);
}
.sr-card {
  position: relative;
  min-height: 0;
  padding: clamp(20px, 1.8cqw, 28px);
  border: 1px solid var(--line);
  border-radius: var(--r);
  background: var(--card);
  box-shadow: var(--sh);
}

/* 右侧进度尺：8 道短横＝8 个镜头，当前这一道拉长并染成当前专区的主色。
   原来这里是一串圆点、底下还另有一排格子，两套进度各说各话；现在并成一套 */
.sr-ticks {
  position: absolute;
  top: 50%;
  right: clamp(14px, 1.4cqw, 26px);
  z-index: 3;
  display: grid;
  justify-items: end;
  gap: 9px;
  margin: 0;
  padding: 0;
  list-style: none;
  transform: translateY(-50%);
}
.sr-ticks button {
  display: block;
  width: 15px;
  height: 3px;
  border-radius: 2px;
  background: rgba(24, 34, 54, 0.22);
  box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.55);
  transition:
    width 0.28s ease,
    background 0.28s ease;
}
.sr-ticks button:hover {
  width: 22px;
}
.sr-ticks button.on {
  width: 30px;
  background: var(--c, var(--blue));
  box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.92);
}
.sr-ticks.dark button {
  background: rgba(247, 241, 230, 0.3);
  box-shadow: none;
}
.sr-ticks.dark button.on {
  background: #ecdcb6;
}

/* 1 搜索 */
.sr-search {
  display: flex;
  flex-direction: column;
}
.sr-results {
  flex: 1;
  grid-auto-rows: minmax(0, 1fr);
}
.sr-results li {
  align-content: center;
}
.sr-searchbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
  color: var(--sub);
}
.sr-searchbar svg {
  width: 17px;
  height: 17px;
  flex: none;
}
.sr-typed {
  --q: clamp(0, calc(var(--p) / 0.25), 1);
  clip-path: inset(0 calc((1 - var(--q)) * 100%) 0 0);
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
}
.sr-caret {
  width: 2px;
  height: 16px;
  background: var(--blue);
  animation: sr-blink 1.1s steps(2) infinite;
}
@keyframes sr-blink {
  50% {
    opacity: 0;
  }
}
.sr-results {
  display: grid;
  gap: 10px;
  margin: 14px 0 0;
  padding: 0;
  list-style: none;
}
.sr-results li {
  --t: clamp(0, calc((var(--p) - var(--o)) / 0.14), 1);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-areas:
    'cat title'
    'src src';
  gap: 5px 10px;
  align-items: center;
  padding: 13px 15px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
  opacity: var(--t);
  transform: translateY(calc((1 - var(--t)) * 16px));
}
.sr-doc-cat {
  grid-area: cat;
  padding: 2px 8px;
  border-radius: 5px;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}
.sr-results b {
  grid-area: title;
  overflow: hidden;
  font-size: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-doc-src {
  display: -webkit-box;
  grid-area: src;
  overflow: hidden;
  color: var(--mute);
  font-size: 12.5px;
  line-height: 1.55;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

/* 2 课表 */
/* 课表：一张「真周表」的样子——顶栏有周次状态，左边节次尺，
   格子里有横竖细线，课程是带色条的卡，空白格读起来是「没课」而不是「没做完」 */
.sr-week {
  --rail: 88px;
  display: flex;
  flex-direction: column;
  align-self: center;
  /* 高窗口里卡片不能跟着舞台无限拉长，5 行被撑成 270px 一张表就散了；
     但也不能缩成一张小票，定在 620 以内、按可用高度收 */
  width: 100%;
  height: min(100%, 620px);
  max-height: 620px;
  padding: 14px 16px 14px;
  background: #fffdf7;
}
.sr-week-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 10px;
  margin-bottom: 11px;
  border-bottom: 1px solid var(--line);
}
.sr-week-title {
  font-size: 13px;
  letter-spacing: 0.06em;
}
.sr-week-tag {
  padding: 1px 7px 2px;
  border-radius: 999px;
  background: rgba(26, 107, 80, 0.13);
  color: #1a6b50;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.sr-week-tag.is-demo {
  background: rgba(196, 104, 28, 0.14);
  color: #a9550f;
}
.sr-week-count {
  margin-left: auto;
  color: var(--mute);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.sr-week-scroll {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-x: auto;
  /* 课程卡入场时有 14px 下移，留出余量免得被滚动容器裁掉 */
  padding-bottom: 6px;
  scrollbar-width: thin;
}
.sr-week-head {
  display: grid;
  grid-template-columns: var(--rail) repeat(5, minmax(0, 1fr));
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(24, 34, 54, 0.1);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-align: center;
}
.sr-week-corner {
  color: var(--mute);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.1em;
  text-align: right;
  padding-right: 10px;
}
.sr-week-body {
  position: relative;
  flex: 1;
  display: grid;
  grid-template-columns: var(--rail) repeat(5, minmax(0, 1fr));
  grid-template-rows: repeat(5, minmax(0, 1fr));
  min-height: 340px;
  /* 横线按 1/5 高铺，竖线从节次尺右边开始，等于把「格子」画出来 */
  background-image:
    linear-gradient(to bottom, rgba(24, 34, 54, 0.07) 1px, transparent 1px),
    linear-gradient(to right, rgba(24, 34, 54, 0.06) 1px, transparent 1px);
  background-size:
    100% calc(100% / 5),
    calc((100% - var(--rail)) / 5) 100%;
  background-position:
    0 0,
    var(--rail) 0;
}
/* 今天那一列垫一层极淡的暖色，跟真周表 App 一样，眼睛先落这一列 */
.sr-week-body::after {
  content: '';
  position: absolute;
  inset: 0 auto 0 calc(var(--rail) + (100% - var(--rail)) / 5 * var(--today, 0));
  width: calc((100% - var(--rail)) / 5);
  background: rgba(196, 104, 28, 0.055);
  pointer-events: none;
}
.sr-week-head .is-today {
  color: var(--orange);
}
.sr-week-head .is-today::before {
  content: '';
  display: inline-block;
  width: 4px;
  height: 4px;
  margin-right: 4px;
  border-radius: 50%;
  background: var(--orange);
  vertical-align: 2px;
}
.sr-slot {
  display: grid;
  align-content: center;
  gap: 2px;
  padding: 0 10px 0 0;
  color: var(--mute);
  font-size: 10.5px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.sr-slot b {
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
}
.sr-lesson {
  --t: clamp(0, calc((var(--p) - var(--o)) / 0.14), 1);
  position: relative;
  display: grid;
  align-content: center;
  gap: 1px;
  margin: 3px 3px 3px 4px;
  padding: 8px 9px 8px 13px;
  overflow: hidden;
  border-radius: 8px;
  background: var(--tone);
  box-shadow:
    inset 0 0 0 1px rgba(24, 34, 54, 0.05),
    0 1px 2px rgba(24, 34, 54, 0.05);
  opacity: var(--t);
  transform: translateY(calc((1 - var(--t)) * 14px)) scale(calc(0.97 + var(--t) * 0.03));
}
/* 连堂的课从顶上往下写，单节的居中——一块 100px 高的空格里，字堆在顶上像没写完 */
.sr-lesson.is-long {
  align-content: start;
}
/* 左边这道竖色条是「课程类型」的锚，色块之间才分得开 */
.sr-lesson::before {
  content: '';
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: 4px;
  width: 3px;
  border-radius: 3px;
  background: var(--accent, rgba(23, 63, 122, 0.55));
}
.sr-lesson b {
  font-size: 13px;
  line-height: 1.3;
  text-wrap: balance;
}
.sr-lesson span {
  color: var(--sub);
  font-size: 11px;
  line-height: 1.3;
}
.sr-lesson i {
  margin-top: 2px;
  color: var(--accent, var(--mute));
  font-size: 10px;
  font-style: normal;
  font-weight: 700;
  letter-spacing: 0.02em;
  white-space: nowrap;
  opacity: 0.75;
}

/* 3 食堂 */
.sr-food {
  display: flex;
  flex-direction: column;
  height: auto;
  align-self: center;
  overflow: hidden;
}
.sr-food-row {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(150px, 1fr);
  gap: 14px;
  margin-bottom: 14px;
  /* 两行朝相反方向横移，等于一条横摇镜头；幅度太小就看不出在动 */
  transform: translateX(calc(var(--p) * var(--dir) * -90px));
}
.sr-food-row figure {
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
}
.sr-food-row img {
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: cover;
}
.sr-food-row figcaption {
  display: grid;
  gap: 3px;
  padding: 9px 11px 11px;
}
.sr-food-row b {
  overflow: hidden;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-food-row span {
  overflow: hidden;
  color: var(--mute);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-food-counts {
  display: flex;
  gap: 40px;
  padding-top: 4px;
}
.sr-food-counts b {
  display: block;
  color: var(--blue);
  font-size: clamp(34px, 2.8cqw, 46px);
  line-height: 1.05;
  font-variant-numeric: tabular-nums;
}
.sr-food-counts span {
  color: var(--mute);
  font-size: 13px;
}

/* 4 地图 */
.sr-map {
  display: flex;
  flex-direction: column;
  height: auto;
  align-self: center;
  padding: 0;
  overflow: hidden;
}
.sr-map-frame {
  position: relative;
  flex: 0 0 auto;
  aspect-ratio: 3 / 2;
  overflow: hidden;
}
.sr-map-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform: scale(calc(1.02 + var(--p) * 0.07)) translateY(calc(var(--p) * -1.2%));
}
.sr-map-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transform: scale(calc(1.02 + var(--p) * 0.07)) translateY(calc(var(--p) * -1.2%));
}
.sr-poi {
  --t: clamp(0, calc((var(--p) - var(--o)) / 0.09), 1);
  fill: #fff;
  stroke: var(--blue);
  stroke-width: 3;
  opacity: var(--t);
  transform: scale(var(--t));
  transform-box: fill-box;
  transform-origin: center;
}
.sr-poi.major {
  fill: var(--orange);
  stroke: #fff;
}
/* 每一段按自己的层数往外长：--t0 是它该亮的时间点，0.07 是单段生长窗口 */
.sr-net {
  --d: clamp(0, calc((var(--p) - var(--t0)) / 0.07), 1);
  /* 亮过之后往回收一点，前沿比身后亮，一眼能看出扩散方向 */
  --a: clamp(0, calc((var(--p) - var(--t0) - 0.07) / 0.22), 1);
  fill: none;
  stroke-width: calc(11px - 3px * var(--a));
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 1;
  stroke-dashoffset: calc(1 - var(--d));
  opacity: calc(var(--d) * (0.95 - 0.3 * var(--a)));
}
.sr-net.w-g1 {
  stroke: #c4681c;
}
.sr-net.w-g2 {
  stroke: #173f7a;
}
/* 两个出发点各做一圈呼吸，说明线是从哪冒出来的 */
.sr-gate {
  --t: clamp(0, calc(var(--p) / 0.06), 1);
  fill: none;
  stroke-width: 4;
  opacity: var(--t);
  transform: scale(calc(0.4 + 0.6 * var(--t)));
  transform-box: fill-box;
  transform-origin: center;
  animation: sr-gate-beat 2.4s ease-in-out infinite;
}
.sr-gate.w-g1 {
  stroke: #c4681c;
}
.sr-gate.w-g2 {
  stroke: #173f7a;
}
@keyframes sr-gate-beat {
  0%,
  100% {
    opacity: 0.35;
  }
  50% {
    opacity: 0.95;
  }
}
/* 地名跟着 POI 一起淡入，白描边压在底图上保证可读 */
.sr-poi-name {
  --t: clamp(0, calc((var(--p) - 0.1) / 0.14), 1);
  fill: #12294a;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.3px;
  paint-order: stroke;
  stroke: #fffcf4;
  stroke-width: 4.5;
  stroke-linejoin: round;
  opacity: var(--t);
}
.sr-chips {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 12px;
  list-style: none;
  background: var(--card);
  border-top: 1px solid var(--line);
}
.sr-chips li {
  --t: clamp(0, calc((var(--p) - 0.1) / 0.26), 1);
  display: grid;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-left: 3px solid var(--c);
  border-radius: 10px;
  background: #fff;
  opacity: var(--t);
}
.sr-chips b {
  font-size: 12.5px;
}
.sr-chips span {
  overflow: hidden;
  color: var(--sub);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-chips em {
  color: var(--mute);
  font-size: 11px;
  font-style: normal;
}
/* 米数和时间拆成两段，窄屏换行时不会把「分钟」劈成两半 */
.sr-chips em span + span::before {
  content: ' · ';
}

/* 5 小栖 */
.sr-xq {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 22px;
  align-items: start;
  height: auto;
  align-self: center;
}
.sr-xq-side {
  display: grid;
  align-self: start;
  gap: 8px;
  justify-items: center;
  color: var(--ink);
  font-size: 13.5px;
}
.sr-qa {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.sr-xq-ava {
  width: 96px;
  height: 96px;
  border-radius: 50%;
  border: 1px solid var(--line);
  background: #fff;
  object-fit: cover;
}
.sr-turn + .sr-turn {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px dashed var(--line);
}
.sr-q {
  margin: 0 0 10px;
  color: var(--ink);
  font-size: 17px;
  font-weight: 600;
}
.sr-steps {
  display: grid;
  gap: 9px;
  margin: 0 0 10px;
  padding: 0;
  list-style: none;
  counter-reset: sr-step;
}
.sr-steps li {
  --t: clamp(0, calc((var(--p) - var(--o)) / 0.09), 1);
  position: relative;
  padding-left: 28px;
  color: var(--sub);
  font-size: 15.5px;
  line-height: 1.62;
  opacity: var(--t);
  transform: translateY(calc((1 - var(--t)) * 10px));
}
.sr-steps li::before {
  counter-increment: sr-step;
  content: counter(sr-step);
  position: absolute;
  top: 1px;
  left: 0;
  display: grid;
  place-items: center;
  width: 19px;
  height: 19px;
  border-radius: 50%;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 11.5px;
  font-weight: 700;
}
.sr-mats {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.sr-mats li {
  --t: clamp(0, calc((var(--p) - var(--o)) / 0.09), 1);
  display: -webkit-box;
  overflow: hidden;
  color: var(--sub);
  font-size: 14.5px;
  line-height: 1.62;
  text-indent: -0.9em;
  padding-left: 0.9em;
  opacity: var(--t);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.sr-mats li::before {
  content: '· ';
  color: var(--orange);
  font-weight: 700;
}
.sr-more {
  margin: 0;
  color: var(--blue);
  font-size: 13px;
  font-weight: 600;
}
/* 出处信息横排三列，别让问答内容被一条竖列表拖长 */
.sr-meta {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin: 18px 0 0;
  padding: 14px 0 0;
  border-top: 1px solid var(--line);
  list-style: none;
}
.sr-meta li {
  display: grid;
  gap: 3px;
  align-content: start;
  padding: 9px 11px;
  border-radius: 10px;
  background: var(--blue-soft);
}
.sr-meta b {
  color: var(--blue);
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.5px;
}
.sr-meta span {
  color: var(--sub);
  font-size: 12px;
  line-height: 1.5;
}

/* 5 东盟：左列不再用国旗 emoji（Windows 渲染成字母乱码），改用护照戳式代码牌 */
.sr-asean {
  /* 内容行数固定（10 国 / 5 条 / 8 格），撑满 1080 高的舞台会在中间留 200px 空洞，
     所以这三屏改成「贴合内容 + 垂直居中」，让卡片本身是一块紧凑版面 */
  align-self: center;
  height: auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.sr-flags {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.sr-flags li {
  --t: clamp(0, calc((var(--p) - var(--o)) / 0.12), 1);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: clamp(10px, 0.8cqw, 16px);
  padding: clamp(14px, 1.15cqw, 22px) clamp(12px, 0.9cqw, 18px);
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
  opacity: var(--t);
  transform: translateY(calc((1 - var(--t)) * 12px));
}
.sr-flag {
  display: grid;
  place-items: center;
  width: clamp(44px, 2.55cqw, 58px);
  height: clamp(34px, 2cqw, 44px);
  border-radius: 8px;
  /* 东盟这屏的识别色是绿，互免不再用全站蓝 */
  background: #1a6b50;
  color: #fff;
  font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  font-size: clamp(12.5px, 0.72cqw, 15px);
  font-weight: 800;
  letter-spacing: 0.06em;
}
.sr-flag[data-visa='电子签'] {
  background: #2d7f8c;
}
.sr-flag[data-visa='落地签'] {
  background: #b9600f;
}
.sr-flag[data-visa='需签证'] {
  background: #8b3546;
}
.sr-flag-body {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.sr-flag-body b {
  font-size: 16px;
}
.sr-flag-body em {
  overflow: hidden;
  color: var(--mute);
  font-size: 12px;
  font-style: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-flag-tz {
  display: grid;
  justify-items: end;
  gap: 2px;
}
.sr-flag-tz b {
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.sr-flag-tz i {
  color: var(--mute);
  font-size: 11px;
  font-style: normal;
  white-space: nowrap;
}
.sr-asean-foot {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin: 16px 0 0;
  padding: 16px 0 0;
  border-top: 1px solid var(--line);
  list-style: none;
}
.sr-asean-foot li {
  display: grid;
  gap: 3px;
  text-align: center;
}
.sr-asean-foot b {
  color: #1a6b50;
  font-size: 30px;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.sr-asean-foot span {
  color: var(--mute);
  font-size: 12px;
}

/* 6 吉利 */
.sr-geely {
  align-self: center;
  height: auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.sr-jobs {
  display: grid;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.sr-jobs li {
  --t: clamp(0, calc((var(--p) - var(--o)) / 0.12), 1);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas:
    'kind title date'
    'kind dir date';
  gap: 4px 12px;
  align-items: center;
  padding: clamp(14px, 1.15cqw, 22px) clamp(14px, 0.95cqw, 19px);
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
  opacity: var(--t);
  transform: translateY(calc((1 - var(--t)) * 12px));
}
.sr-job-kind {
  grid-area: kind;
  padding: 4px 9px;
  border-radius: 5px;
  /* 吉利专区＝蓝，跟 /geely 页面同一支蓝，别再借全站橙 */
  background: #d8e4f7;
  color: #1b57a6;
  font-size: clamp(11.5px, 0.66cqw, 13px);
  font-weight: 700;
  white-space: nowrap;
}
.sr-jobs b {
  grid-area: title;
  overflow: hidden;
  font-size: clamp(15px, 0.92cqw, 19px);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-jobs em {
  grid-area: dir;
  overflow: hidden;
  color: var(--sub);
  font-size: clamp(12px, 0.7cqw, 14px);
  font-style: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-jobs i {
  grid-area: date;
  color: var(--mute);
  font-size: clamp(11.5px, 0.66cqw, 13.5px);
  font-style: normal;
  white-space: nowrap;
}
.sr-kindbar {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  margin: 20px 0 0;
  padding: 20px 0 0;
  border-top: 1px solid var(--line);
  list-style: none;
}
.sr-kindbar li {
  display: grid;
  gap: 3px;
  text-align: center;
}
.sr-kindbar b {
  color: var(--blue);
  font-size: clamp(28px, 2cqw, 38px);
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.sr-kindbar span {
  color: var(--mute);
  font-size: 11.5px;
}

/* 7 工具与常用网站：整张卡就是一扇真开着教务系统的窗，工具与分组退到左栏窄条 */
.sr-jw {
  align-self: center;
  margin: 0;
  padding: 0;
  overflow: hidden;
  border-radius: 14px;
  background: #fff;
}
.sr-jw-bar {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 12px;
  border-bottom: 1px solid rgba(24, 34, 54, 0.08);
  background: linear-gradient(#f8f4ea, #efe8d8);
}
.sr-jw-dots {
  display: flex;
  gap: 4px;
}
.sr-jw-dots i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: rgba(24, 34, 54, 0.2);
}
.sr-jw-url {
  overflow: hidden;
  color: var(--sub);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-jw-tag {
  margin-left: auto;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(26, 107, 80, 0.13);
  color: #1a6b50;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
.sr-jw-shot {
  position: relative;
  width: 100%;
  /* 定比例 + 限高：窗口再矮也整张装进来（contain），不会把登录按钮切一半；
     比例和素材一致，正常高度下就是严丝合缝 */
  aspect-ratio: 1000 / 564;
  max-height: min(62cqh, 560px);
  background: #fff;
}
.sr-jw-shot img {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: top center;
}
/* 底下压一道白纱：页面读起来像还没滚到底，而不是被裁断（纱薄一点，别糊到登录按钮） */
.sr-jw-shot::after {
  position: absolute;
  inset: auto 0 0;
  height: 14px;
  background: linear-gradient(rgba(255, 255, 255, 0), #fff);
  content: '';
  pointer-events: none;
}
/* 左栏信息条：工具 8 个 + 站点分组，全部退成一条窄轨，不跟窗口抢视线 */
.sr-rail {
  display: grid;
  order: 6;
  gap: 8px;
  margin-top: clamp(16px, 2.2cqh, 28px);
  padding-top: clamp(14px, 1.8cqh, 22px);
  border-top: 1px dashed var(--line);
}
.sr-rail-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}
.sr-rail-head b {
  font-size: clamp(11.5px, 0.68cqw, 13px);
  letter-spacing: 0.08em;
}
.sr-rail-head span {
  color: var(--mute);
  font-size: 10.5px;
  white-space: nowrap;
}
.sr-rail-head-sub {
  margin-top: 5px;
}
.sr-tool-rail {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 14px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.sr-tool-rail li {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
}
.sr-tool-rail b {
  color: rgba(23, 63, 122, 0.3);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  font-weight: 800;
}
.sr-tool-rail span {
  overflow: hidden;
  color: var(--ink);
  font-size: clamp(11.5px, 0.64cqw, 12.5px);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-zone-rail {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.sr-zone-rail li {
  --tone: #8a8577;
  display: flex;
  align-items: baseline;
  gap: 5px;
  padding: 3px 8px;
  border: 1px solid var(--line);
  border-left: 3px solid var(--tone);
  border-radius: 7px;
  background: #fbf8f0;
  font-size: 10.5px;
}
.sr-zone-rail li[data-tone='school'] {
  --tone: #c4681c;
  background: #fdf6ec;
}
.sr-zone-rail li[data-tone='asean'] {
  --tone: #1a6b50;
  background: #eff7f2;
}
.sr-zone-rail li[data-tone='geely'] {
  --tone: #1f62b8;
  background: #f1f5fc;
}
.sr-zone-rail b {
  color: var(--tone);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  font-weight: 800;
  line-height: 1;
}
.sr-zone-rail span {
  color: var(--sub);
}
.sr-zone-rail i {
  color: var(--tone);
  font-size: 9.5px;
  font-style: normal;
  white-space: nowrap;
}
.sr-zone-rail i.off {
  color: var(--mute);
}
.sr-rail-note {
  margin: 1px 0 0;
  color: var(--mute);
  font-size: 10px;
  line-height: 1.55;
}
.sr-rail-note b {
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.sr-rail-note code {
  padding: 0 3px;
  border-radius: 3px;
  background: rgba(24, 34, 54, 0.06);
  font-size: 9.5px;
}

/* 高窗口（4K 竖屏 / 拉高的窗口）：卡片跟着舞台无限拉长就散架了，
   统一封顶在 720，多出来的高度留给背景纹理和背景大字 */
@media (min-height: 1200px) {
  .sr-visual > .sr-card {
    align-self: center;
    max-height: 720px;
  }
  .sr-beat[data-layout='full'] > .sr-visual .sr-card {
    max-height: none;
  }
}

/* 视口矮到撑不开吸顶舞台（< 560）时才静止态排开 */
.showreel.stacked .sr-track {
  height: auto;
}
.showreel.stacked .sr-stage {
  position: static;
  display: block;
  gap: 56px;
  height: auto;
  padding: 56px 0;
  overflow: visible;
}
/* 静态排开时画幅不再是定位盒子，退回普通网格流（容器单位也一并关掉） */
.showreel.stacked .sr-frame {
  position: static;
  display: grid;
  gap: 56px;
  container-type: normal;
}
/* 每屏必须自己当定位盒子：底色层、满幅照片、巨字水印都挂在 .sr-beat 上，
   设成 static 会让它们集体逃到整条片子上，8 屏全叠一处 */
.showreel.stacked .sr-beat {
  position: relative;
  inset: auto;
  width: 100%;
  /* 静态排开时不再强行一屏高：窄屏上 8×86svh 会把页面拉到六米长，
     文案和卡片之间还空出一大片。让它按内容高度走，屏与屏之间用留白分隔 */
  min-height: auto;
  padding-block: 44px;
  grid-template-rows: auto;
  align-content: start;
  opacity: 1;
  visibility: visible;
}
.showreel.stacked .sr-beat > .sr-visual {
  transform: none;
}
.showreel.stacked .sr-beat::after {
  transform: none;
}
.showreel.stacked .sr-ticks {
  display: none;
}
/* 系统「减少动态效果」只停光标闪烁这一处装饰，片子的切镜和运镜照旧——
   这是站点的门面演示，停下来就只剩一张张静态海报 */
.showreel.reduced .sr-caret {
  animation: none;
}

/* 视口不高时舞台放不下两行菜品，第二行收起，保证数字不被裁掉 */
@media (max-height: 720px) {
  .sr-food-row + .sr-food-row {
    display: none;
  }
  /* 600 出头的窗口里东盟卡比舞台还高，整块会被上下切掉：行距、内边距、旗标一起收一档 */
  .sr-flags {
    gap: 8px;
  }
  .sr-flags li {
    padding: 8px 10px;
  }
  .sr-flag {
    width: clamp(36px, 2.2cqw, 46px);
    height: clamp(26px, 1.6cqw, 34px);
  }
  .sr-flag-body b {
    font-size: 14px;
  }
  .sr-flag-body em {
    font-size: 11px;
  }
  .sr-asean-foot {
    padding-top: 8px;
  }
  .sr-asean-foot b {
    font-size: clamp(20px, 1.8cqw, 26px);
  }
}

@media (max-width: 900px) {
  /* 手机上单列堆叠，横向位移会顶到屏幕边（文案只有 18px 边距），
     所以手机只保留纵向起伏，拒绝横向推拉 */
  .sr-copy {
    transform: translate3d(0, calc((1 - var(--e, 1)) * 16px + var(--x, 0) * -14px), 0);
  }
  .sr-visual {
    transform: translate3d(0, calc(var(--d, 0) * -10px), 0) scale(calc(0.975 + 0.025 * var(--e, 1)));
  }
  /* 手机上卡片几乎顶到屏幕底，右边这条尺子也容易压到内容，让位 */
  .sr-ticks {
    right: 6px;
    gap: 7px;
  }
  .sr-ticks button {
    width: 12px;
  }
  .sr-ticks button.on {
    width: 22px;
  }
  /* 手机上一行装不下：这行小字会溢出到被切掉的下半屏，文案里已经说过 9/39 */
  .sr-rail-note {
    display: none;
  }
  /* 背景大字在手机上会顶到分组胶囊：缩到 92px 再压到画面底边，只留一道字口 */
  .sr-beat::after {
    bottom: -0.46em;
    font-size: 92px;
  }
  .sr-beat {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    padding: 0 18px;
    align-content: center;
    align-content: safe center;
  }
  /* 手机上镜像与满幅都退回单列：横竖都没地方左右分栏 */
  .sr-beat[data-layout='mirror'] {
    grid-template-columns: minmax(0, 1fr);
  }
  .sr-beat[data-layout='mirror'] > .sr-copy,
  .sr-beat[data-layout='mirror'] > .sr-visual {
    grid-column: 1;
    grid-row: auto;
  }
  .sr-beat[data-layout='mirror']::after {
    right: auto;
    left: 18px;
  }
  .sr-beat[data-layout='full'] {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding: 0 18px;
  }
  .sr-beat[data-layout='full'] > .sr-visual {
    position: static;
    display: block;
  }
  .sr-beat[data-layout='full'] > .sr-visual::after {
    display: none;
  }
  .sr-beat[data-layout='full'] > .sr-visual .sr-card {
    height: auto;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--card);
    box-shadow: var(--sh);
  }
  .sr-beat[data-layout='full'] > .sr-copy {
    position: static;
    width: auto;
  }
  .sr-beat[data-layout='full'] > .sr-visual .sr-food {
    padding-left: 0;
  }
  /* 手机上文案里已经有 2365，卡里这张数字牌留着就是重复 */
  .sr-beat[data-layout='full'] .sr-food-counts {
    display: none;
  }
  .sr-visual {
    /* 单列时不要再 stretch：空间不够时卡片会越过文案往上溢 */
    display: block;
    align-self: start;
    padding: 0;
  }
  .sr-card {
    padding: 12px;
  }
  /* 单列不是「一套写死的手机值」：360 和 900 都走这一档，
     字号必须跟着画幅宽度连续走，否则整段小屏长得一模一样 */
  .sr-copy h2 {
    margin: 8px 0 10px;
    font-size: clamp(24px, 5.2cqw, 44px);
    letter-spacing: -0.6px;
  }
  .sr-kpi {
    gap: 8px;
    margin: 2px 0 4px;
  }
  .sr-kpi b {
    font-size: clamp(40px, 10.6cqw, 92px);
    letter-spacing: -1.6px;
  }
  .sr-kpi i {
    font-size: 11.5px;
  }
  .sr-copy p {
    margin-bottom: 12px;
    font-size: clamp(12.5px, 2.7cqw, 16px);
    line-height: 1.6;
  }
  .sr-hint {
    display: none;
  }
  .sr-cta {
    padding: 10px 18px;
    font-size: 14px;
  }
  .sr-ticks {
    display: none;
  }

  /* 搜索：条目按内容高排，不再被均分拉高，5 条才塞得进一屏 */
  .sr-search {
    height: auto;
    align-self: center;
  }
  .sr-results {
    flex: none;
    grid-auto-rows: auto;
    gap: 8px;
    margin-top: 12px;
  }
  .sr-searchbar {
    padding: 10px 12px;
  }
  .sr-results li {
    gap: 4px 8px;
    padding: 10px 12px;
  }
  .sr-results b {
    font-size: 13.5px;
  }
  .sr-doc-src {
    font-size: 11.5px;
    line-height: 1.5;
  }

  /* 课表：5 个日列放不下课名，整张周表横向滚动；大节列加宽，时间不竖排 */
  .sr-week {
    --rail: 76px;
    height: auto;
    align-self: center;
    max-height: none;
    padding: 11px 12px 10px;
  }
  .sr-week-bar {
    padding-bottom: 8px;
    margin-bottom: 9px;
  }
  .sr-week-scroll {
    margin: 0 -12px;
    padding: 0 12px 10px;
  }
  .sr-week-head,
  .sr-week-body {
    min-width: 620px;
  }
  .sr-week-body {
    /* 手机上锁死行高：不锁的话 5 行会被内容推到 75px/行，整卡超过一屏被裁 */
    min-height: 0;
    grid-template-rows: repeat(5, 62px);
  }
  .sr-slot {
    font-size: 10px;
  }
  .sr-slot b {
    font-size: 11.5px;
  }
  .sr-lesson {
    margin: 2px;
    padding: 6px 7px 6px 11px;
  }
  .sr-lesson b {
    font-size: 12px;
  }
  .sr-lesson span {
    font-size: 10.5px;
  }
  .sr-lesson i {
    display: none;
  }

  /* 食堂：4 列在 390 宽下必然溢出，改成 2 列 2 行，菜名折两行 */
  .sr-food-row {
    grid-auto-flow: row;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin-bottom: 10px;
  }
  /* 满幅那套「行比容器宽 184px 好让镜头摇」在手机上会顶出屏幕，
     这里退回容器宽，摇镜也停掉 */
  .sr-beat[data-layout='full'] .sr-food-row {
    width: auto;
    margin-left: 0;
    transform: none;
    grid-auto-flow: row;
    grid-auto-columns: auto;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .sr-beat[data-layout='full'] .sr-food-row figure:nth-child(n + 3) {
    display: none;
  }
  .sr-food-row figure:nth-child(n + 4) {
    display: none;
  }
  .sr-food-row b {
    display: -webkit-box;
    overflow: hidden;
    white-space: normal;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
  .sr-food-counts {
    gap: 24px;
  }
  .sr-food-counts b {
    font-size: 30px;
  }

  /* 地图：地名字号按屏幕重算，出处只剩路线名和米数 */
  .sr-poi-name {
    font-size: 34px;
    stroke-width: 8;
  }
  .sr-poi-name.t-library {
    display: none;
  }
  .sr-chips {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    padding: 8px;
  }
  .sr-chips li {
    padding: 7px 8px;
  }
  .sr-chips b {
    font-size: 11.5px;
  }
  .sr-chips span {
    display: none;
  }
  .sr-chips em {
    font-size: 10.5px;
    line-height: 1.35;
  }
  .sr-chips em span {
    display: block;
  }
  .sr-chips em span + span::before {
    content: none;
  }
  /* 手机地图只有 330 宽。整张网 182 段，线再粗就糊成色块，压到 12px 才看得出是路 */
  .sr-net {
    stroke-width: calc(12px - 4px * var(--a));
  }
  .sr-gate {
    stroke-width: 6;
  }

  /* 小栖：两轮问答要一起塞进 684 高的舞台 */
  .sr-xq {
    grid-template-columns: 58px minmax(0, 1fr);
    gap: 10px;
  }
  .sr-xq-ava {
    width: 58px;
    height: 58px;
  }
  .sr-q {
    margin-bottom: 7px;
    font-size: 13px;
  }
  .sr-steps {
    gap: 6px;
    margin-bottom: 7px;
  }
  .sr-steps li {
    padding-left: 21px;
    font-size: 12px;
    line-height: 1.45;
  }
  .sr-steps li::before {
    width: 16px;
    height: 16px;
    font-size: 10px;
  }
  .sr-mats li {
    font-size: 11px;
    line-height: 1.42;
  }
  .sr-turn + .sr-turn {
    margin-top: 9px;
    padding-top: 8px;
  }
  .sr-more {
    font-size: 11.5px;
  }
  .sr-meta {
    display: none;
  }

  /* 新增三屏：手机上压紧行高，保证一屏塞下 */
  .sr-results li:nth-child(n + 5) {
    display: none;
  }
  .sr-flags {
    gap: 6px;
  }
  .sr-flags li {
    grid-template-columns: 32px minmax(0, 1fr);
    gap: 8px;
    padding: 7px 9px;
  }
  .sr-flag {
    width: 32px;
    height: 26px;
    border-radius: 6px;
    font-size: 10px;
    letter-spacing: 0.02em;
  }
  .sr-flag-body b {
    font-size: 12.5px;
  }
  .sr-flag-body em {
    font-size: 10px;
  }
  .sr-flag-tz {
    display: none;
  }
  .sr-asean-foot {
    margin-top: 8px;
    padding-top: 8px;
  }
  .sr-asean-foot b {
    font-size: 19px;
  }
  .sr-asean-foot span {
    font-size: 10px;
  }
  .sr-jobs {
    gap: 6px;
  }
  .sr-jobs li {
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-areas:
      'kind title'
      'kind dir';
    gap: 2px 8px;
    padding: 7px 10px;
  }
  .sr-jobs i {
    display: none;
  }
  .sr-jobs b {
    font-size: 12.5px;
  }
  .sr-jobs em {
    font-size: 10.5px;
  }
  .sr-job-kind {
    padding: 3px 7px;
    font-size: 10px;
  }
  .sr-kindbar {
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
    margin-top: 8px;
    padding-top: 8px;
  }
  .sr-kindbar b {
    font-size: 17px;
  }
  .sr-kindbar span {
    font-size: 9px;
  }
  /* 手机上这屏先给窗，再给左栏那条信息：窗口在上，读起来才是「打开就能用」 */
  .showreel .sr-beat[data-ghost='TOOLS'] > .sr-visual {
    order: -1;
  }
  .sr-jw-bar {
    padding: 5px 8px;
  }
  .sr-jw-url {
    font-size: 10px;
  }
  .sr-jw-tag {
    font-size: 9px;
  }
  .sr-rail {
    gap: 6px;
    margin-top: 12px;
    padding-top: 10px;
  }
  .sr-rail-head span {
    font-size: 9.5px;
  }
  .sr-tool-rail {
    gap: 3px 10px;
  }
  .sr-tool-rail span {
    font-size: 11px;
  }
  .sr-zone-rail {
    gap: 12px;
  }
  /* 手机上四个分组压成一行纯数字，胶囊壳子和「嵌 2 / 全外开」都收掉 */
  .sr-zone-rail li {
    padding: 0;
    border: 0;
    background: none;
    font-size: 9.5px;
  }
  .sr-zone-rail b {
    font-size: 11.5px;
  }
  .sr-zone-rail i {
    display: none;
  }
  .sr-rail-note {
    display: none;
  }
}

/* 窄一档的本子上四颗分组胶囊要挤成两行：壳子收薄，让它们排成一行 */
@media (min-width: 901px) and (max-width: 1500px) {
  .sr-zone-rail {
    gap: 5px;
  }
  .sr-zone-rail li {
    gap: 4px;
    padding: 2px 6px;
  }
}

/* 本子这一档（1366×768 / 1440×800）卡片已经贴到底：窗口再收一格，留出白边 */
@media (min-width: 901px) and (max-height: 820px) {
  .sr-jw-shot {
    max-height: min(58cqh, 470px);
  }
  .sr-jw-shot::after {
    height: 16px;
  }
  /* 短屏上左栏本来就挤到画面底边，那行小字会压到背景大字，直接收掉 */
  .sr-rail-note {
    display: none;
  }
}

/* 小屏手机（SE 这一档）舞台只有 500px 高：这一屏只留「教务系统在站内打开」，
   工具与分组由 /service 承接，别硬塞进被切掉的下半屏 */
@media (max-width: 900px) and (max-height: 780px) {
  .showreel .sr-beat[data-ghost='TOOLS'] .sr-copy p {
    display: none;
  }
  .sr-rail {
    display: none;
  }
}
</style>
