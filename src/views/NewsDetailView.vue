<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute } from 'vue-router'
import CommentNode from '../components/news/CommentNode.vue'
import { useNewsStore } from '../stores/news'
import { useUserStore } from '../stores/user'
import { countComments, findComment } from '../lib/newsTree'
import { NEWS_DATA_SOURCE_LABEL, USE_MOCK } from '../api/client'

const route = useRoute()
const news = useNewsStore()
const user = useUserStore()
const { current, loading, error } = storeToRefs(news)

const author = ref(user.profile.name || '本机访客')
const content = ref('')
const replyTo = ref<{ id: string; author: string } | null>(null)
const sending = ref(false)
const notice = ref('')
const replyForm = ref<HTMLElement | null>(null)

// 阅读进度：按「文章底边进入视口」的比例计算，0% 从文章顶部开始，100% 当文章底边滚入视口。
const articleEl = ref<HTMLElement | null>(null)
const readProgress = ref(0)

function updateReadProgress(): void {
  const el = articleEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.height <= 0) return
  const seen = window.innerHeight - rect.top
  readProgress.value = Math.min(100, Math.max(0, Math.round((seen / rect.height) * 100)))
}

const paragraphs = computed(() =>
  (current.value?.content || '')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean),
)
const commentsCount = computed(() => countComments(current.value?.comments || []))

// 相关阅读与上下篇基于当前列表缓存（直接从详情链接进来时列表可能为空，对应区块自动隐藏）。
const related = computed(() => {
  const cur = current.value
  if (!cur) return []
  return news.items.filter((item) => item.categoryId === cur.categoryId && item.id !== cur.id).slice(0, 3)
})
const prevItem = computed(() => {
  const cur = current.value
  if (!cur) return undefined
  const index = news.items.findIndex((item) => item.id === cur.id)
  return index > 0 ? news.items[index - 1] : undefined
})
const nextItem = computed(() => {
  const cur = current.value
  if (!cur) return undefined
  const index = news.items.findIndex((item) => item.id === cur.id)
  return index >= 0 && index < news.items.length - 1 ? news.items[index + 1] : undefined
})

async function loadNews(): Promise<void> {
  news.resetCurrent()
  const item = await news.fetchItem(String(route.params.id))
  if (item) {
    document.title = `${item.title} · 数科云栖校园`
    // 浏览量与评论由后端接口提供；失败不影响正文阅读。
    void news.recordView(item.id).catch(() => {})
    void news.fetchComments(item.id).catch(() => {})
  }
}

