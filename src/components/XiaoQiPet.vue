<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { CSSProperties } from 'vue'
import { useRoute } from 'vue-router'

interface DragState {
  id: number
  x: number
  y: number
  left: number
  top: number
  w: number
  h: number
  moved: boolean
}

interface StoredPosition {
  left: number
  top: number
  mobile: boolean
}

interface Point {
  left: number
  top: number
}

const route = useRoute()
const element = ref<HTMLAnchorElement | null>(null)
const bubbleText = ref('校园问答')
const hopping = ref(false)
const looking = ref(false)
const walking = ref(false)
const speaking = ref(false)
const dragging = ref(false)
const hovered = ref(false)
const position = ref<Point | null>(null)
/** 绑定模式（首页桌面端）：锚定通知卡，随窗口缩放重新对位，不再使用 localStorage 保存的位置。 */
const docked = ref(false)

const KEY = 'xycg-pet-pos-v2'
const MOTION_KEY = 'xycg-pet-motion'
const DEFAULT_BUBBLE = '校园问答'
const THRESHOLD = 6
const motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null

function readForceMotion(): boolean {
  const mode = new URLSearchParams(location.search).get('xq-motion')
  if (mode === 'force') {
    try {
      localStorage.setItem(MOTION_KEY, 'force')
    } catch {
      /* 隐私模式下 storage 可能不可写，URL 参数仍生效 */
    }
    return true
  }
  if (mode === 'auto') {
    try {
      localStorage.removeItem(MOTION_KEY)
    } catch {
      /* ignore */
    }
    return false
  }
  try {
    return localStorage.getItem(MOTION_KEY) === 'force'
  } catch {
    return false
  }
}

const initialForceMotion = readForceMotion()
// 系统开启“减少动态”时默认不跑；?xq-motion=force 只给桌宠开动画，其他 UI 仍遵守偏好。
let reduceMotion = Boolean(motionQuery?.matches) && !initialForceMotion
document.documentElement.classList.toggle('xq-force-motion', initialForceMotion)

let drag: DragState | null = null
let suppressClick = false
let home: Point | null = null
let walkToken = 0
let idleTimer: number | null = null
let speakTimer: number | null = null
let lastMode = isMobile()

const positionStyle = computed<CSSProperties | undefined>(() =>
  position.value
    ? {
        position: 'fixed',
        left: `${Math.round(position.value.left)}px`,
        top: `${Math.round(position.value.top)}px`,
        right: 'auto',
        bottom: 'auto',
      }
    : undefined,
)

function isMobile(): boolean {
  return window.innerWidth < 700
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function box(): { w: number; h: number } {
  const node = element.value
  if (!node) return { w: 0, h: 0 }
  const rect = node.getBoundingClientRect()
  return { w: rect.width, h: rect.height }
}

function moveTo(left: number, top: number): void {
  position.value = { left: Math.round(left), top: Math.round(top) }
}

function storedPosition(): StoredPosition | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as StoredPosition
    return value && Number.isFinite(value.left) && Number.isFinite(value.top) ? value : null
  } catch {
    return null
  }
}

function savePosition(): void {
  if (!position.value) return
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({ left: position.value.left, top: position.value.top, mobile: isMobile() }),
    )
  } catch {
    /* ignore */
  }
}

function restorePosition(): void {
  const node = element.value
  if (!node) return
  const stored = storedPosition()
  if (!stored || stored.mobile !== isMobile()) return
  const bounds = box()
  const left = clamp(stored.left, 8, window.innerWidth - bounds.w - 8)
  const top = clamp(stored.top, 8, window.innerHeight - bounds.h - 8)
  moveTo(left, top)
  home = { left, top }
}

function isHomeDocked(): boolean {
  // 桌面首页绑定到通知卡；窄屏交给 CSS 的右下悬浮位，避免顶到换行后的导航栏。
  return String(route.meta.bodyClass || '') === 'home-page' && window.innerWidth >= 981
}

/** 首页绑定模式：横向锚定通知卡（居中于卡片上方），纵向固定在视口（气泡顶在导航栏底线，下滑保持可见）。 */
function dockToCard(): void {
  const card = document.querySelector('.notice-hero')
  if (!card) return
  const rect = card.getBoundingClientRect()
  const size = box()
  if (!size.w) return
  const left = rect.left + rect.width / 2 - size.w / 2
  position.value = { left: Math.round(left), top: 73 }
  home = { left: position.value.left, top: 73 }
}

