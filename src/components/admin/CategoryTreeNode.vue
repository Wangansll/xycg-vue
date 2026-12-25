<script setup lang="ts">
import { ElButton, ElTag } from 'element-plus'
import { Plus } from '@element-plus/icons-vue'
import type { NewsCategory } from '../../api/types'

defineOptions({ name: 'CategoryTreeNode' })

withDefaults(
  defineProps<{
    node: NewsCategory
    depth?: number
    counts?: Record<string, number>
  }>(),
  { depth: 0, counts: () => ({}) },
)

const emit = defineEmits<{
  addChild: [node: NewsCategory]
}>()
</script>

<template>
  <div class="cat-branch" :style="{ paddingLeft: `${depth * 18}px` }">
    <div class="cat-row">
      <div class="cat-name">
        <span class="cat-dot"></span>
        <b>{{ node.name }}</b>
        <ElTag v-if="depth === 0" size="small" effect="plain">一级</ElTag>
        <span class="cat-count">{{ counts[node.id] || 0 }} 篇</span>
      </div>
      <ElButton size="small" text :icon="Plus" @click="emit('addChild', node)">子分类</ElButton>
    </div>

    <div v-if="node.children?.length" class="cat-children">
      <CategoryTreeNode
        v-for="child in node.children"
        :key="child.id"
        :node="child"
        :depth="depth + 1"
        :counts="counts"
        @add-child="emit('addChild', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.cat-branch {
  border-left: 1px dashed #e2eaf4;
}

.cat-branch:first-child {
  border-left: 0;
}

.cat-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 42px;
  padding: 5px 8px 5px 0;
  border-bottom: 1px solid #f0f4fa;
}

.cat-row:hover {
  background: #f8fbff;
}

.cat-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.cat-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #2d6eb5;
  flex-shrink: 0;
}

.cat-name b {
  font-size: 13px;
  color: #25364d;
  font-weight: 600;
}

.cat-count {
  color: #98a6b8;
  font-size: 11px;
}

.cat-children {
  margin-left: 18px;
}
</style>
