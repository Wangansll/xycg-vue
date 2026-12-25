<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSiteStore } from '../stores/site'
import { useDetailStore } from '../stores/detail'
import { LINE_NAMES, LINE_OPTIONS } from '../lib/presentation'
import { kbSearchText } from '../lib/kbDocs'
import { GUIDE_FLOW_TOTAL } from '../data/guideCatalog'
import CloudHero from '../components/CloudHero.vue'
import KbCard from '../components/KbCard.vue'
import SearchIcon from '../components/SearchIcon.vue'
import GuideView from './GuideView.vue'

const PAGE_STEP = 24

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })

const site = useSiteStore()
const detail = useDetailStore()
const route = useRoute()
const router = useRouter()
const tab = ref<'wiki' | 'guide'>('wiki')
const line = ref('')
const query = ref('')
const visibleCount = ref(PAGE_STEP)

// 支持 /campus?line=docs、/campus?tab=guide 这类直达链接；非法值回退默认。
onMounted(() => {
  const wanted = String(route.query.line || '')
  if (wanted && wanted in LINE_NAMES) line.value = wanted
  if (route.query.tab === 'guide') tab.value = 'guide'
})

watch(tab, (value) => {
  void router.replace({
    query: { ...route.query, tab: value === 'guide' ? 'guide' : undefined },
  })
})

watch(
  () => route.query.tab,
  (value) => {
    const next = value === 'guide' ? 'guide' : 'wiki'
    if (next !== tab.value) tab.value = next
  },
)

// 切换分类时把 line 同步进地址栏，便于分享带分类的百科链接。
watch(line, (value) => {
  router.replace({ query: value ? { ...route.query, line: value } : { ...route.query, line: undefined } })
})

const list = computed(() => {
  const value = query.value.trim()
  return site.kb.filter((item) => {
    if (line.value && item.line !== line.value) return false
    if (!value) return true
    return String(item.t + (item.tags || []).join('') + kbSearchText(item)).includes(value)
  })
})
const shown = computed(() => list.value.slice(0, visibleCount.value))
const hasMore = computed(() => shown.value.length < list.value.length)

// 分类或搜索词变化时，重置已显示条数，从第一屏重新看。
watch([line, query], () => {
  visibleCount.value = PAGE_STEP
})

function showMore(): void {
  visibleCount.value += PAGE_STEP
}

function setTab(value: 'wiki' | 'guide'): void {
  if (tab.value !== value) tab.value = value
}

const sub = computed(() =>
  site.kbCount === null
    ? '学校概况、校园生活、下发文件与官网信息，数据暂不可用。'
    : `查学校资料，也查事情怎么办：${site.kbCount} 条百科、${GUIDE_FLOW_TOTAL} 条办事流程，每条都带出处。`,
)
</script>

<template>
  <CloudHero v-if="!embedded" theme="school" kicker="CAMPUS WIKI · GUIDE" title="校园百科" :sub="sub">
    <template #actions>
      <button class="wh-btn" type="button" @click="setTab('wiki')">查百科资料</button>
      <button class="wh-btn ghost" type="button" @click="setTab('guide')">查办事流程</button>
    </template>
    <template #aside>
      <b>{{ site.kbCount ?? '—' }}</b>
      <span>条百科资料</span>
      <em>{{ GUIDE_FLOW_TOTAL }} 条办事流程</em>
    </template>
  </CloudHero>

  <div class="wiki-tabbar" :class="{ 'wiki-tabbar--embedded': embedded }">
    <div class="container">
      <div class="wiki-tabs" role="tablist" aria-label="百科内容切换">
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'wiki'"
          :class="{ on: tab === 'wiki' }"
          @click="setTab('wiki')"
        >
          百科资料
          <em>{{ site.kbCount ?? '—' }}</em>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'guide'"
          :class="{ on: tab === 'guide' }"
          @click="setTab('guide')"
        >
          办事流程
          <em>{{ GUIDE_FLOW_TOTAL }}</em>
        </button>
      </div>
      <p class="wiki-tab-note">办事指南已并入百科：查资料和查流程，在同一个入口完成。</p>
    </div>
  </div>

  <div v-if="tab === 'wiki'" class="container wiki-pane" :class="{ 'wiki-pane--embedded': embedded }">
    <div class="with-side">
      <aside class="side">
        <button
          v-for="item in LINE_OPTIONS"
          :key="item.value"
          type="button"
          class="side-tab"
          :class="{ on: line === item.value }"
          @click="line = item.value"
        >
          {{ item.label }}
        </button>
      </aside>
      <div>
        <div class="toolbar">
          <div class="tool-search" style="flex: 1; max-width: 460px">
            <SearchIcon />
            <input v-model="query" placeholder="搜学校、请假、快递、图书馆…" />
          </div>
          <span class="tiny">共 {{ list.length }} 条 · 已显示 {{ shown.length }}</span>
        </div>
        <div class="kb-list">
          <KbCard v-for="item in shown" :key="item.id" :item="item" @open="detail.openKb" />
          <div v-if="!list.length" class="empty">没搜到，换个词</div>
        </div>
        <div v-if="hasMore" class="kb-more-wrap">
          <button type="button" class="kb-more" @click="showMore">
            看更多（还有 {{ list.length - shown.length }} 条）
          </button>
        </div>
      </div>
    </div>
  </div>

  <GuideView v-else embedded />