function resetPosition(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
  walkToken++
  walking.value = false
  position.value = null
  home = null
}

function say(text: string, duration = 2200): void {
  if (!element.value) return
  if (speakTimer) window.clearTimeout(speakTimer)
  bubbleText.value = text
  speaking.value = false
  void element.value.offsetWidth
  speaking.value = true
  speakTimer = window.setTimeout(() => {
    bubbleText.value = DEFAULT_BUBBLE
    speaking.value = false
  }, duration)
}

function hop(): void {
  if (reduceMotion || !element.value) return
  looking.value = false
  hopping.value = false
  void element.value.offsetWidth
  hopping.value = true
  window.setTimeout(() => {
    hopping.value = false
  }, 950)
}

function look(): void {
  if (reduceMotion || !element.value) return
  hopping.value = false
  looking.value = false
  void element.value.offsetWidth
  looking.value = true
  window.setTimeout(() => {
    looking.value = false
  }, 2200)
}

function canIdle(): boolean {
  return (
    Boolean(element.value) && !document.hidden && !drag && !dragging.value && !walking.value && !hovered.value
  )
}

function ensureHome(): Point {
  if (home) return home
  const node = element.value
  if (node) {
    const rect = node.getBoundingClientRect()
    home = { left: rect.left, top: rect.top }
  } else {
    home = { left: 0, top: 0 }
  }
  return home
}

function wander(): void {
  if (reduceMotion || !canIdle()) return
  const node = element.value
  if (!node) return
  const bounds = box()
  const base = ensureHome()
  if (!position.value) {
    moveTo(base.left, base.top)
    void node.offsetWidth
  }
  const token = ++walkToken
  const direction = Math.random() < 0.5 ? -1 : 1
  const left = clamp(base.left + direction * (18 + Math.random() * 26), 8, window.innerWidth - bounds.w - 8)
  const top = clamp(base.top + (Math.random() * 2 - 1) * 12, 8, window.innerHeight - bounds.h - 8)
  walking.value = true
  moveTo(left, top)
  window.setTimeout(() => {
    if (token !== walkToken || !element.value) return
    walking.value = false
    window.setTimeout(
      () => {
        if (token !== walkToken || drag || !element.value) return
        walking.value = true
        moveTo(base.left, base.top)
        window.setTimeout(() => {
          if (token === walkToken) walking.value = false
        }, 1500)
      },
      500 + Math.random() * 500,
    )
  }, 1500)
}

function scheduleIdle(): void {
  if (!element.value) return
  if (idleTimer) window.clearTimeout(idleTimer)
  idleTimer = window.setTimeout(
    () => {
      if (canIdle()) {
        const random = Math.random()
        // 闲逛 45% / 跳 27% / 张望 14% / 说话 14%
        if (random < 0.45) wander()
        else if (random < 0.72) hop()
        else if (random < 0.86) look()
        else say(['在的', '看通知？', '要查啥', '帮你挑了几个'][Math.floor(Math.random() * 4)], 2200)
      }
      scheduleIdle()
    },
    2600 + Math.random() * 2600,
  )
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  const node = element.value
  if (!node) return
  walkToken++
  walking.value = false
  const rect = node.getBoundingClientRect()
  drag = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    left: rect.left,
    top: rect.top,
    w: rect.width,
    h: rect.height,
    moved: false,
  }
  try {
    node.setPointerCapture(event.pointerId)
  } catch {
    /* ignore */
  }
}

function onPointerMove(event: PointerEvent): void {
  const node = element.value
  if (!node || !drag || event.pointerId !== drag.id) return
  const dx = event.clientX - drag.x
  const dy = event.clientY - drag.y
  if (!drag.moved && Math.sqrt(dx * dx + dy * dy) > THRESHOLD) {
    drag.moved = true
    suppressClick = true
    dragging.value = true
    hopping.value = false
    looking.value = false
  }
  if (!drag.moved) return
  event.preventDefault()
  moveTo(
    clamp(drag.left + dx, 8, window.innerWidth - drag.w - 8),
    clamp(drag.top + dy, 8, window.innerHeight - drag.h - 8),
  )
}

