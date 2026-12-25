<script setup lang="ts">
import { computed } from 'vue'
import type { EmbedSite, EmbedTreeNode } from '../lib/webEmbed'

const props = withDefaults(
  defineProps<{
    node: EmbedTreeNode
    activeKey: string
    collapsedKeys: Record<string, boolean>
    depth?: number
  }>(),
  { depth: 0 },
)

const emit = defineEmits<{
  (event: 'select', site: EmbedSite): void
  (event: 'toggle', key: string): void
}>()

function countSites(node: EmbedTreeNode): number {
  return (node.sites?.length ?? 0) + (node.children?.reduce((sum, child) => sum + countSites(child), 0) ?? 0)
}

const total = computed(() => countSites(props.node))
const active = computed(() => containsActive(props.node))
const collapsed = computed(() => Boolean(props.collapsedKeys[props.node.key]))

function containsActive(node: EmbedTreeNode): boolean {
  return Boolean(
    node.sites?.some((site) => site.key === props.activeKey) ||
    node.children?.some((child) => containsActive(child)),
  )
}
const headerStyle = computed(() =>
  props.depth === 0 ? undefined : { paddingLeft: `${20 + (props.depth - 1) * 15}px` },
)
const siteStyle = computed(() => ({ paddingLeft: `${23 + props.depth * 15}px` }))

function toggleNode(): void {
  emit('toggle', props.node.key)
}

function selectSite(site: EmbedSite): void {
  emit('select', site)
}

function forwardToggle(key: string): void {
  emit('toggle', key)
}
</script>

<template>
  <div v-if="total" class="web-tree-node">
    <button
      class="web-tree-toggle"
      :class="{ root: depth === 0, sub: depth > 0, active, collapsed }"
      :style="headerStyle"
      :aria-expanded="!collapsed"
      @click="toggleNode"
    >
      <span class="web-caret">▾</span>
      <span>{{ node.name }}</span>
      <span class="web-count">{{ total }}</span>
    </button>

    <div v-show="!collapsed" class="web-tree-body">
      <button
        v-for="site in node.sites || []"
        :key="site.key"
        class="web-site"
        :class="{ on: site.key === activeKey }"
        :style="siteStyle"
        @click="selectSite(site)"
      >
        <span class="web-site-name">{{ site.name }}</span>
        <span class="web-dot" :class="site.embeddable ? 'ok' : 'no'" :title="site.reason || '可内嵌'"></span>
      </button>

      <WebSiteTreeNode
        v-for="child in node.children || []"
        :key="child.key"
        :node="child"
        :depth="depth + 1"
        :active-key="activeKey"
        :collapsed-keys="collapsedKeys"
        @select="selectSite"
        @toggle="forwardToggle"
      />
    </div>
  </div>
</template>

<style scoped>
.web-tree-node {
  min-width: 0;
}

.web-tree-toggle {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 7px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mute);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0;
  text-align: left;
  cursor: pointer;
}

.web-tree-toggle:hover {
  background: #f7f9fc;
}

.web-tree-toggle.root {
  padding: 7px 8px 8px;
  color: var(--ink);
  font-size: 13px;
}

.web-tree-toggle.root.active {
  color: var(--blue);
}

.web-tree-toggle.sub {
  padding-left: 20px;
  font-size: 12px;
}

.web-tree-toggle.sub.active {
  color: var(--blue);
}

.web-caret {
  display: inline-block;
  width: 12px;
  flex: none;
  color: #8a97a8;
  font-size: 12px;
  line-height: 1;
  transition: transform 0.15s ease;
}

.web-tree-toggle.collapsed .web-caret {
  transform: rotate(-90deg);
}

.web-count {
  margin-left: auto;
  padding: 0 5px;
  border-radius: 99px;
  background: #eef3fb;
  color: var(--mute);
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
}

.web-site {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.web-site:hover {
  background: #f2f7ff;
}

.web-site.on {
  background: #e8f1ff;
  color: var(--blue);
  font-weight: 700;
}

.web-site-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.web-dot {
  flex: none;
  width: 7px;
  height: 7px;
  margin-left: 8px;
  border-radius: 50%;
}

.web-dot.ok {
  background: #2fb344;
}

.web-dot.no {
  background: #d9a441;
}
</style>
