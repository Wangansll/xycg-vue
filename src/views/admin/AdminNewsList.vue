<script setup lang="ts">
import { ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import {
  ElButton,
  ElCard,
  ElEmpty,
  ElInput,
  ElMessage,
  ElMessageBox,
  ElOption,
  ElPagination,
  ElSelect,
  ElTable,
  ElTableColumn,
  ElTag,
} from 'element-plus'
import { useNewsStore } from '../../stores/news'
import { usePagedList } from '../../composables/usePagedList'
import { errorMessage } from '../../lib/errors'
import type { NewsItem, NewsPayload, NewsStatus } from '../../api/types'

const router = useRouter()
const news = useNewsStore()
const { items, flatCategories, loading, total } = storeToRefs(news)

const query = ref('')
const categoryId = ref('')
const status = ref<NewsStatus | 'all'>('all')
const pageSize = 20

const { page, loadNews } = usePagedList({
  load: async () => {
    const result = await news.fetchList({
      page: page.value,
      pageSize,
      q: query.value.trim() || undefined,
      categoryId: categoryId.value || undefined,
      status: status.value,
    })
    return result.total
  },
  pageSize,
  filters: [query, categoryId, status],
  beforeReady: async () => {
    await news.fetchCategories()
  },
})

function changePage(value: number): void {
  page.value = value
}

function statusType(value: NewsStatus) {
  return value === 'published' ? 'success' : 'info'
}

function statusLabel(value: NewsStatus) {
  return value === 'published' ? '已发布' : '草稿'
}

async function toggleStatus(row: NewsItem) {
  const next: NewsStatus = row.status === 'published' ? 'draft' : 'published'
  const isPublish = next === 'published'
  try {
    await ElMessageBox.confirm(
      `确定${isPublish ? '发布' : '撤稿'}「${row.title}」吗？`,
      isPublish ? '发布新闻' : '撤稿新闻',
      {
        type: 'warning',
        confirmButtonText: isPublish ? '发布' : '撤稿',
        cancelButtonText: '取消',
      },
    )
    const payload: NewsPayload = {
      title: row.title,
      summary: row.summary,
      content: row.content,
      categoryId: row.categoryId,
      author: row.author,
      cover: row.cover,
      tags: row.tags,
      publishedAt: row.publishedAt,
      status: next,
      featured: row.featured,
    }
    await news.save(payload, row.id)
    ElMessage.success(isPublish ? '已发布' : '已撤稿')
    await loadNews()
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') {
      ElMessage.error(errorMessage(err, '状态切换失败'))
    }
  }
}

async function removeNews(id: string, title: string) {
  try {
    await ElMessageBox.confirm(`确定删除「${title}」吗？删除后不可恢复。`, '删除新闻', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
    await news.remove(id)
    ElMessage.success('已删除')
    await loadNews()
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') {
      ElMessage.error(errorMessage(err, '删除失败'))
    }
  }
}
</script>

<template>
  <div class="admin-page">
    <div class="admin-page-head">
      <div>
        <h1>新闻管理</h1>
        <p>支持搜索、分类筛选、发布/草稿状态和编辑删除。表格数据来自 Pinia store。</p>
      </div>
    </div>

    <ElCard shadow="never" class="admin-panel">
      <div class="news-filters">
        <ElInput v-model="query" clearable placeholder="搜标题、摘要、标签…" class="filter-search" />
        <ElSelect v-model="categoryId" clearable placeholder="全部分类" class="filter-select">
          <ElOption
            v-for="category in flatCategories"
            :key="category.id"
            :label="'\u3000'.repeat(category.depth) + category.name"
            :value="category.id"
          />
        </ElSelect>
        <ElSelect v-model="status" class="filter-status">
          <ElOption label="全部状态" value="all" />
          <ElOption label="已发布" value="published" />
          <ElOption label="草稿" value="draft" />
        </ElSelect>
        <span class="news-filter-count">{{ total }} 条</span>
      </div>

      <ElTable v-loading="loading" :data="items" stripe>
        <ElTableColumn prop="title" label="标题" min-width="320" show-overflow-tooltip />
        <ElTableColumn label="分类" width="140">
          <template #default="{ row }">{{ news.categoryName(row.categoryId) }}</template>
        </ElTableColumn>
        <ElTableColumn label="状态" width="100">
          <template #default="{ row }">
            <ElTag :type="statusType(row.status)" size="small">{{ statusLabel(row.status) }}</ElTag>
          </template>
        </ElTableColumn>
        <ElTableColumn prop="publishedAt" label="发布日期" width="120" />
        <ElTableColumn prop="views" label="浏览" width="80" align="right" />
        <ElTableColumn prop="updatedAt" label="最后编辑" width="120" />
        <ElTableColumn label="操作" width="210" fixed="right">
          <template #default="{ row }">
            <ElButton link type="primary" @click="router.push(`/admin/news/${row.id}/edit`)"> 编辑 </ElButton>
            <ElButton v-if="row.status === 'draft'" link type="success" @click="toggleStatus(row as NewsItem)"
              >发布</ElButton
            >
            <ElButton v-else link type="warning" @click="toggleStatus(row as NewsItem)">撤稿</ElButton>
            <ElButton link type="danger" @click="removeNews(row.id, row.title)">删除</ElButton>
          </template>
        </ElTableColumn>
        <template #empty>
          <ElEmpty description="没有匹配的新闻" />
        </template>
      </ElTable>

      <ElPagination
        v-if="total > pageSize"
        class="news-pagination-admin"
        layout="total, prev, pager, next"
        :current-page="page"
        :page-size="pageSize"
        :total="total"
        @current-change="changePage"
      />
    </ElCard>
  </div>
</template>

<style scoped>
.admin-page {
  max-width: 1320px;
}

.admin-page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 18px;
}

.admin-page-head h1 {
  margin: 0;
  font-size: 26px;
  letter-spacing: -0.5px;
  color: #17263c;
}

.admin-page-head p {
  margin: 7px 0 0;
  color: #7a8ba3;
  font-size: 12px;
  line-height: 1.7;
}

.admin-panel {
  border: 1px solid #e8eef7;
  border-radius: 12px;
}

.news-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 18px;
}

.filter-search {
  width: 280px;
}

.filter-select {
  width: 180px;
}

.filter-status {
  width: 130px;
}

.news-filter-count {
  margin-left: auto;
  color: #8c9bb0;
  font-size: 12px;
}

.news-pagination-admin {
  justify-content: flex-end;
  margin-top: 18px;
}
</style>
