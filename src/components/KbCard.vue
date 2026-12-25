<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { lineName } from '../lib/presentation'
import { formatDateLabel, resolveMeta, statusChip } from '../lib/kbMeta'
import type { KbItem } from '../types/site'

interface Seg {
  text: string
  hit: boolean
}

const props = defineProps<{ item: KbItem; query?: string }>()
defineEmits<{ open: [id: string] }>()

const meta = computed(() => resolveMeta(props.item))
const updatedLabel = computed(() => formatDateLabel(meta.value.updatedAt))
const showWarn = computed(() => meta.value.status === 'stale' || meta.value.status === 'unknown')

function segment(text: string, keyword: string): Seg[] {
  const value = keyword.trim()
  if (!value) return [{ text, hit: false }]
  const lower = text.toLowerCase()
  const target = value.toLowerCase()
  const segs: Seg[] = []
  let index = 0
  while (index < text.length) {
    const found = lower.indexOf(target, index)
    if (found === -1) {
      segs.push({ text: text.slice(index), hit: false })
      return segs
    }
    if (found > index) segs.push({ text: text.slice(index, found), hit: false })
    segs.push({ text: text.slice(found, found + target.length), hit: true })
    index = found + target.length
  }
  return segs
}

const titleSegs = computed(() => segment(props.item.t, props.query || ''))
const contentSegs = computed(() => segment(props.item.c, props.query || ''))

/** 无外链时的站内跳转兜底：办事条目去指南，东盟去专区，其余去百科。 */
const fallbackJump = computed(() => {
  if (props.item.line === 'docs') return { to: '/campus?tab=guide', label: '去办事指南' }
  if (props.item.line === 'asean') return { to: '/asean', label: '东盟专区' }
  return { to: '/campus?tab=wiki', label: '去校园百科' }
})
</script>

<template>
  <div class="kb-c" @click="$emit('open', item.id)">
    <span class="tag blue">{{ lineName(item.line) }}</span>
    <h4>
      <template v-for="(seg, i) in titleSegs" :key="i"
        ><mark v-if="seg.hit">{{ seg.text }}</mark
        ><template v-else>{{ seg.text }}</template></template
      >
    </h4>
    <p>
      <template v-for="(seg, i) in contentSegs" :key="i"
        ><mark v-if="seg.hit">{{ seg.text }}</mark
        ><template v-else>{{ seg.text }}</template></template
      >
    </p>
    <div class="src">
      出处：{{ item.s?.title || '校内公开资料整理' }}
      <a v-if="item.s?.url" class="src-link" :href="item.s.url" target="_blank" rel="noopener" @click.stop
        >原文 ↗</a
      >
      <RouterLink v-else class="src-link" :to="fallbackJump.to" @click.stop>
        {{ fallbackJump.label }}
      </RouterLink>
      <span class="src-meta">
        {{ meta.source }}<template v-if="updatedLabel"> · 更新于 {{ updatedLabel }}</template>
      </span>
      <span v-if="showWarn" class="src-warn">{{ statusChip(meta.status) }}</span>
    </div>
  </div>
</template>

<style scoped>
mark {
  background: var(--orange-soft);
  color: inherit;
  text-decoration: none;
  padding: 0 1px;
  border-radius: 3px;
}
.src-link {
  margin-left: 4px;
  color: var(--blue, #2f6bff);
  font-size: 11px;
  text-decoration: none;
  white-space: nowrap;
}
.src-link:hover {
  text-decoration: underline;
}
.src-meta {
  margin-left: 6px;
  color: var(--mute, #969184);
}
.src-warn {
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 999px;
  background: #f4e3c9;
  color: #9a5618;
  font-size: 10px;
  font-weight: 600;
}
</style>