function finishDrag(): void {
  const node = element.value
  if (!node || !drag) return
  const moved = drag.moved
  const pointerId = drag.id
  drag = null
  dragging.value = false
  if (moved) {
    const rect = node.getBoundingClientRect()
    home = { left: rect.left, top: rect.top }
    savePosition()
    hop()
    say('晕了…', 1300)
    window.setTimeout(() => {
      suppressClick = false
    }, 450)
  }
  try {
    node.releasePointerCapture(pointerId)
  } catch {
    /* ignore */
  }
}

function onClick(event: MouseEvent, navigate: (event?: MouseEvent) => unknown): void {
  if (suppressClick) {
    event.preventDefault()
    event.stopPropagation()
    suppressClick = false
    return
  }
  navigate(event)
}

function onPointerEnter(): void {
  hovered.value = true
  if (!drag && !reduceMotion) look()
}

function onPointerLeave(): void {
  hovered.value = false
}

function onContextMenu(): void {
  resetPosition()
  if (docked.value) dockToCard()
  hop()
  say('回位啦', 1400)
}

function onResize(): void {
  const dock = isHomeDocked()
  if (dock !== docked.value) {
    // 进入/离开绑定模式：清掉内联定位，交还给 CSS 或重新锚定
    docked.value = dock
    lastMode = isMobile()
    if (dock) dockToCard()
    else {
      position.value = null
      home = null
    }
    return
  }
  if (dock) {
    // 绑定模式：任何缩放都重新贴回通知卡，不残留旧坐标
    dockToCard()
    return
  }
  if (isMobile() !== lastMode) {
    lastMode = isMobile()
    resetPosition()
    return
  }
  if (!position.value) {
    home = null
    return
  }
  const bounds = box()
  const left = clamp(position.value.left, 8, window.innerWidth - bounds.w - 8)
  const top = clamp(position.value.top, 8, window.innerHeight - bounds.h - 8)
  moveTo(left, top)
  home = { left, top }
  savePosition()
}

function onVisibility(): void {
  if (!document.hidden) scheduleIdle()
}

function syncMotionPreference(): void {
  const forced = readForceMotion()
  reduceMotion = Boolean(motionQuery?.matches) && !forced
  document.documentElement.classList.toggle('xq-force-motion', forced)
}

function onStorage(event: StorageEvent): void {
  if (event.key === MOTION_KEY) syncMotionPreference()
}

watch(
  () => route.fullPath,
  async () => {
    await nextTick()
    syncMotionPreference()
    docked.value = isHomeDocked()
    if (docked.value) {
      dockToCard()
      return
    }
    // 离开首页：清掉绑定坐标，回到固定悬浮模式（恢复本机保存的位置）
    position.value = null
    home = null
    const stored = storedPosition()
    if (stored && stored.mobile === isMobile()) {
      restorePosition()
    }
  },
)

onMounted(async () => {
  await nextTick()
  syncMotionPreference()
  docked.value = isHomeDocked()
  if (docked.value) dockToCard()
  else restorePosition()
  scheduleIdle()
  window.addEventListener('resize', onResize)
  window.addEventListener('storage', onStorage)
  motionQuery?.addEventListener('change', syncMotionPreference)
  document.addEventListener('visibilitychange', onVisibility)
})

onBeforeUnmount(() => {
  walkToken++
  if (idleTimer) window.clearTimeout(idleTimer)
  if (speakTimer) window.clearTimeout(speakTimer)
  window.removeEventListener('resize', onResize)
  window.removeEventListener('storage', onStorage)
  motionQuery?.removeEventListener('change', syncMotionPreference)
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>

<template>
  <RouterLink v-slot="{ href, navigate }" custom to="/xiaoqi">
    <a
      ref="element"
      class="xq-fab"
      :class="{
        'is-hop': hopping,
        'is-look': looking,
        'is-walking': walking,
        'is-speak': speaking,
        'is-dragging': dragging,
      }"
      :style="positionStyle"
      :href="href"
      aria-label="问小栖"
      title="拖动可移动 · 右键回位"
      draggable="false"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="finishDrag"
      @pointercancel="finishDrag"
      @pointerenter="onPointerEnter"
      @pointerleave="onPointerLeave"
      @click="onClick($event, navigate)"
      @contextmenu.prevent="onContextMenu"
      @dragstart.prevent
    >
      <span class="xq-fab-tx"
        ><b>问小栖</b><em>{{ bubbleText }}</em></span
      >
      <img class="xq-fig" src="/img/brand/xiaoqi.png?v=4" alt="小栖" draggable="false" />
    </a>
  </RouterLink>
</template>
