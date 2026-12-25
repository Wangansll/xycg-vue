<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import CloudHero from '../components/CloudHero.vue'
import CampusView from './CampusView.vue'
import NewsView from './NewsView.vue'
import WikiView from './WikiView.vue'
import { useSiteStore } from '../stores/site'
import { useNewsStore } from '../stores/news'
import { GUIDE_FLOW_TOTAL } from '../data/guideCatalog'

type Side = 'campus' | 'news' | 'wiki'

const site = useSiteStore()
const newsStore = useNewsStore()
const route = useRoute()
const router = useRouter()
const initialTab = String(route.query.tab || '')
const newsTargeted = initialTab === 'news' || (!initialTab && Boolean(route.query.topic))
const wikiTargeted = initialTab === 'wiki' || initialTab === 'guide' || Boolean(route.query.line)
const active = ref<Side>(newsTargeted ? 'news' : wikiTargeted ? 'wiki' : 'campus')
const manual = ref(
  Boolean(route.query.tab) ||
    Boolean(route.query.line) ||
    Boolean(route.query.zone) ||
    Boolean(route.query.topic),
)

const heroTabs = computed(() => [
  {
    key: 'campus',
    kicker: 'CAMPUS GUIDE · 01',
    title: '校园',
    desc: '分区地图、食堂档口、摆渡车、上课路线与常用电话，开学第一天就能用。',
    meta: [
      `${site.zoneCount ?? '—'} 个分区`,
      `${site.canteenCount ?? '—'} 个食堂`,
      `${site.stallCount ?? '—'} 个档口`,
    ],
    mini: `${site.zoneCount ?? '—'} 分区`,
  },
  {
    key: 'news',
    kicker: 'CAMPUS NEWS · 02',
    title: '新闻',
    desc: '学校官网公开新闻与校园动态，按时间整理；学校、东盟、广西、吉利专题都能在这里翻。',
    meta: [newsStore.total ? `${newsStore.total} 条新闻` : '校园新闻', '东盟 · 广西 · 吉利'],
    mini: `${newsStore.total || '—'} 条`,
  },
  {
    key: 'wiki',
    kicker: 'WIKI & GUIDE · 03',
    title: '百科',
    desc: '校内资料、公开文件与办事流程放在一起，查资料和办事不用来回切页面。',
    meta: [`${site.kbCount ?? '—'} 条百科`, `${GUIDE_FLOW_TOTAL} 条办事流程`],
    mini: `${site.kbCount ?? '—'} 条`,
  },
])

function onHeroTab(value: string): void {
  if (value === 'campus' || value === 'news' || value === 'wiki') activate(value)
}

let rotateTimer: number | undefined

watch(
  () => route.query.tab,
  (tab) => {
    const next = String(tab || '')
    if (next === 'news') {
      active.value = 'news'
      manual.value = true
    } else if (next === 'guide' || next === 'wiki') {
      active.value = 'wiki'
      manual.value = true
    } else if (!route.query.line) {
      active.value = 'campus'
    }
  },
)

function activate(side: Side): void {
  active.value = side
  manual.value = true

  // 让地址栏跟当前分栏同步，刷新/分享时还能回到同一栏。
  const current = String(route.query.tab || '')
  const next = side === 'campus' ? '' : side
  if (current === next) return

  const query = { ...route.query }
  if (side === 'campus') {
    delete query.tab
    delete query.line
    delete query.topic
  } else if (side === 'news') {
    query.tab = 'news'
    delete query.line
  } else {
    query.tab = 'wiki'
  }
  void router.replace({ query })
}

const rotateOrder: Side[] = ['campus', 'news', 'wiki']

function rotate(): void {
  if (manual.value || document.hidden) return
  const index = rotateOrder.indexOf(active.value)
  active.value = rotateOrder[(index + 1) % rotateOrder.length]
}

onMounted(() => {
  rotateTimer = window.setInterval(rotate, 7000)
})

onBeforeUnmount(() => {
  if (rotateTimer) window.clearInterval(rotateTimer)
})
</script>

<template>
  <CloudHero
    theme="school"
    kicker="CAMPUS · NEWS · WIKI"
    title="校园资讯"
    :tabs="heroTabs"
    :model-value="active"
    tabs-label="校园、新闻与百科切换"
    @update:model-value="onHeroTab"
  />

  <div class="container cw-body">
    <div class="cw-split">
      <section
        id="cw-panel-campus"
        class="cw-col cw-col--campus"
        :class="{ 'is-active': active === 'campus' }"
        role="tabpanel"
        aria-label="校园导览"
        @click="activate('campus')"
      >
        <CampusView embedded />
      </section>

      <section
        id="cw-panel-news"
        class="cw-col cw-col--news"
        :class="{ 'is-active': active === 'news' }"
        role="tabpanel"
        aria-label="校园新闻"
        @click="activate('news')"
      >
        <NewsView embedded />
      </section>

      <section
        id="cw-panel-wiki"
        class="cw-col cw-col--wiki"
        :class="{ 'is-active': active === 'wiki' }"
        role="tabpanel"
        aria-label="百科与办事"
        @click="activate('wiki')"
      >
        <WikiView embedded />
      </section>
    </div>
  </div>
</template>

<style scoped>
.cw-body {
  position: relative;
  padding-top: 28px;
  padding-bottom: 56px;
}
.cw-split {
  display: block;
}
.cw-col {
  display: none;
  min-width: 0;
  padding: 0;
}
.cw-col.is-active {
  display: block;
  animation: cw-fade 0.35s ease both;
}
@keyframes cw-fade {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (max-width: 900px) {
  .cw-body {
    padding-top: 24px;
  }
  .cw-col {
    padding: 0;
  }
}
</style>
