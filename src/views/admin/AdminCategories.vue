<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { ElButton, ElCard, ElDialog, ElEmpty, ElInput, ElMessage } from 'element-plus'
import CategoryTreeNode from '../../components/admin/CategoryTreeNode.vue'
import { useNewsStore } from '../../stores/news'
import { errorMessage } from '../../lib/errors'
import type { NewsCategory } from '../../api/types'

const news = useNewsStore()
const { categories, categoryCounts, loading } = storeToRefs(news)

const dialogVisible = ref(false)
const target = ref<NewsCategory | null>(null)
const name = ref('')
const saving = ref(false)

onMounted(async () => {
  // 分类计数需要完整新闻集合；统计接口上线前临时全量拉取。
  await Promise.all([news.fetchCategories(), news.fetchList({ status: 'all', pageSize: 9999 })])
})

const flatCount = computed(() => {
  const walk = (nodes: NewsCategory[]): number =>
    nodes.reduce((total, node) => total + 1 + walk(node.children || []), 0)
  return walk(categories.value)
})

function openRoot() {
  target.value = null
  name.value = ''
  dialogVisible.value = true
}

function openChild(node: NewsCategory) {
  target.value = node
  name.value = ''
  dialogVisible.value = true
}

async function submit() {
  if (!name.value.trim() || saving.value) return
  saving.value = true
  try {
    await news.addCategory(name.value.trim(), target.value?.id)
    ElMessage.success('分类已创建')
    dialogVisible.value = false
  } catch (err) {
    ElMessage.error(errorMessage(err, '创建失败'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="admin-page">
    <div class="admin-page-head">
      <div>
        <h1>分类管理</h1>
        <p>可无限层级扩展；树节点由递归组件 CategoryTreeNode 渲染。</p>
      </div>
      <ElButton type="primary" @click="openRoot">新建一级分类</ElButton>
    </div>

    <ElCard shadow="never" class="category-card">
      <div class="category-head">
        <div>
          <h2>新闻分类树</h2>
          <p>{{ categories.length }} 个一级分类 · 共 {{ flatCount }} 个节点</p>
        </div>
        <span class="category-tip">点击“子分类”继续向下扩展</span>
      </div>

      <div v-loading="loading" class="category-tree">
        <CategoryTreeNode
          v-for="node in categories"
          :key="node.id"
          :node="node"
          :counts="categoryCounts"
          @add-child="openChild"
        />
        <ElEmpty v-if="!categories.length" description="还没有分类，先建一个一级分类" />
      </div>
    </ElCard>

    <ElDialog
      v-model="dialogVisible"
      :title="target ? `在「${target.name}」下新建子分类` : '新建一级分类'"
      width="420px"
    >
      <ElInput v-model="name" maxlength="30" show-word-limit placeholder="分类名称" @keyup.enter="submit" />
      <template #footer>
        <ElButton @click="dialogVisible = false">取消</ElButton>
        <ElButton type="primary" :loading="saving" @click="submit">创建</ElButton>
      </template>
    </ElDialog>
  </div>
</template>

<style scoped>
.admin-page {
  max-width: 1100px;
}

.admin-page-head,
.category-head {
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
.category-head p {
  margin: 7px 0 0;
  color: #7a8ba3;
  font-size: 12px;
  line-height: 1.7;
}

.category-card {
  border: 1px solid #e8eef7;
  border-radius: 12px;
}

.category-head {
  margin-bottom: 14px;
}

.category-head h2 {
  margin: 0;
  font-size: 17px;
  color: #17263c;
}

.category-tip {
  color: #99a8bb;
  font-size: 11px;
}

.category-tree {
  min-height: 120px;
}
</style>
