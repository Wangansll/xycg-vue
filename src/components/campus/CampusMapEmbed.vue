<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

type RouteMode = 'walk' | 'ebike' | 'car'

const MODE_LABEL: Record<RouteMode, string> = {
  walk: '步行',
  ebike: '共享电动车',
  car: '轿车',
}

const props = withDefaults(
  defineProps<{
    compact?: boolean
    title?: string
    from?: string
    to?: string
    stops?: string[]
    mode?: RouteMode
    /** 问句里提到的所有出行方式；给了就在地图上方渲染切换按钮 */
    modes?: RouteMode[]
  }>(),
  {
    compact: false,
    title: '校园 3D 鸟瞰图',
    from: '',
    to: '',
    stops: () => [],
    mode: 'walk',
    modes: () => [],
  },
)

// 地图是项目内独立静态页，不再从 doubao.link 挂 iframe。
const MAP_PATH = `${import.meta.env.BASE_URL}campus-map/index.html`
const MAP_VERSION = '20261208s'
/**
 * 嵌入模式下地图自带的模式条会整页重载 iframe，而宿主又会在每次 load 时把 mode 回写一遍，
 * 两边互相覆盖就表现为“点了没反应”。所以嵌入时隐藏地图里的模式条，改由宿主持有模式：
 * srcMode 决定 iframe 地址，切换后由 load 事件把路线重新下发，地图内部不会再触发重载。
 */
const srcMode = ref<RouteMode>(props.mode)
const mapSrc = computed(() => `${MAP_PATH}?embed=1&mode=${srcMode.value}&v=${MAP_VERSION}`)
const MAP_OPEN = computed(() => `${MAP_PATH}?mode=${srcMode.value}&v=${MAP_VERSION}`)
/**
 * 三种方式始终都给出切换按钮：问句只提了步行时，学生也经常想看看骑车或开车能走哪条路。
 * 问句里提到的模式决定默认选中哪一个（见 props.mode）。
 */
const MODE_ORDER: RouteMode[] = ['walk', 'ebike', 'car']
const modeOptions = MODE_ORDER
const frame = ref<HTMLIFrameElement | null>(null)

const emit = defineEmits<{ 'mode-change': [mode: RouteMode] }>()

function sendRoute(): void {
  const stops = props.stops.filter(Boolean)
  if (stops.length > 1) {
    frame.value?.contentWindow?.postMessage(
      { type: 'campus-route', stops, mode: srcMode.value },
      window.location.origin,
    )
    return
  }
  if (!props.from || !props.to) return
  frame.value?.contentWindow?.postMessage(
    { type: 'campus-route', from: props.from, to: props.to, mode: srcMode.value },
    window.location.origin,
  )
}

function pickMode(mode: RouteMode): void {
  if (mode === srcMode.value) return
  srcMode.value = mode
  emit('mode-change', mode)
}

function onFrameLoad(): void {
  sendRoute()
}

watch(
  () => props.mode,
  (mode) => {
    srcMode.value = mode
  },
)

watch(() => [props.from, props.to, ...props.stops], sendRoute, { flush: 'post' })

onMounted(() => {
  window.setTimeout(sendRoute, 0)
})

onBeforeUnmount(() => {
  frame.value = null
})
</script>

<template>
  <section class="campus-map" :class="{ 'is-compact': compact }">
    <div class="campus-map-head">
      <div class="campus-map-title">
        <span class="campus-map-kicker">3D CAMPUS MAP</span>
        <h3>{{ title }}</h3>
      </div>
      <a class="campus-map-open" :href="MAP_OPEN" target="_blank" rel="noopener noreferrer">
        打开完整地图<span aria-hidden="true">↗</span>
      </a>
    </div>

    <div class="campus-map-modes" role="group" aria-label="出行方式">
      <button
        v-for="item in modeOptions"
        :key="item"
        type="button"
        :class="{ on: item === srcMode }"
        :aria-pressed="item === srcMode"
        @click="pickMode(item)"
      >
        {{ MODE_LABEL[item] }}
      </button>
    </div>

    <div class="campus-map-frame">
      <iframe
        ref="frame"
        :src="mapSrc"
        :title="title"
        loading="lazy"
        referrerpolicy="no-referrer-when-downgrade"
        allowfullscreen
        @load="onFrameLoad"
      ></iframe>
    </div>

    <div class="campus-map-legend" aria-label="地图图例">
      <span><i class="plan"></i>规划路线</span>
      <span><i class="p"></i>电动车 P 区</span>
      <span><i class="no"></i>禁行区</span>
    </div>
    <p v-if="!compact" class="campus-map-note">
      点地图上的锚点看地点详情；路线按当前交通模式高亮最短路径，步行、共享电动车、轿车三张路网互不混用。
    </p>
  </section>
