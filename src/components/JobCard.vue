<script setup lang="ts">
import { computed } from 'vue'
import { useUserStore } from '../stores/user'
import { useUiStore } from '../stores/ui'
import { deadlineInfo } from '../lib/career'
import type { KbItem, Opportunity } from '../types/site'

type JobItem = KbItem | Opportunity

const props = defineProps<{ item: JobItem; mode?: 'guide' | 'career' }>()
defineEmits<{ open: [] }>()

const user = useUserStore()
const ui = useUiStore()

const isOpportunity = (item: JobItem): item is Opportunity => 'title' in item

const opp = computed(() => (isOpportunity(props.item) ? props.item : null))
const title = computed(() => (isOpportunity(props.item) ? props.item.title : props.item.t))
const org = computed(() => {
  if (isOpportunity(props.item)) {
    return [props.item.org, props.item.scale].filter(Boolean).join(' · ')
  }
  return (props.item.c || '').slice(0, 70) + '…'
})
const dirs = computed(() => (isOpportunity(props.item) ? (props.item.dirs || []).slice(0, 3) : []))
const tags = computed(() => (!isOpportunity(props.item) ? (props.item.tags || []).slice(0, 3) : []))
const tail = computed(() =>
  props.mode === 'career' && isOpportunity(props.item) ? props.item.kindName || '校招' : '按文件整理',
)

const info = computed(() => (opp.value ? deadlineInfo(opp.value) : null))
const target = computed(() => (opp.value ? String(opp.value.target || '').trim() : ''))
const favorite = computed(() => (opp.value ? user.isFavorite('opp', opp.value.id) : false))

function toggleFavorite(event: MouseEvent): void {
  if (!opp.value) return
  event.stopPropagation()
  const on = user.toggleFavorite('opp', opp.value.id, opp.value.title)
  ui.showToast(on ? '已收藏，可在「我的」查看' : '已取消收藏')
}
</script>

<template>
  <div class="job" :class="{ closed: info?.status === 'closed' }" @click="$emit('open')">
    <div class="job-head">
      <h4>{{ title }}</h4>
      <button
        v-if="opp"
        type="button"
        class="job-fav"
        :class="{ on: favorite }"
        :aria-label="favorite ? '取消收藏' : '收藏'"
        @click="toggleFavorite"
      >
        {{ favorite ? '已收藏' : '收藏' }}
      </button>
    </div>
    <div class="org">{{ org || '机构未标注' }}</div>
    <div v-if="target" class="target tiny">面向对象：{{ target }}</div>
    <div class="tags">
      <span v-for="tag in mode === 'career' ? dirs : tags" :key="tag" class="tag">{{ tag }}</span>
      <span
        v-if="info"
        class="tag"
        :class="{ orange: info.status === 'soon', muted: info.status === 'closed' }"
        >{{ info.label }}</span
      >
      <span class="tag orange">{{ tail }}</span>
    </div>
  </div>
</template>

<style scoped>
.job-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.job-head h4 {
  flex: 1;
}
.job-fav {
  flex: none;
  border: 1px solid var(--line);
  background: #fff;
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 11px;
  color: var(--mute);
  cursor: pointer;
  transition:
    border-color 0.15s,
    background 0.15s,
    color 0.15s;
}
.job-fav:hover {
  border-color: var(--blue);
  color: var(--blue);
}
.job-fav.on {
  background: var(--orange-soft);
  border-color: transparent;
  color: #b45a00;
}
.target {
  margin-top: 4px;
}
.job.closed {
  opacity: 0.62;
}
.tag.muted {
  background: #f1f4f9;
  color: var(--mute);
}
</style>