function startReply(id: string): void {
  const target = findComment(current.value?.comments || [], id)
  if (!target) return
  replyTo.value = { id, author: target.author }
  content.value = ''
  void nextTick(() => {
    replyForm.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
}

function cancelReply() {
  replyTo.value = null
}

async function submitComment() {
  if (!current.value || !content.value.trim() || sending.value) return
  sending.value = true
  notice.value = ''
  try {
    await news.addComment(current.value.id, author.value, content.value, replyTo.value?.id)
    content.value = ''
    replyTo.value = null
    notice.value = USE_MOCK ? '评论已保存在本机' : '评论已提交'
    window.setTimeout(() => {
      notice.value = ''
    }, 2600)
  } catch (err) {
    notice.value = err instanceof Error ? err.message : '评论提交失败'
  } finally {
    sending.value = false
  }
}

onMounted(() => {
  // 分类名与上下篇/相关阅读依赖列表缓存；直接进入详情页时补拉一次，保证导航区块可用。
  if (!news.categories.length) void news.fetchCategories()
  if (!news.items.length) void news.fetchList({ status: 'published', pageSize: 999 })
  void loadNews()
  window.addEventListener('scroll', updateReadProgress, { passive: true })
  window.addEventListener('resize', updateReadProgress, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', updateReadProgress)
  window.removeEventListener('resize', updateReadProgress)
})

watch(
  () => user.profile.name,
  (name) => {
    author.value = String(name || '本机访客').slice(0, 20)
  },
)

watch(
  () => route.params.id,
  () => {
    if (route.path.startsWith('/news/')) void loadNews()
  },
)

// 文章内容异步渲染完成后立即刷新一次进度，避免首屏停留在 0%。
watch(current, () => {
  void nextTick(updateReadProgress)
})
</script>

<template>
  <section class="phead">
    <div class="container">
      <div class="news-detail-crumb">
        <RouterLink to="/home">首页</RouterLink>
        <span>/</span>
        <RouterLink to="/campus?tab=news">校园新闻</RouterLink>
        <span>/</span>
        <span>{{ current ? news.categoryName(current.categoryId) : '详情' }}</span>
      </div>
    </div>
  </section>

  <section class="sec tight">
    <div class="container">
      <div v-if="loading" class="news-empty">新闻加载中…</div>
      <div v-else-if="error || !current" class="news-empty">
        {{ error || '这篇新闻不存在，可能已经被删除。' }}
        <RouterLink to="/campus?tab=news" class="news-inline-link">返回新闻列表</RouterLink>
      </div>

      <div v-else class="news-detail-layout">
        <article ref="articleEl" class="news-article">
          <div class="read-progress" :style="{ width: readProgress + '%' }" aria-hidden="true"></div>
          <div class="news-kicker">
            {{ news.categoryName(current.categoryId) }} · {{ NEWS_DATA_SOURCE_LABEL }}
          </div>
          <h1>{{ current.title }}</h1>
          <p class="news-dek">{{ current.summary }}</p>
          <div class="news-meta">
            <span>来源：{{ current.sourceName || current.author }}</span>
            <span>{{ current.publishedAt }}</span>
            <span>{{ current.views }} 次浏览</span>
            <span>{{ commentsCount }} 条评论</span>
          </div>

          <div class="news-article-body">
            <p v-for="(paragraph, index) in paragraphs" :key="index">{{ paragraph }}</p>
          </div>

          <div class="news-tags">
            <span v-for="tag in current.tags" :key="tag">{{ tag }}</span>
          </div>

          <a
            v-if="current.sourceUrl"
            class="news-source-link"
            :href="current.sourceUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            查看学校官网原文 ↗
          </a>

          <nav v-if="prevItem || nextItem" class="news-pn">
            <RouterLink v-if="prevItem" :to="`/news/${prevItem.id}`" class="news-pn-item">
              <span>上一篇</span>
              <b>{{ prevItem.title }}</b>
            </RouterLink>
            <RouterLink v-if="nextItem" :to="`/news/${nextItem.id}`" class="news-pn-item next">
              <span>下一篇</span>
              <b>{{ nextItem.title }}</b>
            </RouterLink>
          </nav>

          <section v-if="related.length" class="news-related">
            <div class="news-related-h">相关阅读</div>
            <RouterLink
              v-for="item in related"
              :key="item.id"
              :to="`/news/${item.id}`"
              class="news-related-item"
            >
              <b>{{ item.title }}</b>
              <span>{{ item.publishedAt }} · {{ item.views }} 次浏览</span>
            </RouterLink>
          </section>

          <section class="comment-section">
            <div class="comment-section-head">
              <div>
                <span class="k">COMMENTS</span>
                <h2>评论与回复</h2>
              </div>
              <span>{{ commentsCount }} 条</span>
            </div>

            <div v-if="current.comments.length" class="comment-list">
              <CommentNode
                v-for="comment in current.comments"
                :key="comment.id"
                :comment="comment"
                @reply="startReply"
              />
            </div>
            <div v-else class="news-empty small">还没有评论，来做第一个。</div>

            <form ref="replyForm" class="comment-form" @submit.prevent="submitComment">
              <div class="comment-form-head">
                <b>{{ replyTo ? `回复 @${replyTo.author}` : '写一条评论' }}</b>
                <button v-if="replyTo" type="button" class="comment-cancel" @click="cancelReply">
                  取消回复
                </button>
              </div>
              <div class="comment-form-row">
                <input v-model="author" maxlength="20" placeholder="昵称" />
                <textarea
                  v-model="content"
                  rows="3"
                  maxlength="500"
                  :placeholder="replyTo ? '回复内容…' : '说点有用的…'"
                ></textarea>
              </div>
              <div class="comment-form-foot">
                <span v-if="notice">{{ notice }}</span>
                <span v-else>
                  {{ USE_MOCK ? '评论保存在本机浏览器，不会写回学校官网。' : '评论提交后会同步到服务端。' }}
                </span>
                <button type="submit" :disabled="!content.trim() || sending">
                  {{ sending ? '提交中…' : '发布评论' }}
                </button>
              </div>
            </form>
          </section>
        </article>

        <aside class="news-rail">
          <div class="news-rail-card">
            <span class="k">ABOUT</span>
            <h3>新闻模块</h3>
            <p>前台使用现有设计系统；评论由递归组件渲染，后台使用 Element Plus。</p>
            <RouterLink to="/campus?tab=news">更多新闻 →</RouterLink>
          </div>
          <div class="news-rail-card muted">
            <span class="k">{{ USE_MOCK ? 'SOURCE' : 'API' }}</span>
            <h3>{{ USE_MOCK ? '学校官网数据' : '服务端数据' }}</h3>
            <p>
              {{
                USE_MOCK
                  ? '新闻正文来自学校官网公开页面；评论保存在本机浏览器。'
                  : '当前内容与评论通过服务端 API 读写。'
              }}
            </p>
          </div>
        </aside>
      </div>
    </div>
  </section>
</template>

<style scoped>
.news-article {
  position: relative;
}
.news-source-link {
  display: inline-flex;
  align-items: center;
  margin-top: 14px;
  color: var(--blue, #2f6bff);
  font-size: 13px;
  font-weight: 700;
  text-decoration: none;
}
.news-source-link:hover,
.news-source-link:focus-visible {
  text-decoration: underline;
  outline: none;
}
.read-progress {
  position: absolute;
  top: 0;
  left: 0;
  height: 3px;
  border-radius: 999px;
  background: var(--blue, #2f6bff);
  transition: width 0.1s linear;
  pointer-events: none;
}
</style>
