<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter } from 'vue-router'
import PageHead from '../components/PageHead.vue'
import SearchIcon from '../components/SearchIcon.vue'
import { useNewsStore } from '../stores/news'
import { usePagedList } from '../composables/usePagedList'
import { newsCoverArt } from '../lib/presentation'
import { NEWS_TOPIC_OPTIONS } from '../lib/newsTopics'
import { NEWS_DATA_SOURCE_LABEL } from '../api/client'
import type { NewsCategory, NewsTopic } from '../api/types'

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })

const news = useNewsStore()
const route = useRoute()
const router = useRouter()
const { items, categories, loading, error, total } = storeToRefs(news)
const query = ref('')
const categoryId = ref('')
const topic = ref<NewsTopic | ''>('')
const sort = ref<'new' | 'hot'>('new')
const pageSize = 12

const initialTopic = String(route.query.topic || '')
if (NEWS_TOPIC_OPTIONS.some((option) => option.id === initialTopic)) {
  topic.value = initialTopic as NewsTopic
}

watch(topic, (value) => {
  void router.replace({
    query: { ...route.query, topic: value || undefined },
  })
})

const featured = computed(() => {
  if (page.value !== 1) return undefined
  return items.value.find((item) => item.featured)
})
const featuredArt = computed(() => newsCoverArt(featured.value?.categoryId || 'x'))
const rest = computed(() => items.value.filter((item) => item.id !== featured.value?.id))
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
const categoryChips = computed(() => {
  const walk = (nodes: NewsCategory[], depth = 0): { id: string; name: string; depth: number }[] =>
    nodes.flatMap((node) => [
      { id: node.id, name: node.name, depth },
      ...walk(node.children || [], depth + 1),
    ])
  return walk(categories.value).filter((item) => item.depth <= 1)
})

const { page } = usePagedList({
  load: async () => {
    const result = await news.fetchList({
      status: 'published',
      page: page.value,
      pageSize,
      sort: sort.value,
      q: query.value.trim() || undefined,
      categoryId: categoryId.value || undefined,
      topic: topic.value || undefined,
    })
    return result.total
  },
  pageSize,
  filters: [query, categoryId, topic, sort],
  beforeReady: async () => {
    await news.fetchCategories()
  },
})

const listTop = ref<HTMLElement | null>(null)

function selectCategory(id: string): void {
  categoryId.value = categoryId.value === id ? '' : id
  topic.value = ''
}

function selectTopic(id: NewsTopic): void {
  topic.value = topic.value === id ? '' : id
  categoryId.value = ''
}

function clearFilters(): void {
  categoryId.value = ''
  topic.value = ''
}

