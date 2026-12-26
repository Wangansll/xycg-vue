<script setup lang="ts">
import { computed } from 'vue'
import { BUSINESS_LABELS, displayText } from '../../lib/guideFlow'
import type { GuideFlow } from '../../lib/guideFlow'
import { useGuideProgressStore } from '../../stores/guideProgress'

const props = defineProps<{ flow: GuideFlow }>()
const emit = defineEmits<{ open: [flow: GuideFlow] }>()

const guideProgress = useGuideProgressStore()
const favorite = computed(() => guideProgress.isFavorite(props.flow.id))
const materialProgress = computed(() => guideProgress.progressFor(props.flow.id, props.flow.materials.length))

const conditionSnippet = computed(() => {
  const text = props.flow.condition
  if (!text) return displayText('')
  return text.length > 72 ? `${text.slice(0, 72)}…` : text
})

function toggleFavorite(): void {
  guideProgress.toggleFavorite(props.flow.id)
}
</script>

<template>
  <div class="kb-c guide-flow-card" @click.stop="emit('open', flow)">
    <div class="guide-flow-card__head">
      <span class="tag blue">{{ BUSINESS_LABELS[flow.business] }}</span>
      <span class="guide-flow-card__identities">
        <span v-for="identity in flow.identities" :key="identity" class="chip sm-chip">{{ identity }}</span>
      </span>
    </div>
    <h4>{{ flow.title }}</h4>
    <p>{{ conditionSnippet }}</p>
    <div class="guide-flow-card__meta">
      <span class="tiny">时限：{{ flow.duration || '原文未写，需向辅导员确认' }}</span>
      <span
        v-if="flow.materials.length"
        class="tiny guide-flow-card__progress"
        :class="{ 'is-complete': materialProgress.complete }"
      >
        已备 {{ materialProgress.done }}/{{ materialProgress.total }} 项
      </span>
      <span v-else class="tiny">无需材料</span>
      <button
        type="button"
        class="guide-fav"
        :class="{ on: favorite }"
        :aria-pressed="favorite"
        @click.stop="toggleFavorite"
      >
        {{ favorite ? '★ 已收藏' : '☆ 收藏' }}
      </button>
    </div>
    <div class="src">
      出处：{{ flow.source.title || '校内公开资料整理' }}
      <a
        v-if="flow.source.url"
        class="src-link"
        :href="flow.source.url"
        target="_blank"
        rel="noopener"
        @click.stop
        >原文 ↗</a
      >
    </div>
  </div>
</template>

<style scoped>
.guide-flow-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.guide-flow-card__identities {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sm-chip {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
  border-radius: 6px;
  background: #edf1f7;
  color: var(--sub);
}

.guide-flow-card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin: 6px 0 8px;
}

.guide-flow-card__progress.is-complete {
  color: var(--blue, #2f6bff);
  font-weight: 600;
}

.guide-fav {
  margin-left: auto;
  padding: 2px 8px;
  border: 1px solid var(--line, #e4ddcf);
  border-radius: 999px;
  background: #fff;
  color: var(--mute, #8a8379);
  font: inherit;
  font-size: 11px;
  line-height: 1.5;
  cursor: pointer;
}

.guide-fav:hover {
  border-color: var(--orange, #e86a33);
  color: var(--orange, #e86a33);
}

.guide-fav.on {
  border-color: #f2c49b;
  background: var(--orange-soft, #fbefe2);
  color: var(--orange, #e86a33);
  font-weight: 600;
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
</style>
