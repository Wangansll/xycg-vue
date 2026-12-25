<script setup lang="ts">
import type { CareerFilters, CareerSortMode, DeadlineStatus } from '../../lib/career'

const props = defineProps<{
  filters: CareerFilters
  sort: CareerSortMode
  total: number
  matched: number
  kindList: { name: string; count: number }[]
  dirList: string[]
  targetList: string[]
}>()

const emit = defineEmits<{
  'update:filters': [next: CareerFilters]
  'update:sort': [mode: CareerSortMode]
  reset: []
}>()

const DEADLINE_OPTIONS: { value: CareerFilters['deadline']; label: string }[] = [
  { value: '', label: '全部时效' },
  { value: 'open', label: '未截止' },
  { value: 'soon', label: '7 天内截止' },
  { value: 'closed', label: '已截止' },
  { value: 'unknown', label: '未标注' },
]

function patch(part: Partial<CareerFilters>): void {
  emit('update:filters', { ...props.filters, ...part })
}

function toggleKind(name: string): void {
  patch({ kind: props.filters.kind === name ? '' : name })
}

function toggleDir(name: string): void {
  patch({ dir: props.filters.dir === name ? '' : name })
}

function toggleTarget(name: string): void {
  patch({ target: props.filters.target === name ? '' : name })
}

function setDeadline(value: CareerFilters['deadline']): void {
  patch({ deadline: value })
}

function onKeyword(event: Event): void {
  patch({ keyword: (event.target as HTMLInputElement).value })
}

function setSort(mode: CareerSortMode): void {
  emit('update:sort', mode)
}

const deadlineValue = props.filters.deadline as DeadlineStatus | ''
</script>

<template>
  <div class="filter-bar">
    <div class="filter-toolbar">
      <label class="tool-search">
        <input
          type="search"
          placeholder="搜索标题 / 企业 / 摘要"
          :value="filters.keyword"
          @input="onKeyword"
        />
      </label>
      <div class="seg" role="group" aria-label="排序方式">
        <button type="button" :class="{ on: sort === 'deadline' }" @click="setSort('deadline')">
          时效优先
        </button>
        <button type="button" :class="{ on: sort === 'kind' }" @click="setSort('kind')">按类型</button>
      </div>
      <span class="filter-count tiny">共 {{ total }} 个 / 已筛选 {{ matched }} 个</span>
      <button type="button" class="chip reset" @click="emit('reset')">一键重置</button>
    </div>

    <div v-if="kindList.length" class="filter-group">
      <span class="filter-label">类型</span>
      <div class="chips">
        <button type="button" class="chip" :class="{ on: filters.kind === '' }" @click="toggleKind('')">
          全部
        </button>
        <button
          v-for="item in kindList"
          :key="item.name"
          type="button"
          class="chip"
          :class="{ on: filters.kind === item.name }"
          @click="toggleKind(item.name)"
        >
          {{ item.name }} <b>{{ item.count }}</b>
        </button>
      </div>
    </div>

    <div v-if="dirList.length" class="filter-group">
      <span class="filter-label">方向 / 地区</span>
      <div class="chips">
        <button
          v-for="dir in dirList"
          :key="dir"
          type="button"
          class="chip"
          :class="{ on: filters.dir === dir }"
          @click="toggleDir(dir)"
        >
          {{ dir }}
        </button>
      </div>
    </div>

    <div v-if="targetList.length" class="filter-group">
      <span class="filter-label">面向对象</span>
      <div class="chips">
        <button
          v-for="target in targetList"
          :key="target"
          type="button"
          class="chip"
          :class="{ on: filters.target === target }"
          @click="toggleTarget(target)"
        >
          {{ target }}
        </button>
      </div>
    </div>

    <div class="filter-group">
      <span class="filter-label">截止时间</span>
      <div class="chips">
        <button
          v-for="option in DEADLINE_OPTIONS"
          :key="option.label"
          type="button"
          class="chip"
          :class="{ on: deadlineValue === option.value }"
          @click="setDeadline(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.filter-bar {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-bottom: 22px;
}
.filter-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.filter-toolbar .tool-search {
  min-width: 220px;
  flex: 1 1 220px;
}
.filter-count {
  color: var(--sub);
}
.reset {
  margin-left: auto;
}
.filter-group {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
}
.filter-label {
  flex: none;
  width: 76px;
  font-size: 12px;
  color: var(--mute);
  line-height: 30px;
}
.filter-group .chips {
  flex: 1;
}
</style>
