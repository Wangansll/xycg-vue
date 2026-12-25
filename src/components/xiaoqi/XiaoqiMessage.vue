<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { parseMarkdown } from '../../lib/markdown'
import { lineName } from '../../lib/presentation'
import { routeStopsFromText } from '../../lib/campusRoute'
import type { RouteMode } from '../../lib/campusRoute'
import { sourceLabel, type RagSource } from '../../lib/xqRag'
import { useDetailStore } from '../../stores/detail'
import type { ChatMessage } from '../../types/xiaoqi'
import { followUpFor, type FollowUp } from '../../types/xiaoqi'
import MarkdownView from './MarkdownView.vue'
import CampusMapEmbed from '../campus/CampusMapEmbed.vue'

const props = defineProps<{
  message: ChatMessage
  index: number
}>()

const emit = defineEmits<{
  'open-kb': [id: string]
  copy: [message: ChatMessage]
  regenerate: [index: number]
  ask: [text: string]
}>()

const router = useRouter()
const detail = useDetailStore()

const blocks = computed(() => parseMarkdown(props.message.text || ''))
const label = computed(() => props.message.modelName || props.message.model || '模型')
const webRefs = computed(() =>
  (props.message.refs || []).filter((ref) => ref.u && /^https?:\/\//.test(ref.u)),
)
const ragSources = computed<RagSource[]>(() => (props.message.sources as RagSource[]) || [])
const mapSources = computed(() => ragSources.value.filter((source) => source.type === 'place'))
const routeStops = computed(() => {
  const stored = props.message.mapStops || []
  if (stored.length > 1) return stored
  return routeStopsFromText(props.message.text || '')
})
const routeMode = computed<RouteMode>(() => props.message.mapMode || 'walk')
const routeModes = computed<RouteMode[]>(() => {
  const stored = props.message.mapModes || []
  return stored.length ? stored : [routeMode.value]
})
/** 用户在地图上切过模式后，标题跟着当前模式走。 */
const pickedMode = ref<RouteMode | null>(null)
watch(
  () => props.message.id,
  () => {
    pickedMode.value = null
  },
)
const activeMode = computed<RouteMode>(() => pickedMode.value || routeMode.value)
const routeTitle = computed(() => {
  const label = activeMode.value === 'ebike' ? '电动车' : activeMode.value === 'car' ? '轿车' : '步行'
  return routeStops.value.length > 1 ? `校园 3D 导航 · ${label}` : '校园 3D 地图'
})
const showMap = computed(
  () =>
    props.message.role === 'assistant' &&
    !props.message.pending &&
    !props.message.error &&
    !props.message.stopped &&
    Boolean(props.message.text) &&
    (mapSources.value.length > 0 || routeStops.value.length > 1),
)
const hasActions = computed(
  () =>
    !props.message.pending &&
    !props.message.error &&
    Boolean(props.message.text) &&
    Boolean(props.message.acts?.length),
)
const followUps = computed<FollowUp[]>(() => {
  const message = props.message
  if (message.role !== 'assistant' || message.pending || message.error || !message.text) return []
  return followUpFor(message.text)
})

// 检索无命中：前台给兜底提示，不替模型编出处。
const showFallback = computed(() => {
  const message = props.message as ChatMessage & { ragEmpty?: boolean }
  return (
    message.role === 'assistant' &&
    !message.pending &&
    !message.error &&
    Boolean(message.ragEmpty) &&
    !message.sources?.length &&
    !message.refs?.length
  )
})

function sourceSub(source: RagSource): string {
  if (source.sourceTitle) return source.sourceTitle
  if (source.type === 'kb') return lineName(source.line || '')
  return ''
}

function openSource(source: RagSource): void {
  if (source.type === 'kb') {
    emit('open-kb', String(source.id))
    return
  }
  if (source.type === 'opportunity') {
    detail.openOpportunity(source.id)
    return
  }
  if (source.type === 'dish') {
    detail.openDish(Number(source.id))
    return
  }
  // 店铺与地点没有独立详情层，跳对应列表页。
  void router.push(source.route || (source.type === 'place' ? '/campus' : '/food'))
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function timeOf(ts: number | undefined): string {
  if (!ts) return ''
  const date = new Date(ts)
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}
</script>

<template>
  <div v-if="message.role === 'user'" class="xq-user" :class="{ 'xq-user-img': message.img }">
    <img v-if="message.img" class="xq-uimg" :src="message.img" alt="上传的图片" />
    <span v-if="message.hasImage && !message.img" class="xq-img-lost">图片未随记录保存</span>
    <div class="xq-utext">{{ message.text }}</div>
  </div>

  <div v-else class="xq-answer">
    <div class="xq-av"><img src="/img/brand/xiaoqi-head.png?v=4" alt="小栖" /></div>
    <div class="xq-msg">
      <div class="xq-ai-head">
        <span class="xq-ai-tag">AI 生成</span>
        <span class="xq-ai-note">{{ message.error ? '请求失败' : label + ' · 校园事实以出处为准' }}</span>
        <span v-if="message.ts" class="xq-ai-time">{{ timeOf(message.ts) }}</span>
      </div>

      <div v-if="message.status" class="xq-status">{{ message.status }}</div>

      <div v-if="message.pending && !message.text" class="xq-dots"><i></i><i></i><i></i></div>
      <div v-else-if="message.error" class="xq-err"><MarkdownView :blocks="blocks" /></div>
      <div v-else class="xq-ai-text"><MarkdownView :blocks="blocks" /></div>
      <span v-if="message.pending" class="xq-cursor"></span>
      <div v-if="message.stopped" class="xq-stopped">已停止生成</div>

      <CampusMapEmbed
        v-if="showMap"
        compact
        :title="routeTitle"
        :stops="routeStops"
        :mode="routeMode"
        :modes="routeModes"
        class="xq-map"
        @mode-change="pickedMode = $event"
      />

      <div v-if="followUps.length" class="xq-follow">
        <button
          v-for="up in followUps"
          :key="up.n"
          type="button"
          class="xq-follow-chip"
          @click="emit('ask', up.n)"
        >
          {{ up.n }}
        </button>
      </div>

      <div v-if="ragSources.length" class="xq-src">
        <div class="xq-src-h">校内出处 · 点开看原文</div>
        <button
          v-for="source in ragSources"
          :key="`${source.type}-${source.id}`"
          type="button"
          class="xq-src-item"
          @click="openSource(source)"
        >
          <em class="xq-src-tag">{{ sourceLabel(source) }}</em>
          <b>{{ source.t }}</b>
          <span>
            {{ sourceSub(source) }}<template v-if="source.updatedAt"> · {{ source.updatedAt }}</template>
          </span>
        </button>
      </div>

      <div v-if="showFallback" class="xq-empty-hint">没查到收录资料，可换个说法，或去办事指南看看</div>

      <div v-if="webRefs.length" class="xq-src xq-web-src">
        <div class="xq-src-h">联网来源 · 点开原网页</div>
        <a
          v-for="ref in webRefs"
          :key="ref.u"
          class="xq-web-item"
          :href="ref.u"
          target="_blank"
          rel="noopener noreferrer"
        >
          <b>{{ ref.t || ref.src || '网页' }}</b>
          <span>{{ ref.src || '' }}</span>
        </a>
      </div>

      <div v-if="hasActions" class="xq-next">
        <RouterLink v-for="action in message.acts || []" :key="action.u" :to="action.u">
          {{ action.n }}<span>→</span>
        </RouterLink>
      </div>

      <div v-if="!message.pending && message.text" class="xq-acts">
        <button type="button" @click="emit('copy', message)">复制</button>
        <button type="button" @click="emit('regenerate', index)">
          {{ message.error ? '重试' : '重答' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.xq-ai-time {
  color: rgba(255, 255, 255, 0.38);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.xq-follow {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.xq-follow-chip {
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.05);
  color: rgba(244, 237, 224, 0.72);
  font-size: 12px;
  line-height: 1;
  padding: 5px 10px;
  border-radius: 999px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease,
    background 0.15s ease;
}

.xq-follow-chip:hover,
.xq-follow-chip:focus-visible {
  border-color: rgba(231, 178, 123, 0.55);
  color: #f2c49b;
  background: rgba(196, 104, 28, 0.14);
}

.xq-src-tag {
  display: inline-block;
  font-style: normal;
  font-size: 10px;
  line-height: 1;
  padding: 2px 6px;
  border-radius: 999px;
  margin-bottom: 4px;
  color: var(--mute);
  border: 1px solid var(--line);
}

.xq-empty-hint {
  margin-top: 8px;
  font-size: 11.5px;
  color: var(--mute);
}
</style>
