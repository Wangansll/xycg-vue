<script setup lang="ts">
import { computed } from 'vue'
import { GROUP_LABELS, highlightSegments, type SearchHit } from '../../lib/globalSearch'

const props = defineProps<{ hit: SearchHit; terms: string[]; active: boolean }>()
defineEmits<{ open: [] }>()

const SUBTYPE_LABELS: Record<string, string> = {
  kb: '资料',
  opp: '岗位',
  shop: '店铺',
  dish: '菜品',
  zone: '地点',
  canteen: '食堂',
  building: '楼宇',
}

const groupLabel = computed(() => GROUP_LABELS[props.hit.group])
const subLabel = computed(() => SUBTYPE_LABELS[props.hit.subType] ?? '资料')

const titleSegs = computed(() => highlightSegments(props.hit.title, props.terms))
const summarySegs = computed(() => highlightSegments(props.hit.summary, props.terms))

const metaText = computed(() => {
  const meta = props.hit.meta
  if (!meta) return ''
  const parts: string[] = []
  if (meta.source) parts.push(meta.source)
  if (meta.updatedAt) parts.push(meta.updatedAt)
  return parts.join(' · ')
})
</script>

<template>
  <div class="sr-row" :class="{ active }" @click="$emit('open')">
    <div class="sr-head">
      <span class="tag blue">{{ groupLabel }}</span>
      <span class="tag">{{ subLabel }}</span>
    </div>
    <h4>
      <template v-for="(seg, i) in titleSegs" :key="i"
        ><mark v-if="seg.hit">{{ seg.text }}</mark
        ><template v-else>{{ seg.text }}</template></template
      >
    </h4>
    <p v-if="hit.summary">
      <template v-for="(seg, i) in summarySegs" :key="i"
        ><mark v-if="seg.hit">{{ seg.text }}</mark
        ><template v-else>{{ seg.text }}</template></template
      >
    </p>
    <div v-if="metaText" class="sr-meta tiny">{{ metaText }}</div>
  </div>
</template>

<style scoped>
.sr-row {
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 16px 18px;
  box-shadow: var(--sh);
  cursor: pointer;
  transition: 0.15s;
}

.sr-row:hover {
  border-color: #c9d8f3;
}

.sr-row.active {
  border-color: var(--blue);
  box-shadow: 0 0 0 2px var(--blue-soft);
}

.sr-head {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}

.sr-row h4 {
  margin: 0 0 6px;
  font-size: 15px;
  line-height: 1.45;
}

.sr-row p {
  margin: 0;
  font-size: 13px;
  color: var(--sub);
  line-height: 1.6;
}

.sr-meta {
  margin-top: 8px;
}

mark {
  background: var(--orange-soft);
  color: inherit;
  text-decoration: none;
  padding: 0 1px;
  border-radius: 3px;
}
</style>
