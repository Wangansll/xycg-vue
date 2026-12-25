<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  ElAlert,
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
import { http } from '../../api/client'
import { errorMessage } from '../../lib/errors'

type CommentStatus = 'pending' | 'approved' | 'rejected'
type StatusFilter = 'all' | CommentStatus

interface AdminCommentItem {
  id: string
  newsId: string
  newsTitle: string
  parentId: string | null
  /** 仅后台列表返回：评论来自登录用户时为其 user_id；匿名评论为 null。UI 只用来展示“注册用户”标签。 */
  userId?: string | null
  author: string
  content: string
  status: CommentStatus
  createdAt: string
  deletedAt: string | null
}

interface AdminCommentListResponse {
  ok: boolean
  items: AdminCommentItem[]
  total: number
  limit: number
  offset: number
}

type BulkCommentAction = CommentStatus | 'delete'

interface BulkCommentResponse {
  ok: boolean
  action: BulkCommentAction
  updated?: number
  deleted?: number
}

const BULK_ACTION_VERBS: Record<BulkCommentAction, string> = {
  approved: '通过',
  rejected: '驳回',
  pending: '设为待审核',
  delete: '删除',
}

const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'pending', label: '待审核' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已拒绝' },
]

const STATUS_META: Record<
  CommentStatus,
  { label: string; confirmText: string; effect: string; done: string; tag: 'success' | 'warning' | 'danger' }
> = {
  pending: {
    label: '待审核',
    confirmText: '设为待审核',
    effect: '设为待审核后，前台将不再展示该评论',
    done: '评论已置为待审核，前台暂不展示',
    tag: 'warning',
  },
  approved: {
    label: '已通过',
    confirmText: '通过',
    effect: '通过后，该评论将在前台展示',
    done: '评论已通过，前台可见',
    tag: 'success',
  },
  rejected: {
    label: '已拒绝',
    confirmText: '拒绝',
    effect: '拒绝后，该评论将不在前台展示',
    done: '评论已拒绝，前台不再展示',
    tag: 'danger',
  },
}

