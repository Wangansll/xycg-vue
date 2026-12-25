<script setup lang="ts">
import type { OrgAggregate } from '../../lib/career'

defineProps<{
  groups: OrgAggregate[]
  activeOrg: string
}>()

const emit = defineEmits<{
  select: [org: string]
}>()

function pick(org: string): void {
  emit('select', org)
}
</script>

<template>
  <section class="org-panel">
    <div class="org-panel-head">
      <h3>吉利系招聘专题</h3>
      <span class="tiny">按企业聚合在招岗位，点击即可筛出该企业岗位</span>
    </div>
    <div v-if="groups.length" class="org-list">
      <button
        v-for="group in groups"
        :key="group.org"
        type="button"
        class="org-chip"
        :class="{ on: activeOrg === group.org }"
        @click="pick(group.org)"
      >
        <span class="org-name">{{ group.org }}</span>
        <span class="org-meta">{{ group.count }} 个岗位 · {{ group.nearestLabel }}</span>
      </button>
    </div>
    <p v-else class="tiny">暂无可聚合的企业信息。</p>
  </section>
</template>

<style scoped>
.org-panel {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r);
  padding: 18px 20px;
  margin-bottom: 22px;
}
.org-panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 14px;
}
.org-panel-head h3 {
  margin: 0;
  font-size: 15px;
}
.org-panel-head .tiny {
  color: var(--mute);
}
.org-list {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.org-chip {
  display: flex;
  flex-direction: column;
  gap: 3px;
  border: 1px solid var(--line);
  background: #fff;
  border-radius: 12px;
  padding: 10px 14px;
  cursor: pointer;
  text-align: left;
  transition:
    border-color 0.15s,
    background 0.15s;
}
.org-chip:hover {
  border-color: #c9d8f3;
}
.org-chip.on {
  background: var(--blue-soft);
  border-color: var(--blue);
}
.org-name {
  font-size: 13.5px;
  color: var(--ink);
}
.org-meta {
  font-size: 11px;
  color: var(--mute);
}
</style>