</template>

<style scoped>
.wh-btn {
  min-height: 38px;
  padding: 0 16px;
  border: 1px solid #8dc0ff;
  border-radius: 999px;
  background: #fff;
  color: #0f3d7a;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
}
.wh-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  border-color: rgba(255, 255, 255, 0.32);
}
.cloud-hero--school .wh-btn {
  background: #173f7a;
  color: #fff;
  border-color: #173f7a;
}
.cloud-hero--school .wh-btn.ghost {
  background: rgba(255, 255, 255, 0.38);
  color: #29394d;
  border-color: rgba(58, 76, 98, 0.28);
}
.wh-btn:hover {
  filter: brightness(1.04);
}
.wiki-tabbar {
  border-bottom: 1px solid color-mix(in srgb, var(--line, #dfe7f2) 84%, transparent);
  background: color-mix(in srgb, var(--card, #fffcf4) 92%, transparent);
}
.wiki-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 12px;
}
.wiki-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 11px 11px 0 0;
  background: transparent;
  padding: 10px 16px 9px;
  color: #65758b;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.wiki-tabs button em {
  min-width: 20px;
  border-radius: 999px;
  background: #edf2f8;
  padding: 2px 6px;
  color: #7a8ba1;
  font-size: 9px;
  font-style: normal;
  text-align: center;
}
.wiki-tabs button.on {
  border-color: var(--line, #dfe7f2);
  background: var(--card, #fffcf4);
  color: var(--blue, #173f7a);
}
.wiki-tabs button.on em {
  background: #e8f1ff;
  color: #1e5aa8;
}
.wiki-tab-note {
  margin: 0;
  padding: 8px 16px 10px;
  color: #8b97a8;
  font-size: 10.5px;
}
.wiki-pane {
  padding-top: 24px;
  padding-bottom: 40px;
}
/* 嵌入「校园百科」右半栏：双标签与分类横排，列表单列 */
.wiki-tabbar--embedded {
  border-bottom: 0;
  background: transparent;
}
.wiki-tabbar--embedded .container {
  width: 100%;
  max-width: none;
  padding: 0;
}
.wiki-tabbar--embedded .wiki-tabs {
  padding-top: 0;
}
.wiki-tabbar--embedded .wiki-tabs button {
  padding: 8px 12px;
  font-size: 12px;
}
.wiki-tabbar--embedded .wiki-tab-note {
  display: none;
}
.wiki-pane--embedded {
  width: 100%;
  max-width: none;
  padding: 0;
}
.wiki-pane--embedded .with-side {
  display: block;
  padding: 0;
}
.wiki-pane--embedded .side {
  position: static;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}
.wiki-pane--embedded .side-tab {
  width: auto;
  padding: 6px 10px;
  font-size: 12px;
}
.wiki-pane--embedded .toolbar {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  margin-bottom: 12px;
}
.wiki-pane--embedded .tool-search {
  width: 100%;
  max-width: none !important;
}
.wiki-pane--embedded .tiny {
  font-size: 10.5px;
}
.wiki-pane--embedded .kb-list {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
@media (max-width: 760px) {
  .wiki-pane--embedded .kb-list {
    grid-template-columns: 1fr;
  }
}
.kb-more-wrap {
  display: flex;
  justify-content: center;
  margin-top: 18px;
}
.kb-more {
  padding: 9px 26px;
  border: 1px solid var(--line, #dfe7f2);
  border-radius: 999px;
  background: var(--card, #fff);
  color: var(--blue, #2f6bff);
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background 0.15s ease,
    box-shadow 0.15s ease;
}
.kb-more:hover {
  background: #f2f7ff;
  box-shadow: 0 4px 14px rgba(47, 107, 255, 0.12);
}
@media (max-width: 620px) {
  .wiki-tabs {
    padding-top: 10px;
  }
  .wiki-tabs button {
    flex: 1;
    justify-content: center;
    padding: 9px 8px;
  }
  .wiki-tab-note {
    padding-left: 4px;
    padding-right: 4px;
  }
}
</style>