/** 点击标签：写入搜索框走既有防抖查询流程，并回到列表顶部。 */
function searchTag(tag: string): void {
  query.value = tag
  void nextTick(() => {
    listTop.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

function goPage(value: number): void {
  page.value = value
}
</script>

<template>
  <PageHead
    v-if="!embedded"
    variant="grid"
    crumb="校园新闻"
    title="新闻与动态"
    sub="学校官网公开新闻与校园动态，按时间整理；支持学校、东盟、广西、吉利内容专题。"
  >
    <template #meta>
      <b>{{ total }}</b>
      <span>条已发布新闻</span>
      <em>{{ categories.length }} 个分类</em>
    </template>
  </PageHead>

  <section class="sec tight" :class="{ 'news-embedded': embedded }">
    <div class="container" :class="{ 'news-embedded__in': embedded }">
      <div ref="listTop" class="news-toolbar">
        <label class="news-search">
          <SearchIcon :size="16" />
          <input v-model="query" type="search" aria-label="搜索新闻" placeholder="搜新闻标题、摘要、标签…" />
        </label>
        <div class="news-sort" role="group" aria-label="排序方式">
          <button type="button" :class="{ on: sort === 'new' }" @click="sort = 'new'">最新</button>
          <button type="button" :class="{ on: sort === 'hot' }" @click="sort = 'hot'">最热</button>
        </div>
        <div class="news-toolbar-hint">
          <span v-if="loading">加载中…</span>
          <span v-else>{{ total }} 条结果</span>
          <span class="demo-tag">{{ NEWS_DATA_SOURCE_LABEL }}</span>
        </div>
      </div>

      <div class="news-chips news-topic-chips" role="group" aria-label="内容专题">
        <span class="news-topic-label">内容专题</span>
        <button
          v-for="topicOption in NEWS_TOPIC_OPTIONS"
          :key="topicOption.id"
          type="button"
          :class="{ on: topic === topicOption.id }"
          :title="topicOption.hint"
          @click="selectTopic(topicOption.id)"
        >
          {{ topicOption.label }}
        </button>
      </div>

      <div class="news-chips">
        <button type="button" :class="{ on: !categoryId && !topic }" @click="clearFilters">全部</button>
        <button
          v-for="chip in categoryChips"
          :key="chip.id"
          type="button"
          :class="{ on: categoryId === chip.id, sub: chip.depth > 0 }"
          @click="selectCategory(chip.id)"
        >
          {{ chip.name }}
        </button>
      </div>

      <div v-if="error" class="news-empty">{{ error }}</div>
      <div v-else-if="!loading && !items.length" class="news-empty">
        没有找到匹配的新闻，换个关键词或分类试试。
      </div>

      <template v-else>
        <RouterLink v-if="featured" :to="`/news/${featured.id}`" class="news-feature">
          <div
            v-if="featured.cover || featuredArt"
            class="news-feature-cover"
            :style="
              featured.cover
                ? undefined
                : { background: `linear-gradient(135deg,${featuredArt.c1},${featuredArt.c2})` }
            "
          >
            <img v-if="featured.cover" :src="featured.cover" alt="" />
            <span v-else class="news-cover-watermark">{{ featured.title.slice(0, 1) }}</span>
            <span v-if="!featured.cover" class="news-cover-tag">{{
              news.categoryName(featured.categoryId)
            }}</span>
          </div>
          <div class="news-feature-body">
            <div class="news-kicker">置顶 · {{ news.categoryName(featured.categoryId) }}</div>
            <h2>{{ featured.title }}</h2>
            <p>{{ featured.summary }}</p>
            <div class="news-meta">
              <span>{{ featured.publishedAt }}</span>
              <span>{{ featured.author }}</span>
              <span>{{ featured.views }} 次浏览</span>
            </div>
            <div class="news-tags">
              <span
                v-for="tag in featured.tags"
                :key="tag"
                class="news-tag-link"
                role="button"
                tabindex="0"
                @click.stop.prevent="searchTag(tag)"
                @keydown.enter.prevent="searchTag(tag)"
                >{{ tag }}</span
              >
            </div>
          </div>
          <span class="news-arrow">阅读全文 →</span>
        </RouterLink>

        <div v-if="rest.length" class="news-grid">
          <RouterLink v-for="item in rest" :key="item.id" :to="`/news/${item.id}`" class="news-card">
            <div class="news-card-top">
              <span class="news-kicker">{{ news.categoryName(item.categoryId) }}</span>
              <span class="news-date">{{ item.publishedAt }}</span>
            </div>
            <h3>{{ item.title }}</h3>
            <p>{{ item.summary }}</p>
            <div class="news-card-foot">
              <span>{{ item.author }} · {{ item.views }} 次浏览</span>
              <span>→</span>
            </div>
            <div v-if="item.tags.length" class="news-tags">
              <span
                v-for="tag in item.tags.slice(0, 3)"
                :key="tag"
                class="news-tag-link"
                role="button"
                tabindex="0"
                @click.stop.prevent="searchTag(tag)"
                @keydown.enter.prevent="searchTag(tag)"
                >{{ tag }}</span
              >
            </div>
          </RouterLink>
        </div>

        <nav v-if="totalPages > 1" class="news-pagination" aria-label="新闻分页">
          <button type="button" :disabled="page <= 1" @click="goPage(page - 1)">上一页</button>
          <span>第 {{ page }} / {{ totalPages }} 页</span>
          <button type="button" :disabled="page >= totalPages" @click="goPage(page + 1)">下一页</button>
        </nav>
      </template>
    </div>
  </section>
</template>

<style scoped>
.news-embedded {
  padding: 0;
}
.news-embedded__in {
  width: 100%;
  max-width: none;
  padding: 0;
}
.news-topic-chips {
  margin: 0 0 12px;
  align-items: center;
}
.news-topic-label {
  margin-right: 2px;
  color: var(--sub);
  font-size: 12px;
  letter-spacing: 0.04em;
  white-space: nowrap;
}
.news-tag-link {
  cursor: pointer;
  transition:
    color 0.15s ease,
    background 0.15s ease;
}
.news-tag-link:hover,
.news-tag-link:focus-visible {
  color: var(--blue, #2f6bff);
  background: #f2f7ff;
  outline: none;
}
.news-card .news-tags {
  margin-top: 10px;
}
</style>
