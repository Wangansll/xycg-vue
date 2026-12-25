<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import {
  ElButton,
  ElCard,
  ElCol,
  ElEmpty,
  ElRow,
  ElStatistic,
  ElTable,
  ElTableColumn,
  ElTag,
} from 'element-plus'
import { useNewsStore } from '../../stores/news'
import { USE_MOCK } from '../../api/client'

const router = useRouter()
const news = useNewsStore()
const { items, categories, loading } = storeToRefs(news)

onMounted(async () => {
  // 统计接口上线前临时全量拉取；不要依赖 store 的默认 pageSize。
  await Promise.all([news.fetchCategories(), news.fetchList({ status: 'all', pageSize: 9999 })])
})

const publishedCount = computed(() => items.value.filter((item) => item.status === 'published').length)
const draftCount = computed(() => items.value.filter((item) => item.status === 'draft').length)
const totalViews = computed(() => items.value.reduce((total, item) => total + item.views, 0))
const avgViews = computed(() => (items.value.length ? Math.round(totalViews.value / items.value.length) : 0))
const maxViews = computed(() => items.value.reduce((max, item) => Math.max(max, item.views), 0))
const recent = computed(() =>
  [...items.value].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
)

function statusType(status: string) {
  return status === 'published' ? 'success' : 'info'
}
</script>

<template>
  <div class="admin-page">
    <div class="admin-page-head">
      <div>
        <h1>后台概览</h1>
        <p>
          新闻内容、分类和发布状态的总览；{{
            USE_MOCK ? '当前数据来自本机 Mock 仓库。' : '当前数据来自服务端接口。'
          }}
        </p>
      </div>
    </div>

    <ElRow :gutter="16" class="stat-row">
      <ElCol :xs="24" :sm="12" :lg="6">
        <ElCard shadow="never" class="stat-card">
          <ElStatistic title="全部新闻" :value="items.length" />
          <span class="stat-note">含草稿</span>
        </ElCard>
      </ElCol>
      <ElCol :xs="24" :sm="12" :lg="6">
        <ElCard shadow="never" class="stat-card">
          <ElStatistic title="已发布" :value="publishedCount" />
          <span class="stat-note">前台可见</span>
        </ElCard>
      </ElCol>
      <ElCol :xs="24" :sm="12" :lg="6">
        <ElCard shadow="never" class="stat-card">
          <ElStatistic title="草稿" :value="draftCount" />
          <span class="stat-note">待整理</span>
        </ElCard>
      </ElCol>
      <ElCol :xs="24" :sm="12" :lg="6">
        <ElCard shadow="never" class="stat-card">
          <ElStatistic title="累计浏览" :value="totalViews" />
          <span class="stat-note">{{ categories.length }} 个分类</span>
        </ElCard>
      </ElCol>
    </ElRow>

    <p class="stat-hint">统计数据来自当前列表缓存（进入页面时全量拉取），新增或编辑新闻后自动更新。</p>

    <ElRow :gutter="16" class="stat-row stat-row-extra">
      <ElCol :xs="24" :sm="12" :lg="6">
        <ElCard shadow="never" class="stat-card">
          <ElStatistic title="平均浏览" :value="avgViews" />
          <span class="stat-note">篇均浏览量</span>
        </ElCard>
      </ElCol>
      <ElCol :xs="24" :sm="12" :lg="6">
        <ElCard shadow="never" class="stat-card">
          <ElStatistic title="最高浏览" :value="maxViews" />
          <span class="stat-note">单篇峰值</span>
        </ElCard>
      </ElCol>
    </ElRow>

    <div class="admin-panel">
      <div class="admin-panel-head">
        <div>
          <h2>最近更新</h2>
          <p>按最后编辑时间排序，点击可进入编辑器。</p>
        </div>
        <ElButton text @click="router.push('/admin/news')">全部新闻 →</ElButton>
      </div>
      <ElTable v-loading="loading" :data="recent" stripe>
        <ElTableColumn prop="title" label="标题" min-width="280" show-overflow-tooltip />
        <ElTableColumn label="分类" width="130">
          <template #default="{ row }">{{ news.categoryName(row.categoryId) }}</template>
        </ElTableColumn>
        <ElTableColumn label="状态" width="100">
          <template #default="{ row }">
            <ElTag :type="statusType(row.status)" size="small">
              {{ row.status === 'published' ? '已发布' : '草稿' }}
            </ElTag>
          </template>
        </ElTableColumn>
        <ElTableColumn prop="updatedAt" label="最后编辑" width="120" />
        <ElTableColumn label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <ElButton link type="primary" @click="router.push(`/admin/news/${row.id}/edit`)"> 编辑 </ElButton>
          </template>
        </ElTableColumn>
        <template #empty>
          <ElEmpty description="还没有新闻，先写一篇" />
        </template>
      </ElTable>
    </div>
  </div>
</template>

<style scoped>
.admin-page {
  max-width: 1280px;
}

.admin-page-head,
.admin-panel-head {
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

.admin-page-head p,
.admin-panel-head p {
  margin: 7px 0 0;
  color: #7a8ba3;
  font-size: 12px;
  line-height: 1.7;
}

.stat-row {
  margin-bottom: 18px;
}

.stat-row-extra {
  margin-bottom: 22px;
}

.stat-hint {
  margin: -6px 0 12px;
  color: #91a0b4;
  font-size: 12px;
}

.stat-card {
  border: 1px solid #e8eef7;
  border-radius: 12px;
}

.stat-note {
  display: block;
  margin-top: 10px;
  color: #91a0b4;
  font-size: 11px;
}

.admin-panel {
  padding: 20px;
  background: #fff;
  border: 1px solid #e8eef7;
  border-radius: 12px;
}

.admin-panel-head h2 {
  margin: 0;
  font-size: 17px;
  color: #17263c;
}
</style>