const items = ref<AdminCommentItem[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const statusFilter = ref<StatusFilter>('all')
const newsIdFilter = ref('')
const loading = ref(false)
const loadError = ref('')
const busyId = ref('')
const selectedIds = ref<string[]>([])
const bulkBusy = ref(false)
const bulkPendingAction = ref<BulkCommentAction | ''>('')
const expandedIds = ref<Set<string>>(new Set())
// 请求序号：筛选/翻页/操作刷新可能重叠，只采用最后一次请求的结果，避免旧响应覆盖新列表。
let loadSeq = 0

const hasActiveFilter = computed(() => statusFilter.value !== 'all' || newsIdFilter.value.trim() !== '')
const selectedCount = computed(() => selectedIds.value.length)
// 批量操作与单条操作互斥：单条处理中或批量处理中都不允许再发起批量操作。
const bulkDisabled = computed(() => selectedCount.value === 0 || bulkBusy.value || busyId.value !== '')

const rangeText = computed(() => {
  if (!total.value) return ''
  const start = (page.value - 1) * pageSize.value + 1
  const end = Math.min(total.value, page.value * pageSize.value)
  return `第 ${start}-${end} 条，共 ${total.value} 条`
})

async function load(): Promise<void> {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ''
  // 列表重新加载后勾选状态一律清空，避免对已处理/已消失的评论再次执行批量操作。
  selectedIds.value = []
  try {
    const params: { status: StatusFilter; limit: number; offset: number; newsId?: string } = {
      status: statusFilter.value,
      limit: pageSize.value,
      offset: (page.value - 1) * pageSize.value,
    }
    const newsId = newsIdFilter.value.trim()
    if (newsId) params.newsId = newsId
    const { data } = await http.get<AdminCommentListResponse>('/news/admin/comments', { params })
    if (seq !== loadSeq) return
    if (!data || !Array.isArray(data.items)) throw new Error('评论列表返回格式异常')
    items.value = data.items
    total.value = Math.max(0, Number(data.total) || 0)
  } catch (err) {
    if (seq !== loadSeq) return
    items.value = []
    total.value = 0
    loadError.value = errorMessage(err, '评论列表加载失败，请稍后重试')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function reloadFromFirstPage(): void {
  page.value = 1
  expandedIds.value = new Set()
  void load()
}

function onStatusChange(): void {
  reloadFromFirstPage()
}

function onNewsIdClear(): void {
  reloadFromFirstPage()
}

function onPageChange(value: number): void {
  if (value === page.value) return
  page.value = value
  void load()
}

function onPageSizeChange(value: number): void {
  if (value === pageSize.value) return
  pageSize.value = value
  page.value = 1
  void load()
}

function statusLabel(status: CommentStatus): string {
  return STATUS_META[status] ? STATUS_META[status].label : status
}

function statusTag(status: CommentStatus): 'success' | 'warning' | 'danger' {
  return STATUS_META[status] ? STATUS_META[status].tag : 'warning'
}

function isLongContent(content: string): boolean {
  return content.length > 80 || content.split('\n').length > 2
}

function toggleExpand(id: string): void {
  const next = new Set(expandedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedIds.value = next
}

function onSelectionChange(rows: unknown[]): void {
  selectedIds.value = Array.isArray(rows) ? rows.map((row) => String((row as AdminCommentItem).id)) : []
}

async function refreshAfterChange(): Promise<void> {
  // 当前页只剩这一条且不是第一页时，删除/移出筛选后回退到上一页，避免停在空页。
  if (items.value.length === 1 && page.value > 1) page.value -= 1
  await load()
}

async function refreshAfterBulk(): Promise<void> {
  await load()
  // 批量操作可能让当前页（尤其是最后一页）全部移出筛选：回退到仍有数据的最后一页。
  if (!loadError.value && !items.value.length && page.value > 1) {
    const lastPage = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (lastPage < page.value) {
      page.value = lastPage
      await load()
    }
  }
}

async function changeStatus(row: AdminCommentItem, next: CommentStatus): Promise<void> {
  const meta = STATUS_META[next]
  try {
    await ElMessageBox.confirm(
      `确定${meta.confirmText}「${row.author}」的这条评论吗？${meta.effect}。`,
      `${meta.confirmText}评论`,
      { type: 'warning', confirmButtonText: meta.confirmText, cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  if (busyId.value || bulkBusy.value) return
  busyId.value = row.id
  try {
    const { data } = await http.patch<{ ok: boolean; item: { id: string; status: CommentStatus } }>(
      `/news/admin/comments/${encodeURIComponent(row.id)}`,
      { status: next },
    )
    if (!data || data.ok !== true) throw new Error('审核结果返回异常')
    ElMessage.success(meta.done)
    await refreshAfterChange()
  } catch (err) {
    ElMessage.error(errorMessage(err, '评论状态更新失败，请稍后重试'))
  } finally {
    busyId.value = ''
  }
}

async function removeComment(row: AdminCommentItem): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `确定删除「${row.author}」的这条评论吗？删除后前台和后台列表都不再展示（软删除，数据库保留记录）。`,
      '删除评论',
      { type: 'error', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  if (busyId.value || bulkBusy.value) return
  busyId.value = row.id
  try {
    await http.delete(`/news/admin/comments/${encodeURIComponent(row.id)}`)
    ElMessage.success('评论已删除')
    await refreshAfterChange()
  } catch (err) {
    ElMessage.error(errorMessage(err, '删除失败，请稍后重试'))
  } finally {
    busyId.value = ''
  }
}

async function bulkAction(action: BulkCommentAction): Promise<void> {
  if (bulkBusy.value || busyId.value) return
  const ids = [...selectedIds.value]
  if (!ids.length) return
  if (action === 'delete') {
    try {
      await ElMessageBox.confirm(
        `确定批量删除选中的 ${ids.length} 条评论吗？删除后前台和后台列表都不再展示（软删除，数据库保留记录），审核通知不会发送。`,
        '批量删除评论',
        { type: 'error', confirmButtonText: '删除', cancelButtonText: '取消' },
      )
    } catch {
      return
    }
  }
  if (bulkBusy.value || busyId.value) return
  bulkBusy.value = true
  bulkPendingAction.value = action
  try {
    const { data } = await http.post<BulkCommentResponse>('/news/admin/comments/bulk', {
      ids,
      action,
    })
    if (!data || data.ok !== true || data.action !== action) throw new Error('批量处理结果返回异常')
    const count = action === 'delete' ? Number(data.deleted) || 0 : Number(data.updated) || 0
    if (count > 0) {
      ElMessage.success(`已批量${BULK_ACTION_VERBS[action]} ${count} 条评论`)
    } else {
      ElMessage.success('所选评论状态未变化或已不存在')
    }
    await refreshAfterBulk()
  } catch (err) {
    ElMessage.error(errorMessage(err, '批量处理失败，请稍后重试'))
  } finally {
    bulkBusy.value = false
    bulkPendingAction.value = ''
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="admin-comments">
    <div class="comments-head">
      <div>
        <h1>评论审核</h1>
        <p>
          审核新闻评论：通过后前台可见，拒绝后前台隐藏，删除为软删除。公开评论接口只返回已通过且未删除的评论。
        </p>
      </div>
      <div class="comments-tools">
        <ElButton :loading="loading" @click="reloadFromFirstPage">刷新</ElButton>
      </div>
    </div>

    <ElCard shadow="never" class="comments-card">
      <div class="comments-filters">
        <ElSelect
          v-model="statusFilter"
          class="filter-status"
          aria-label="按审核状态筛选"
          @change="onStatusChange"
        >
          <ElOption
            v-for="option in STATUS_FILTERS"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </ElSelect>
        <ElInput
          v-model="newsIdFilter"
          class="filter-news"
          clearable
          placeholder="按新闻 ID 筛选"
          @keyup.enter="reloadFromFirstPage"
          @clear="onNewsIdClear"
        />
        <ElButton type="primary" plain @click="reloadFromFirstPage">查询</ElButton>
        <span v-if="total > 0" class="comments-count">{{ rangeText }}</span>
      </div>

      <ElAlert
        v-if="loadError"
        class="comments-error"
        type="error"
        :title="loadError"
        :closable="false"
        show-icon
      >
        <template #default>
          <ElButton size="small" type="danger" plain @click="load">重新加载</ElButton>
        </template>
      </ElAlert>

      <div class="comments-batch" :class="{ 'is-active': selectedCount > 0 }">
        <div class="batch-info">
          <span class="batch-selected"
            >已选 <b>{{ selectedCount }}</b> 条</span
          >
          <span class="batch-hint">
            {{
              selectedCount > 0
                ? '批量操作作用于所选评论；删除为软删除且不发送通知'
                : '勾选下方评论后可批量通过、驳回、设为待审核或删除'
            }}
          </span>
        </div>
        <div class="batch-actions">
          <ElButton
            size="small"
            type="success"
            plain
            :disabled="bulkDisabled"
            :loading="bulkBusy && bulkPendingAction === 'approved'"
            @click="bulkAction('approved')"
          >
            批量通过
          </ElButton>
          <ElButton
            size="small"
            type="warning"
            plain
            :disabled="bulkDisabled"
            :loading="bulkBusy && bulkPendingAction === 'rejected'"
            @click="bulkAction('rejected')"
          >
            批量驳回
          </ElButton>
          <ElButton
            size="small"
            type="info"
            plain
            :disabled="bulkDisabled"
            :loading="bulkBusy && bulkPendingAction === 'pending'"
            @click="bulkAction('pending')"
          >
            设为待审核
          </ElButton>
          <ElButton
            size="small"
            type="danger"
            plain
            :disabled="bulkDisabled"
            :loading="bulkBusy && bulkPendingAction === 'delete'"
            @click="bulkAction('delete')"
          >
            批量删除
          </ElButton>
        </div>
      </div>

      <ElTable
        v-loading="loading"
        :data="items"
        stripe
        row-key="id"
        style="width: 100%"
        @selection-change="onSelectionChange"
      >
        <ElTableColumn type="selection" width="46" align="center" />
        <ElTableColumn label="创建时间" width="170">
          <template #default="{ row }">{{ row.createdAt || '—' }}</template>
        </ElTableColumn>
        <ElTableColumn label="新闻" min-width="200">
          <template #default="{ row }">
            <div class="news-cell">
              <span class="news-title" :class="{ 'is-missing': !row.newsTitle }">
                {{ row.newsTitle || '（无标题或新闻已删除）' }}
              </span>
              <span class="sub-line">新闻 ID：{{ row.newsId || '—' }}</span>
            </div>
          </template>
        </ElTableColumn>
        <ElTableColumn label="作者 / 父评论" width="150">
          <template #default="{ row }">
            <div class="author-cell">
              <span class="author-line">
                <span class="author-name">{{ row.author }}</span>
                <ElTag v-if="row.userId" size="small" type="info" effect="plain" class="author-tag">
                  注册用户
                </ElTag>
              </span>
              <span v-if="row.parentId" class="sub-line">父评论：{{ row.parentId }}</span>
              <span v-else class="sub-line">顶层评论</span>
            </div>
          </template>
        </ElTableColumn>
        <ElTableColumn label="内容" min-width="320">
          <template #default="{ row }">
            <div class="comment-cell">
              <p
                class="comment-text"
                :class="{
                  'is-clamped': isLongContent(row.content) && !expandedIds.has(row.id),
                }"
              >
                {{ row.content }}
              </p>
              <ElButton
                v-if="isLongContent(row.content)"
                link
                type="primary"
                size="small"
                @click="toggleExpand(row.id)"
              >
                {{ expandedIds.has(row.id) ? '收起' : '展开' }}
              </ElButton>
            </div>
          </template>
        </ElTableColumn>
        <ElTableColumn label="状态" width="96">
          <template #default="{ row }">
            <ElTag :type="statusTag(row.status)" size="small" effect="plain">
              {{ statusLabel(row.status) }}
            </ElTag>
          </template>
        </ElTableColumn>
        <ElTableColumn label="操作" width="210" fixed="right">
          <template #default="{ row }">
            <div class="actions">
              <ElButton
                v-if="row.status !== 'approved'"
                size="small"
                type="success"
                plain
                :disabled="busyId === row.id || bulkBusy"
                @click="changeStatus(row as AdminCommentItem, 'approved')"
              >
                通过
              </ElButton>
              <ElButton
                v-if="row.status !== 'rejected'"
                size="small"
                type="warning"
                plain
                :disabled="busyId === row.id || bulkBusy"
                @click="changeStatus(row as AdminCommentItem, 'rejected')"
              >
                拒绝
              </ElButton>
              <ElButton
                size="small"
                type="danger"
                text
                :disabled="busyId === row.id || bulkBusy"
                @click="removeComment(row as AdminCommentItem)"
              >
                删除
              </ElButton>
            </div>
          </template>
        </ElTableColumn>
        <template #empty>
          <ElEmpty
            :description="
              loadError ? '评论加载失败，请重试' : hasActiveFilter ? '当前筛选条件下没有评论' : '暂无评论'
            "
          />
        </template>
      </ElTable>

      <ElPagination
        v-if="total > 0"
        class="comments-pagination"
        background
        layout="sizes, prev, pager, next, jumper"
        :current-page="page"
        :page-size="pageSize"
        :page-sizes="[10, 20, 50, 100]"
        :total="total"
        @size-change="onPageSizeChange"
        @current-change="onPageChange"
      />
    </ElCard>
  </div>
</template>

<style scoped>
.admin-comments {
  display: grid;
  gap: 18px;
  max-width: 1360px;
  min-width: 0;
}

.comments-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
}

.comments-head h1 {
  margin: 0 0 6px;
  color: #17263c;
  font-size: 24px;
  letter-spacing: -0.3px;
}

.comments-head p {
  margin: 0;
  max-width: 720px;
  color: #7a8ba3;
  font-size: 13px;
  line-height: 1.7;
}

.comments-tools {
  display: flex;
  align-items: center;
  gap: 10px;
}

.comments-card {
  border: 1px solid #e6edf6;
  border-radius: 14px;
  box-shadow: 0 12px 34px -24px rgba(23, 48, 79, 0.28);
  /* 表格在卡片内部横向滚动，避免窄屏（移动端）把整页撑宽。 */
  min-width: 0;
}

.comments-card :deep(.el-card__body) {
  padding: 18px 20px 16px;
}

.comments-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
}

.filter-status {
  width: 140px;
}

.filter-news {
  width: 220px;
}

.comments-count {
  margin-left: auto;
  color: #8c9bb0;
  font-size: 12px;
}

.comments-error {
  margin-bottom: 14px;
}

.comments-batch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  margin-bottom: 14px;
  padding: 10px 12px;
  border: 1px solid #e6edf6;
  border-radius: 10px;
  background: #f8fbff;
  transition:
    border-color 0.2s ease,
    background 0.2s ease;
}

.comments-batch.is-active {
  border-color: #c8ddf6;
  background: #f1f7ff;
}

.batch-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-width: 0;
}

.batch-selected {
  color: #33455d;
  font-size: 13px;
  white-space: nowrap;
}

.batch-selected b {
  color: #1f5fa8;
  font-size: 15px;
}

.batch-hint {
  color: #8c9bb0;
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}

.batch-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.batch-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.news-cell,
.author-cell {
  display: grid;
  gap: 4px;
}

.news-title {
  color: #17263c;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  word-break: break-word;
}

.news-title.is-missing {
  color: #99a8bb;
  font-weight: 400;
}

.sub-line {
  color: #8c9bb0;
  font-size: 11px;
  line-height: 1.4;
  word-break: break-all;
}

.author-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.author-name {
  color: #17263c;
  font-size: 13px;
  font-weight: 600;
  word-break: break-word;
}

.author-tag {
  flex: none;
}

.comment-cell {
  display: grid;
  gap: 2px;
  justify-items: start;
}

.comment-text {
  margin: 0;
  color: #33455d;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.comment-text.is-clamped {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
}

.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.comments-pagination {
  justify-content: flex-end;
  flex-wrap: wrap;
  row-gap: 8px;
  margin-top: 16px;
}

@media (max-width: 640px) {
  .comments-head h1 {
    font-size: 21px;
  }

  .comments-card :deep(.el-card__body) {
    padding: 14px 12px 12px;
  }

  .filter-status,
  .filter-news {
    width: 100%;
  }

  .comments-count {
    margin-left: 0;
  }

  .comments-batch {
    align-items: flex-start;
  }

  .batch-actions {
    width: 100%;
  }

  .batch-actions :deep(.el-button) {
    flex: 1 1 calc(50% - 8px);
  }

  .comments-pagination {
    justify-content: center;
  }
}

@media (max-width: 480px) {
  .comments-pagination :deep(.el-pagination__sizes),
  .comments-pagination :deep(.el-pagination__jump) {
    display: none;
  }
}
</style>
