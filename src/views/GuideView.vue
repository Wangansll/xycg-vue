<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useSiteStore } from '../stores/site'
import { useDetailStore } from '../stores/detail'
import { useGuideProgressStore } from '../stores/guideProgress'
import { BUSINESS_OPTIONS, IDENTITY_OPTIONS, filterGuideFlows, parseGuideFlows } from '../lib/guideFlow'
import type { GuideFlow, GuideFilter } from '../lib/guideFlow'
import { publicSourceLabel } from '../lib/presentation'
import PageHead from '../components/PageHead.vue'
import SearchIcon from '../components/SearchIcon.vue'
import GuideFlowCard from '../components/guide/GuideFlowCard.vue'
import GuideFlowDetail from '../components/guide/GuideFlowDetail.vue'

const site = useSiteStore()
const detail = useDetailStore()
const guideProgress = useGuideProgressStore()
const props = defineProps<{ embedded?: boolean }>()

const flows = ref<GuideFlow[]>([])
const broken = ref(false)

const filter = ref<GuideFilter>({ identity: '', business: '', query: '' })
const selected = ref<GuideFlow | null>(null)
const mineOnly = ref(false)

const favoriteCount = computed(() => flows.value.filter((flow) => guideProgress.isFavorite(flow.id)).length)

const filtered = computed(() => {
  const list = filterGuideFlows(flows.value, filter.value)
  return mineOnly.value ? list.filter((flow) => guideProgress.isFavorite(flow.id)) : list
})

async function loadGuideFlows(): Promise<void> {
  const base = import.meta.env.BASE_URL || '/'
  try {
    const response = await fetch(`${base}data/guide-flows.json`, { cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase()
    if (contentType.includes('text/html')) throw new Error('返回了 HTML，不是 JSON')
    const raw: unknown = await response.json()
    flows.value = parseGuideFlows(raw)
    if (!flows.value.length) broken.value = true
  } catch (error) {
    console.error('[guide] 结构化流程数据不可用', error)
    broken.value = true
  }
}

function openFlow(flow: GuideFlow): void {
  selected.value = flow
}

function closeDetail(): void {
  selected.value = null
}

function openKb(kbId: string): void {
  selected.value = null
  detail.openKb(kbId)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') closeDetail()
}

watch(selected, (current) => {
  document.body.style.overflow = current ? 'hidden' : ''
})

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  void loadGuideFlows()
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = ''
})
</script>

<template>
  <PageHead
    v-if="!props.embedded"
    crumb="办事指南"
    title="办事指南"
    sub="请假、缓考、重修、教材、借书……按公开通知整理成结构化流程；办理前以辅导员或对应部门最新通知为准。"
  >
    <template #meta>
      <b>{{ flows.length || '—' }}</b>条流程
    </template>
  </PageHead>

  <div class="container guide-container" :class="{ 'guide-embedded': props.embedded }">
    <div v-if="broken" class="guide-fallback-banner">
      结构化数据不可用，以下为原有文章列表；流程明细待结构化数据恢复后展示。
    </div>

    <template v-if="!broken">
      <div class="toolbar">
        <div class="chips guide-chips">
          <button
            v-for="option in IDENTITY_OPTIONS"
            :key="option.value"
            type="button"
            class="chip"
            :class="{ on: filter.identity === option.value }"
            @click="filter.identity = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <div class="tool-search">
          <SearchIcon />
          <input v-model="filter.query" placeholder="搜流程 / 材料 / 步骤 / 问题" />
        </div>
      </div>

      <div class="chips guide-chips">
        <button
          v-for="option in BUSINESS_OPTIONS"
          :key="option.value"
          type="button"
          class="chip"
          :class="{ on: filter.business === option.value }"
          @click="filter.business = option.value"
        >
          {{ option.label }}
        </button>
      </div>

      <div class="guide-mine">
        <button
          type="button"
          class="chip guide-mine-toggle"
          :class="{ on: mineOnly }"
          :aria-pressed="mineOnly"
          @click="mineOnly = !mineOnly"
        >
          我的办事
          <em v-if="favoriteCount">{{ favoriteCount }}</em>
        </button>
        <span class="tiny">收藏的流程留在这里；材料进度未登录只存本机，登录后随账号同步</span>
      </div>

      <div v-if="filtered.length" class="jobs">
        <GuideFlowCard v-for="flow in filtered" :key="flow.id" :flow="flow" @open="openFlow" />
      </div>
      <div v-else class="empty">
        {{
          mineOnly
            ? '我的办事里还没有收藏的流程，点卡片上的“收藏”加进来。'
            : '没有匹配的办事流程，换个身份、业务或关键词试试。'
        }}
      </div>
    </template>

    <template v-else>
      <div class="jobs">
        <div v-for="item in site.docs" :key="item.id" class="kb-c" @click="detail.openKb(item.id)">
          <span class="tag blue">{{ publicSourceLabel(item.s?.title) }}</span>
          <h4>{{ item.t }}</h4>
          <p>{{ (item.c || '').slice(0, 70) }}…</p>
          <div class="src">
            出处：{{ item.s?.title || '校内公开资料整理' }}
            <a
              v-if="item.s?.url"
              class="src-link"
              :href="item.s.url"
              target="_blank"
              rel="noopener"
              @click.stop
              >原文 ↗</a
            >
            <RouterLink v-else class="src-link" to="/campus?tab=guide" @click.stop>去办事指南</RouterLink>
          </div>
        </div>
      </div>
      <div v-if="!site.docs.length" class="empty">暂无可展示的办事条目。</div>
    </template>
  </div>

  <Teleport to="body">
    <div v-if="selected" class="detail-layer">
      <div class="mask on" @click="closeDetail"></div>
      <section
        class="modal on"
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-detail-title"
        tabindex="-1"
      >
        <div class="mh">
          <h3 id="guide-detail-title">{{ selected.title }}</h3>
          <button class="x" type="button" aria-label="关闭" @click="closeDetail">×</button>
        </div>
        <div class="mb">
          <GuideFlowDetail :flow="selected" @close="closeDetail" @open-kb="openKb" />
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.guide-container {
  padding-top: 28px;
}
.guide-embedded {
  padding-top: 0;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.guide-chips {
  margin-bottom: 0;
}

.guide-mine {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 10px 0 16px;
}

.guide-mine-toggle em {
  margin-left: 4px;
  font-size: 11px;
  font-style: normal;
  opacity: 0.72;
}

.guide-fallback-banner {
  margin-bottom: 16px;
  padding: 12px 14px;
  border-radius: var(--r, 10px);
  background: var(--orange-soft, #fbefe2);
  color: #b45a00;
  font-size: 13px;
  line-height: 1.6;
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
