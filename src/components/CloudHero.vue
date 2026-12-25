<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { HeroTab } from './heroTabs'

const props = withDefaults(
  defineProps<{
    kicker: string
    title: string
    sub?: string
    theme?: 'blue' | 'forest' | 'school'
    tabs?: HeroTab[]
    modelValue?: string
    tabsLabel?: string
  }>(),
  { sub: '', theme: 'forest', modelValue: '', tabsLabel: '内容切换' },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const slotByKey = computed(() => {
  const list = props.tabs ?? []
  const slots: Record<string, number> = {}
  if (!list.length) return slots
  const activeIndex = Math.max(
    0,
    list.findIndex((tab) => tab.key === props.modelValue),
  )
  list.forEach((tab, index) => {
    const offset = (index - activeIndex + list.length) % list.length
    slots[tab.key] = offset === 0 ? 1 : offset === 1 ? 0 : 2
  })
  return slots
})

const wrappingKey = ref<string | null>(null)
const wrapHidden = ref(false)
let wrapRevealTimer: ReturnType<typeof setTimeout> | undefined
let wrapClearTimer: ReturnType<typeof setTimeout> | undefined

function clearWrapTimers() {
  if (wrapRevealTimer) clearTimeout(wrapRevealTimer)
  if (wrapClearTimer) clearTimeout(wrapClearTimer)
}

watch(
  () => props.modelValue,
  (next, previous) => {
    const list = props.tabs ?? []
    if (!previous || !next || previous === next || list.length !== 3) return
    const from = list.findIndex((tab) => tab.key === previous)
    const to = list.findIndex((tab) => tab.key === next)
    if (from < 0 || to < 0) return
    const step = (to - from + list.length) % list.length
    if (step !== 1 && step !== 2) return
    const key = step === 1 ? list[(to + 1) % list.length].key : list[(to + list.length - 1) % list.length].key
    if (!key) return

    clearWrapTimers()
    wrappingKey.value = key
    wrapHidden.value = false
    requestAnimationFrame(() => {
      if (wrappingKey.value === key) wrapHidden.value = true
    })
    wrapRevealTimer = setTimeout(() => {
      wrapHidden.value = false
    }, 860)
    wrapClearTimer = setTimeout(() => {
      wrappingKey.value = null
      wrapHidden.value = false
    }, 1150)
  },
)

onBeforeUnmount(clearWrapTimers)
</script>

<template>
  <section class="cloud-hero" :class="`cloud-hero--${theme}`">
    <span class="cloud-hero__grid" aria-hidden="true"></span>
    <span class="cloud-hero__ring ring-a" aria-hidden="true"></span>
    <span class="cloud-hero__ring ring-b" aria-hidden="true"></span>
    <span class="cloud-hero__glow" aria-hidden="true"></span>
    <div v-if="tabs?.length" class="container cloud-hero__in cloud-hero__in--split">
      <div class="cw-hero-split" role="tablist" :aria-label="tabsLabel">
        <span class="cw-hero-fill is-on" aria-hidden="true"></span>

        <div
          v-for="tab in tabs"
          :id="`cw-hero-${tab.key}`"
          :key="tab.key"
          class="cw-hero-side"
          :class="[
            `cw-hero-side--${tab.key}`,
            `cw-hero-slot-${slotByKey[tab.key]}`,
            {
              'is-active': modelValue === tab.key,
              'is-dim': modelValue !== tab.key,
              'is-wrapping': wrappingKey === tab.key,
              'is-wrap-hidden': wrappingKey === tab.key && wrapHidden,
            },
          ]"
          role="tab"
          tabindex="0"
          :aria-selected="modelValue === tab.key"
          :aria-controls="`cw-panel-${tab.key}`"
          @click="emit('update:modelValue', tab.key)"
          @keydown.enter.prevent="emit('update:modelValue', tab.key)"
          @keydown.space.prevent="emit('update:modelValue', tab.key)"
        >
          <span class="cw-kicker">{{ tab.kicker }}</span>
          <h1>{{ tab.title }}</h1>
          <p>{{ tab.desc }}</p>
          <span class="cw-hero-meta">
            <template v-for="(part, index) in tab.meta" :key="`${tab.key}-meta-${index}`">
              <span v-if="index" class="cw-meta-dot">·</span>
              <span>{{ part }}</span>
            </template>
          </span>
          <span class="cw-hero-mini">{{ tab.mini }}</span>
        </div>
      </div>
    </div>
    <div v-else-if="$slots.split" class="container cloud-hero__in cloud-hero__in--split">
      <slot name="split" />
    </div>
    <div v-else class="container cloud-hero__in">
      <div class="cloud-hero__copy">
        <span class="cloud-hero__kicker">{{ kicker }}</span>
        <h1>{{ title }}</h1>
        <p v-if="sub">{{ sub }}</p>
        <div v-if="$slots.actions" class="cloud-hero__actions">
          <slot name="actions" />
        </div>
      </div>
      <div v-if="$slots.aside" class="cloud-hero__aside">
        <slot name="aside" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.cloud-hero {
  /* 以绿色（东盟）页为三个专区标题盒的基准，蓝/米色只覆盖颜色 token */
  --ch-bg-glow: radial-gradient(110% 90% at 86% -16%, rgba(232, 193, 122, 0.3) 0%, transparent 58%);
  --ch-bg: linear-gradient(150deg, #082923 0%, #10453a 53%, #1a6b50 100%);
  --ch-grid-a: rgba(232, 193, 122, 0.12);
  --ch-grid-b: rgba(232, 193, 122, 0.09);
  --ch-ring: rgba(232, 193, 122, 0.26);
  --ch-ring-b: rgba(232, 193, 122, 0.12);
  --ch-glow: radial-gradient(circle, rgba(45, 160, 120, 0.55) 0%, transparent 70%);
  --ch-ink: #fff;
  --ch-kicker: #e8c17a;
  --ch-copy: rgba(255, 255, 255, 0.7);
  --ch-aside-border: rgba(232, 193, 122, 0.4);
  --ch-aside-border-top: rgba(232, 193, 122, 0.34);
  --ch-aside-text: rgba(255, 255, 255, 0.72);
  --ch-aside-strong: #fff;
  --ch-aside-accent: #e8c17a;
  --ch-action-bg: #e8c17a;
  --ch-action-ink: #0a2c27;
  --ch-action-border: rgba(232, 193, 122, 0.72);
  --ch-action-ghost-bg: rgba(255, 255, 255, 0.08);
  --ch-action-ghost-ink: #fff;
  --ch-action-ghost-border: rgba(255, 255, 255, 0.28);
  position: relative;
  overflow: hidden;
  background: var(--ch-bg-glow), var(--ch-bg);
  color: var(--ch-ink);
}
.cloud-hero--blue {
  --ch-bg-glow: radial-gradient(120% 110% at 88% -18%, rgba(112, 184, 255, 0.34) 0%, transparent 58%);
  --ch-bg: linear-gradient(138deg, #081d42 0%, #113c84 54%, #1a57b2 100%);
  --ch-grid-a: rgba(255, 255, 255, 0.07);
  --ch-grid-b: rgba(255, 255, 255, 0.05);
  --ch-ring: rgba(255, 255, 255, 0.14);
  --ch-ring-b: rgba(255, 255, 255, 0.08);
  --ch-glow: radial-gradient(circle, rgba(100, 190, 255, 0.22) 0%, transparent 70%);
  --ch-ink: #fff;
  --ch-kicker: #a9d2ff;
  --ch-copy: rgba(255, 255, 255, 0.7);
  --ch-aside-border: rgba(255, 255, 255, 0.24);
  --ch-aside-border-top: rgba(255, 255, 255, 0.22);
  --ch-aside-text: rgba(255, 255, 255, 0.72);
  --ch-aside-strong: #fff;
  --ch-aside-accent: #a9d2ff;
  --ch-action-bg: #fff;
  --ch-action-ink: #0f3d7a;
  --ch-action-border: #8dc0ff;
  --ch-action-ghost-bg: rgba(255, 255, 255, 0.08);
  --ch-action-ghost-ink: #fff;
  --ch-action-ghost-border: rgba(255, 255, 255, 0.32);
}
.cloud-hero--school {
  --ch-bg-glow: radial-gradient(120% 110% at 88% -18%, rgba(207, 155, 84, 0.24) 0%, transparent 58%);
  --ch-bg: linear-gradient(138deg, #f4e6cc 0%, #e9d5b3 54%, #dcc095 100%);
  --ch-grid-a: rgba(120, 88, 45, 0.1);
  --ch-grid-b: rgba(120, 88, 45, 0.07);
  --ch-ring: rgba(139, 99, 48, 0.18);
  --ch-ring-b: rgba(139, 99, 48, 0.11);
  --ch-glow: radial-gradient(circle, rgba(219, 169, 96, 0.22) 0%, transparent 70%);
  --ch-ink: #1d2c40;
  --ch-kicker: #9b5b26;
  --ch-copy: rgba(35, 43, 52, 0.72);
  --ch-aside-border: rgba(120, 88, 45, 0.24);
  --ch-aside-border-top: rgba(120, 88, 45, 0.24);
  --ch-aside-text: rgba(35, 43, 52, 0.64);
  --ch-aside-strong: #1d2c40;
  --ch-aside-accent: #9b5b26;
  --ch-action-bg: #9b5b26;
  --ch-action-ink: #fff;
  --ch-action-border: rgba(155, 91, 38, 0.72);
  --ch-action-ghost-bg: rgba(255, 255, 255, 0.45);
  --ch-action-ghost-ink: #1d2c40;
  --ch-action-ghost-border: rgba(120, 88, 45, 0.3);
}
.cloud-hero__grid {
  position: absolute;
  inset: 0;
  background-image:
    repeating-linear-gradient(45deg, var(--ch-grid-a) 0 1px, transparent 1px 28px),
    repeating-linear-gradient(-45deg, var(--ch-grid-b) 0 1px, transparent 1px 28px);
}
.cloud-hero__ring {
  position: absolute;
  border-radius: 50%;
  border: 1px solid var(--ch-ring);
}
.ring-a {
  width: 380px;
  height: 380px;
  right: -120px;
  top: -190px;
}
.ring-b {
  width: 560px;
  height: 560px;
  right: -210px;
  top: -290px;
  border-color: var(--ch-ring-b);
}
.cloud-hero__glow {
  position: absolute;
  left: -110px;
  bottom: -180px;
  width: 380px;
  height: 380px;
  border-radius: 50%;
  background: var(--ch-glow);
}
.cloud-hero__in {
  position: relative;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 36px;
  padding-top: 42px;
  padding-bottom: 38px;
}
.cloud-hero .cloud-hero__in--split {
  display: block;
  min-height: 0;
  padding-top: 0;
  padding-bottom: 0;
}
@media (min-width: 761px) {
  /* 三个专区标题盒统一为东盟页高度 */
  .cloud-hero__in {
    min-height: 280px;
  }
}
.cloud-hero__copy {
  min-width: 0;
}
.cloud-hero__kicker {
  display: inline-block;
  color: var(--ch-kicker);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 3px;
  text-transform: uppercase;
}
.cloud-hero h1 {
  margin: 10px 0 0;
  color: var(--ch-ink);
  font-size: clamp(30px, 4vw, 42px);
  line-height: 1.16;
  letter-spacing: -0.8px;
}
.cloud-hero__copy p {
  max-width: 660px;
  margin: 10px 0 0;
  color: var(--ch-copy);
  font-size: 13.5px;
  line-height: 1.8;
  /* 预留两行，短文案也不会把按钮和整块文字往上/下带 */
  min-height: 3.6em;
}
.cloud-hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 20px;
}
:slotted(.cloud-hero__action) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  padding: 0 16px;
  border: 1px solid var(--ch-action-border);
  border-radius: 999px;
  background: var(--ch-action-bg);
  color: var(--ch-action-ink);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
  text-decoration: none;
  cursor: pointer;
}
:slotted(.cloud-hero__action.is-ghost) {
  border-color: var(--ch-action-ghost-border);
  background: var(--ch-action-ghost-bg);
  color: var(--ch-action-ghost-ink);
}
:slotted(.cloud-hero__action:hover) {
  filter: brightness(1.04);
}
:slotted(.cloud-hero__action:focus-visible) {
  outline: 2px solid var(--ch-kicker);
  outline-offset: 2px;
}
.cloud-hero__aside {
  flex-shrink: 0;
  align-self: flex-end;
  min-width: 190px;
  margin-right: 84px;
  padding-left: 28px;
  border-left: 1px dashed var(--ch-aside-border);
  text-align: right;
  font-size: 12px;
  line-height: 1.9;
  color: var(--ch-aside-text);
}
.cloud-hero__aside :deep(b) {
  display: block;
  color: var(--ch-aside-strong);
  font-size: 30px;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}
.cloud-hero__aside :deep(span),
.cloud-hero__aside :deep(em) {
  display: block;
}
.cloud-hero__aside :deep(em) {
  margin-top: 2px;
  font-style: normal;
  color: var(--ch-aside-accent);
}
@media (max-width: 760px) {
  .cloud-hero__in {
    display: block;
    padding-top: 30px;
    padding-bottom: 28px;
  }
  .cloud-hero__aside {
    margin-top: 22px;
    margin-right: 0;
    padding: 14px 0 0;
    border-left: 0;
    border-top: 1px dashed var(--ch-aside-border-top);
    text-align: left;
  }
}
@media (max-width: 395px) {
  .cloud-hero__copy p {
    /* 小屏按绿色页当前三行文案预留高度 */
    min-height: 5.4em;
  }
}

.cw-hero-split {
  --cw-slant: 36px;
  position: relative;
  min-height: 280px;
  isolation: isolate;
  overflow: hidden;
}
.cw-hero-fill {
  position: absolute;
  inset: 0;
  z-index: 0;
  opacity: 0;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.14),
    rgba(255, 255, 255, 0.02) 70%,
    rgba(255, 255, 255, 0)
  );
  clip-path: polygon(
    calc(10% + var(--cw-slant)) 0,
    calc(90% + var(--cw-slant)) 0,
    calc(90% - var(--cw-slant)) 100%,
    calc(10% - var(--cw-slant)) 100%
  );
  pointer-events: none;
  transition: opacity 0.35s ease;
}
.cw-hero-fill.is-on {
  opacity: 1;
}
.cw-hero-fill::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: calc(10% - var(--cw-slant));
  right: calc(10% + var(--cw-slant));
  height: 2px;
  background: var(--blue);
}
.cw-hero-split::before,
.cw-hero-split::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  width: calc(var(--cw-slant) * 2);
  background: linear-gradient(180deg, rgba(120, 88, 45, 0.34), rgba(120, 88, 45, 0.2));
  clip-path: polygon(calc(100% - 1px) 0, 100% 0, 1px 100%, 0 100%);
  pointer-events: none;
  z-index: 2;
}
.cw-hero-split::before {
  left: calc(10% - var(--cw-slant));
}
.cw-hero-split::after {
  left: calc(90% - var(--cw-slant));
}
.cw-hero-side {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  width: 10%;
  min-width: 0;
  min-height: 280px;
  box-sizing: border-box;
  padding: 34px 26px 32px;
  background: transparent;
  cursor: pointer;
  transition:
    left 1.1s cubic-bezier(0.4, 0, 0.2, 1),
    width 1.1s cubic-bezier(0.4, 0, 0.2, 1),
    opacity 0.6s ease,
    filter 0.6s ease,
    background 0.35s ease,
    box-shadow 0.35s ease;
  will-change: left, width;
}
.cw-hero-side.is-active {
  z-index: 3;
}
.cw-hero-side.cw-hero-slot-0 {
  left: 0;
  width: 10%;
}
.cw-hero-side.cw-hero-slot-1 {
  left: 10%;
  width: 80%;
}
.cw-hero-side.cw-hero-slot-2 {
  left: 90%;
  width: 10%;
}
.cw-hero-side.is-dim {
  opacity: 1;
  filter: none;
}
.cw-hero-side.is-dim:hover {
  opacity: 1;
  filter: none;
}
.cw-hero-side.is-wrapping > .cw-kicker,
.cw-hero-side.is-wrapping > h1,
.cw-hero-side.is-wrapping > p,
.cw-hero-side.is-wrapping > .cw-hero-meta,
.cw-hero-side.is-wrapping > .cw-hero-mini {
  transition: opacity 0.22s ease;
}
.cw-hero-side.is-wrapping.is-wrap-hidden > .cw-kicker,
.cw-hero-side.is-wrapping.is-wrap-hidden > h1,
.cw-hero-side.is-wrapping.is-wrap-hidden > p,
.cw-hero-side.is-wrapping.is-wrap-hidden > .cw-hero-meta,
.cw-hero-side.is-wrapping.is-wrap-hidden > .cw-hero-mini {
  opacity: 0;
}
@media (min-width: 761px) {
  .cw-hero-side {
    overflow: hidden;
  }
  .cw-hero-side.is-active {
    /* 与东盟页的标题盒统一顶对齐，别贴着底部 */
    justify-content: flex-start;
    padding-top: 47px;
    padding-left: 48px;
  }
  .cw-hero-side.is-active > .cw-kicker {
    width: max-content;
    white-space: nowrap;
  }
  .cw-hero-side.is-active > p {
    width: 460px;
    max-width: none;
  }
  .cw-hero-side.is-active > .cw-hero-meta {
    width: 460px;
    flex-wrap: nowrap;
  }
  .cw-hero-side.is-dim {
    align-items: center;
    justify-content: center;
    padding: 0 8px;
    text-align: center;
  }
  .cw-hero-side.is-dim .cw-kicker,
  .cw-hero-side.is-dim p,
  .cw-hero-side.is-dim .cw-hero-meta {
    display: none;
  }
  .cw-hero-side.is-dim h1 {
    margin: 0;
    font-size: 28px;
  }
  .cw-hero-side.is-dim .cw-hero-mini {
    display: block;
    margin-top: 8px;
  }
}
@media (min-width: 761px) and (max-width: 980px) {
  .cw-hero-side.is-dim h1 {
    font-size: 24px;
  }
}
.cw-hero-side:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: -4px;
}
.cw-kicker {
  display: inline-block;
  color: #9b5b26;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 3px;
  text-transform: uppercase;
}
.cw-hero-side h1 {
  margin: 10px 0 0;
  color: #152638;
  font-size: clamp(30px, 4vw, 42px);
  line-height: 1.16;
  letter-spacing: -0.8px;
  transition:
    color 0.35s ease,
    font-size 0.55s cubic-bezier(0.4, 0, 0.2, 1);
}
.cw-hero-side.is-active h1 {
  color: var(--blue);
}
.cw-hero-side p {
  max-width: 460px;
  min-height: 3.6em;
  margin: 10px 0 0;
  color: rgba(27, 37, 48, 0.92);
  font-size: 13.5px;
  line-height: 1.8;
}
@media (max-width: 1100px) {
  .cw-hero-side p {
    height: 5.4em;
  }
}
.cw-hero-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 6px;
  margin-top: 14px;
  color: #56442e;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.2px;
}
.cw-hero-meta > span {
  white-space: nowrap;
}
.cw-meta-dot {
  color: rgba(86, 68, 46, 0.58);
}
.cw-hero-mini {
  display: none;
  color: #56442e;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.2px;
  white-space: nowrap;
}
.cw-hero-side.is-dim .cw-hero-mini {
  color: #4a3925;
  font-weight: 700;
}
@media (max-width: 980px) {
  .cw-hero-split {
    --cw-slant: 30px;
  }
  .cw-hero-side {
    padding: 30px 20px 28px;
  }
  .cw-kicker {
    font-size: 9.5px;
    letter-spacing: 2px;
  }
  .cw-hero-side h1 {
    font-size: 36px;
  }
  .cw-hero-side p {
    font-size: 12.5px;
    line-height: 1.7;
  }
  .cw-hero-meta {
    gap: 0 4px;
    font-size: 11px;
  }
}
@media (max-width: 760px) {
  .cw-hero-split {
    --cw-slant: 22px;
    min-height: 172px;
  }
  .cw-hero-fill {
    clip-path: polygon(
      calc(33.3333% + var(--cw-slant)) 0,
      calc(66.6666% + var(--cw-slant)) 0,
      calc(66.6666% - var(--cw-slant)) 100%,
      calc(33.3333% - var(--cw-slant)) 100%
    );
  }
  .cw-hero-fill::after {
    left: calc(33.3333% - var(--cw-slant));
    right: calc(33.3333% + var(--cw-slant));
  }
  .cw-hero-split::before {
    left: calc(33.3333% - var(--cw-slant));
  }
  .cw-hero-split::after {
    left: calc(66.6666% - var(--cw-slant));
  }
  .cw-hero-side {
    min-height: 172px;
    padding: 18px 8px;
    align-items: center;
    justify-content: center;
    text-align: center;
  }
  .cw-hero-side.cw-hero-slot-0 {
    left: 0;
    width: 33.3333%;
  }
  .cw-hero-side.cw-hero-slot-1 {
    left: 33.3333%;
    width: 33.3333%;
  }
  .cw-hero-side.cw-hero-slot-2 {
    left: 66.6666%;
    width: 33.3333%;
  }
  .cw-kicker,
  .cw-hero-side p,
  .cw-hero-meta {
    display: none;
  }
  .cw-hero-side h1 {
    margin: 0;
    font-size: 26px;
    letter-spacing: -0.4px;
  }
  .cw-hero-mini {
    display: block;
    margin-top: 8px;
  }
}
</style>
