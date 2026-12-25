<script setup lang="ts">
import { computed, ref } from 'vue'
import { evaluateFreshness, materialsToText, displayText } from '../../lib/guideFlow'
import type { GuideFlow } from '../../lib/guideFlow'
import { useGuideProgressStore } from '../../stores/guideProgress'

const props = defineProps<{ flow: GuideFlow }>()
const emit = defineEmits<{ close: []; openKb: [kbId: string] }>()

const guideProgress = useGuideProgressStore()
const copied = ref(false)
let copyTimer = 0

const materialProgress = computed(() => guideProgress.progressFor(props.flow.id, props.flow.materials.length))

function toggleMaterial(index: number): void {
  guideProgress.toggleMaterial(props.flow.id, index, props.flow.materials.length)
}

async function copyMaterials(): Promise<void> {
  const text = materialsToText(props.flow.materials)
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  copied.value = true
  window.clearTimeout(copyTimer)
  copyTimer = window.setTimeout(() => {
    copied.value = false
  }, 1900)
}

const freshness = computed(() => evaluateFreshness(props.flow))

const metaRows = computed(() => [
  { label: '办理地点', value: props.flow.location },
  { label: '负责部门', value: props.flow.department },
  { label: '办理时限', value: props.flow.duration },
  { label: '适用范围', value: props.flow.scope },
])
</script>

<template>
  <div class="guide-detail">
    <section class="guide-detail__block">
      <h5>办理条件</h5>
      <p class="guide-detail__text">{{ displayText(flow.condition) }}</p>
    </section>

    <section class="guide-detail__block">
      <div class="guide-detail__block-hd">
        <h5>
          所需材料
          <span
            v-if="flow.materials.length"
            class="guide-detail__progress"
            :class="{ 'is-complete': materialProgress.complete }"
          >
            已备 {{ materialProgress.done }}/{{ materialProgress.total }} 项
          </span>
        </h5>
        <button v-if="flow.materials.length" type="button" class="btn ghost sm" @click="copyMaterials">
          {{ copied ? '已复制' : '复制清单' }}
        </button>
      </div>
      <ul v-if="flow.materials.length" class="guide-detail__materials">
        <li v-for="(material, index) in flow.materials" :key="index">
          <label class="guide-detail__material">
            <input
              type="checkbox"
              :checked="guideProgress.isMaterialDone(flow.id, index, flow.materials.length)"
              @change="toggleMaterial(index)"
            />
            <span>{{ material }}</span>
          </label>
        </li>
      </ul>
      <p v-else class="guide-detail__text">{{ displayText('') }}</p>
    </section>

    <section class="guide-detail__block">
      <h5>办理步骤</h5>
      <ol class="guide-detail__steps">
        <li v-for="(step, index) in flow.steps" :key="index">
          <div class="guide-detail__step-action">{{ step.action }}</div>
          <div v-if="step.owner" class="tiny">负责方：{{ step.owner }}</div>
        </li>
      </ol>
    </section>

    <section class="guide-detail__block">
      <h5>办理信息</h5>
      <dl class="guide-detail__meta">
        <div v-for="row in metaRows" :key="row.label" class="guide-detail__meta-row">
          <dt>{{ row.label }}</dt>
          <dd>{{ displayText(row.value) }}</dd>
        </div>
      </dl>
    </section>

    <section v-if="flow.faq.length" class="guide-detail__block">
      <h5>常见问题</h5>
      <div v-for="item in flow.faq" :key="item.q" class="guide-detail__faq">
        <div class="guide-detail__faq-q">问：{{ item.q }}</div>
        <div class="guide-detail__faq-a">答：{{ item.a }}</div>
      </div>
    </section>

    <section class="guide-detail__block guide-detail__source">
      <h5>出处与时效</h5>
      <div class="tiny">出处：{{ flow.source.ch ? `${flow.source.ch} · ` : '' }}{{ flow.source.title }}</div>
      <div class="tiny">更新时间：{{ flow.updatedAt || displayText('') }}</div>
      <div class="guide-detail__freshness" :class="`is-${freshness.kind}`">
        {{ freshness.note }}
      </div>
      <button type="button" class="btn sm" @click="emit('openKb', flow.kbId)">查看原文条目</button>
    </section>
  </div>
</template>

<style scoped>
.guide-detail__block + .guide-detail__block {
  margin-top: 20px;
}

.guide-detail__block-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

h5 {
  margin: 0 0 8px;
  font-size: 14px;
  color: var(--ink);
}

.guide-detail__progress {
  margin-left: 6px;
  color: var(--mute);
  font-size: 11.5px;
  font-weight: 400;
}

.guide-detail__progress.is-complete {
  color: var(--blue, #2f6bff);
  font-weight: 600;
}

.guide-detail__text {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--sub);
}

.guide-detail__materials {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}

.guide-detail__material {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--sub);
  cursor: pointer;
}

.guide-detail__material input {
  margin-top: 4px;
  accent-color: var(--blue, #2f6bff);
}

.guide-detail__steps {
  margin: 0;
  padding-left: 20px;
  display: grid;
  gap: 12px;
}

.guide-detail__step-action {
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink);
}

.guide-detail__meta {
  display: grid;
  gap: 10px;
  margin: 0;
}

.guide-detail__meta-row {
  display: grid;
  grid-template-columns: 72px 1fr;
  gap: 10px;
}

.guide-detail__meta-row dt {
  font-size: 12.5px;
  color: var(--mute);
}

.guide-detail__meta-row dd {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--sub);
}

.guide-detail__faq + .guide-detail__faq {
  margin-top: 12px;
}

.guide-detail__faq-q {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  margin-bottom: 4px;
}

.guide-detail__faq-a {
  font-size: 13px;
  line-height: 1.7;
  color: var(--sub);
}

.guide-detail__source {
  display: grid;
  gap: 6px;
}

.guide-detail__freshness {
  font-size: 12.5px;
  line-height: 1.6;
  padding: 8px 10px;
  border-radius: 8px;
  margin: 4px 0 6px;
}

.guide-detail__freshness.is-fresh {
  background: var(--blue-soft, #eef3ff);
  color: var(--blue, #2f6bff);
}

.guide-detail__freshness.is-stale,
.guide-detail__freshness.is-unknown {
  background: var(--orange-soft, #fbefe2);
  color: #b45a00;
}

.guide-detail__source .btn {
  justify-self: start;
  margin-top: 6px;
}
</style>