</template>

<style scoped>
.campus-map {
  margin: 0 0 18px;
  padding: 14px;
  border: 1px solid var(--line, #dfe8e4);
  border-radius: 16px;
  background: #f7fbf9;
  box-shadow: 0 8px 22px rgba(22, 59, 51, 0.06);
}

.campus-map-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.campus-map-title {
  min-width: 0;
}

.campus-map-kicker {
  display: block;
  color: #1f6f5c;
  font-size: 9.5px;
  font-weight: 800;
  letter-spacing: 2px;
  line-height: 1;
}

.campus-map-title h3 {
  margin: 5px 0 0;
  color: #17332c;
  font-size: 18px;
  line-height: 1.25;
}

.campus-map-open {
  flex: none;
  color: #1f6f5c;
  font-size: 12px;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}

.campus-map-open:hover {
  text-decoration: underline;
}

.campus-map-open span {
  margin-left: 3px;
  font-size: 13px;
}

.campus-map-frame {
  position: relative;
  height: 520px;
  overflow: hidden;
  border: 1px solid rgba(31, 111, 92, 0.16);
  border-radius: 12px;
  background: #e7efeb;
}

.campus-map-modes {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 9px;
}

.campus-map-modes button {
  padding: 6px 12px;
  border: 1px solid rgba(31, 111, 92, 0.22);
  border-radius: 9px;
  background: #fff;
  color: #17332c;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.campus-map-modes button.on {
  border-color: #143b52;
  background: #143b52;
  color: #fff;
}

.campus-map-modes button:focus-visible {
  outline: 2px solid #1f5fd0;
  outline-offset: 2px;
}

.campus-map-frame iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}

.campus-map-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-top: 9px;
  color: #5b7168;
  font-size: 11.5px;
  line-height: 1.4;
}

.campus-map-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.campus-map-legend i {
  display: block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.campus-map-legend i.route {
  width: 15px;
  height: 3px;
  border-radius: 2px;
  background: #ef7a45;
}

.campus-map-legend i.plan {
  width: 15px;
  height: 4px;
  border-radius: 2px;
  background: #1f5fd0;
}

.campus-map-legend i.p {
  background: #3c9dcc;
}

.campus-map-legend i.no {
  background: #d65b5b;
}

.campus-map-note {
  margin: 7px 0 0;
  color: #6e8079;
  font-size: 11.5px;
  line-height: 1.6;
}

.campus-map.is-compact {
  margin: 10px 0 4px;
  padding: 10px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.36);
  border-color: rgba(31, 111, 92, 0.14);
  box-shadow: none;
}

.campus-map.is-compact .campus-map-kicker {
  color: #1f6f5c;
  font-size: 8.5px;
}

.campus-map.is-compact .campus-map-title h3 {
  color: #17332c;
  font-size: 14px;
}

.campus-map.is-compact .campus-map-open {
  color: #1f6f5c;
  font-size: 11px;
}

.campus-map.is-compact .campus-map-frame {
  height: 300px;
  border-color: rgba(31, 111, 92, 0.16);
  background: #e7efeb;
}

.campus-map.is-compact .campus-map-legend {
  color: #6e8079;
  font-size: 10.5px;
  margin-top: 7px;
}

@media (max-width: 760px) {
  .campus-map {
    padding: 10px;
    border-radius: 12px;
  }

  .campus-map-frame {
    height: 300px;
  }

  .campus-map.is-compact .campus-map-frame {
    height: 230px;
  }

  .campus-map-title h3 {
    font-size: 16px;
  }

  .campus-map.is-compact .campus-map-title h3 {
    font-size: 13px;
  }
}
</style>
