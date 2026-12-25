<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  ElButton,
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
import type { TableInstance } from 'element-plus'
import { http } from '../../api/client'
import { errorMessage } from '../../lib/errors'

type FeedbackStatus = 'open' | 'resolved' | 'closed'
type FeedbackKind = 'bug' | 'content' | 'suggestion' | 'other'
type StatusFilter = FeedbackStatus | 'all'
type BulkAction = FeedbackStatus | 'delete'
type BulkStatusAction = Exclude<BulkAction, 'delete'>

interface FeedbackItem {
  id: string
  userId: string | null
  kind: FeedbackKind
  content: string
  contact: string | null
  pageUrl: string | null
  status: FeedbackStatus
  adminNote: string | null
  reply: string | null
  repliedAt: string | null
  handledBy: string | null
  createdAt: string
  updatedAt: string
}

interface FeedbackListResponse {
  ok: boolean
  items: FeedbackItem[]
  total: number
  limit: number
  offset: number
}

interface FeedbackUpdateResponse {
  ok: boolean
  item: FeedbackItem
}

interface FeedbackBulkResponse {
  ok: boolean
  action: BulkAction
  updated?: number
  deleted?: number
  missing?: number
}

interface Draft {
  status: FeedbackStatus
  adminNote: string
  reply: string
}

const statusOptions: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'open', label: '待处理' },
  { value: 'resolved', label: '已解决' },
  { value: 'closed', label: '已关闭' },
]

const editableStatuses: Array<{ value: FeedbackStatus; label: string }> = [
  { value: 'open', label: '待处理' },
  { value: 'resolved', label: '已解决' },
  { value: 'closed', label: '已关闭' },
]

const pageSizes = [10, 20, 30, 50]

const kindLabels: Record<FeedbackKind, string> = {
  bug: '功能问题',
  content: '内容纠错',
  suggestion: '功能建议',
  other: '其他',
}

const statusLabels: Record<FeedbackStatus, string> = {
  open: '待处理',
  resolved: '已解决',
  closed: '已关闭',
}

const items = ref<FeedbackItem[]>([])
const total = ref(0)
const statusFilter = ref<StatusFilter>('all')
const pageSize = ref(20)
const page = ref(1)
const loading = ref(false)
const error = ref('')
const drafts = reactive<Record<string, Draft>>({})
const saving = reactive<Record<string, boolean>>({})
const tableRef = ref<TableInstance>()
const selectedRows = ref<FeedbackItem[]>([])
const bulkAction = ref<BulkAction | ''>('')
let requestSeq = 0

const emptyText = computed(() => (error.value ? '加载失败，请点击“刷新”重试' : '当前筛选条件下暂无反馈'))
const selectedIds = computed(() => selectedRows.value.map((row) => row.id))
const hasSelection = computed(() => selectedIds.value.length > 0)
const bulkBusy = computed(() => bulkAction.value !== '')

function asStatus(value: unknown): FeedbackStatus {
  return value === 'resolved' || value === 'closed' ? value : 'open'
}

function asKind(value: unknown): FeedbackKind {
  return value === 'bug' || value === 'content' || value === 'suggestion' ? value : 'other'
}

function normalizeItem(raw: Partial<FeedbackItem> | null | undefined): FeedbackItem {
  return {
    id: String(raw?.id || ''),
    userId: raw?.userId == null ? null : String(raw.userId),
    kind: asKind(raw?.kind),
    content: String(raw?.content || ''),
    contact: raw?.contact == null ? null : String(raw.contact),
    pageUrl: raw?.pageUrl == null ? null : String(raw.pageUrl),
    status: asStatus(raw?.status),
    adminNote: raw?.adminNote == null ? null : String(raw.adminNote),
    reply: raw?.reply == null ? null : String(raw.reply),
    repliedAt: raw?.repliedAt == null || raw.repliedAt === '' ? null : String(raw.repliedAt),
    handledBy: raw?.handledBy == null ? null : String(raw.handledBy),
    createdAt: String(raw?.createdAt || ''),
    updatedAt: String(raw?.updatedAt || ''),
  }
}

function kindLabel(kind: FeedbackKind): string {
  return kindLabels[kind] || '其他'
}

function kindTagType(kind: FeedbackKind): 'danger' | 'warning' | 'success' | 'info' {
  return kind === 'bug'
    ? 'danger'
    : kind === 'content'
      ? 'warning'
      : kind === 'suggestion'
        ? 'success'
        : 'info'
}

function statusLabel(status: FeedbackStatus): string {
  return statusLabels[status] || '待处理'
}

function statusTagType(status: FeedbackStatus): 'warning' | 'success' | 'info' {
  return status === 'resolved' ? 'success' : status === 'closed' ? 'info' : 'warning'
}

function pad2(value: number): string {
  return value < 10 ? '0' + value : String(value)
}

/** 服务端时间为 UTC 文本（YYYY-MM-DD HH:mm:ss），按浏览器本地时区展示。 */
function formatTime(value: string): string {
  if (!value) return '—'
  const hasZone = /[zZ]$|[+-]\d\d:?\d\d$/.test(value)
  const date = new Date(hasZone ? value : value.replace(' ', 'T') + 'Z')
  if (Number.isNaN(date.getTime())) return value
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function repliedAtText(value: string | null): string {
  if (!value) return '—'
  return `${formatTime(value)}（UTC：${value}）`
}

function isInternalPath(value: string | null): boolean {
  return Boolean(value && value.startsWith('/') && !value.startsWith('//'))
}

function rebuildDrafts(): void {
  for (const key of Object.keys(drafts)) delete drafts[key]
  for (const item of items.value) {
    drafts[item.id] = { status: item.status, adminNote: item.adminNote || '', reply: item.reply || '' }
  }
}

function syncDraft(item: FeedbackItem): void {
  drafts[item.id] = { status: item.status, adminNote: item.adminNote || '', reply: item.reply || '' }
}

function isDirty(item: FeedbackItem): boolean {
  const draft = drafts[item.id]
  if (!draft) return false
  return (
    draft.status !== item.status ||
    draft.adminNote.trim() !== (item.adminNote || '') ||
    draft.reply.trim() !== (item.reply || '')
  )
}

async function load(): Promise<void> {
  const seq = ++requestSeq
  // 列表重新加载后行对象会被替换，清空多选，避免批量操作命中过期选择。
  tableRef.value?.clearSelection()
  selectedRows.value = []
  loading.value = true
  error.value = ''
  try {
    const { data } = await http.get<FeedbackListResponse>('/feedback/admin', {
      params: {
        status: statusFilter.value,
        limit: pageSize.value,
        offset: (page.value - 1) * pageSize.value,
      },
    })
    if (seq !== requestSeq) return
    const list = Array.isArray(data?.items) ? data.items.map((item) => normalizeItem(item)) : []
    const nextTotal = Math.max(0, Number(data?.total) || 0)
    const maxPage = Math.max(1, Math.ceil(nextTotal / pageSize.value))
    // 当前页被删空或越界时，回到最后一页再取一次。
    if (!list.length && nextTotal > 0 && page.value > maxPage) {
      page.value = maxPage
      loading.value = false
      await load()
      return
    }
    items.value = list
    total.value = nextTotal
    rebuildDrafts()
  } catch (err) {
    if (seq !== requestSeq) return
    items.value = []
    total.value = 0
    rebuildDrafts()
    error.value = errorMessage(err, '反馈列表加载失败，请稍后重试')
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function refresh(): void {
  void load()
}

function changePage(value: number): void {
  if (value === page.value) return
  page.value = value
  void load()
}

watch(statusFilter, () => {
  page.value = 1
  void load()
})

watch(pageSize, () => {
  page.value = 1
  void load()
})

async function save(row: FeedbackItem): Promise<void> {
  const draft = drafts[row.id]
  if (!draft || saving[row.id]) return
  const note = draft.adminNote.trim()
  const reply = draft.reply.trim()
  if (note.length > 1000) {
    ElMessage.warning('处理备注不能超过 1000 个字符')
    return
  }
  if (reply.length > 1000) {
    ElMessage.warning('回复内容不能超过 1000 个字符')
    return
  }
  saving[row.id] = true
  try {
    const { data } = await http.patch<FeedbackUpdateResponse>(
      `/feedback/admin/${encodeURIComponent(row.id)}`,
      // 空回复显式发送 null，后端会同时清空 reply 与 replied_at。
      { status: draft.status, adminNote: note, reply: reply || null },
    )
    const saved = data?.item ? normalizeItem(data.item) : null
    if (saved) {
      const index = items.value.findIndex((item) => item.id === row.id)
      if (index >= 0) items.value[index] = saved
      selectedRows.value = selectedRows.value.map((item) => (item.id === row.id ? saved : item))
      syncDraft(saved)
    } else {
      syncDraft(row)
    }
    ElMessage.success('已保存处理结果')
    // 按状态筛选时，处理后的反馈可能不再属于当前列表，重新拉取保证筛选准确。
    if (statusFilter.value !== 'all' && draft.status !== statusFilter.value) {
      await load()
    }
  } catch (err) {
    ElMessage.error(errorMessage(err, '保存失败，请稍后重试'))
  } finally {
    saving[row.id] = false
  }
}

function onSelectionChange(rows: FeedbackItem[]): void {
  selectedRows.value = Array.isArray(rows) ? rows : []
}

async function runBulk(action: BulkAction, ids: string[]): Promise<void> {
  if (bulkAction.value || !ids.length) return
  bulkAction.value = action
  try {
    const { data } = await http.post<FeedbackBulkResponse>('/feedback/admin/bulk', { ids, action })
    if (action === 'delete') {
      const deleted = Math.max(0, Number(data?.deleted) || 0)
      ElMessage.success(deleted > 0 ? `已删除 ${deleted} 条反馈` : '没有可删除的反馈（可能已被删除）')
    } else {
      const updated = Math.max(0, Number(data?.updated) || 0)
      const done =
        action === 'resolved'
          ? `已将 ${updated} 条反馈标记为已解决`
          : action === 'closed'
            ? `已关闭 ${updated} 条反馈`
            : `已重新打开 ${updated} 条反馈`
      ElMessage.success(updated > 0 ? done : '没有可更新的反馈（可能已被删除）')
    }
    await load()
  } catch (err) {
    ElMessage.error(errorMessage(err, '批量操作失败，请稍后重试'))
  } finally {
    bulkAction.value = ''
  }
}

async function bulkSetStatus(action: BulkStatusAction): Promise<void> {
  const ids = selectedIds.value.slice()
  if (!ids.length || bulkAction.value) return
  await runBulk(action, ids)
}

async function bulkRemove(): Promise<void> {
  const ids = selectedIds.value.slice()
  if (!ids.length || bulkAction.value) return
  try {
    await ElMessageBox.confirm(`确定删除选中的 ${ids.length} 条反馈吗？删除后不可恢复。`, '批量删除反馈', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  await runBulk('delete', ids)
}

async function remove(row: FeedbackItem): Promise<void> {
  if (saving[row.id]) return
  try {
    await ElMessageBox.confirm(`确定删除这条「${kindLabel(row.kind)}」反馈吗？删除后不可恢复。`, '删除反馈', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  saving[row.id] = true
  try {
    await http.delete(`/feedback/admin/${encodeURIComponent(row.id)}`)
    ElMessage.success('反馈已删除')
    if (items.value.length === 1 && page.value > 1) page.value -= 1
    await load()
  } catch (err) {
    ElMessage.error(errorMessage(err, '删除失败，请稍后重试'))
  } finally {
    saving[row.id] = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="admin-feedback">
    <div class="fb-head">
      <div>
        <h1>意见反馈</h1>
        <p>
          查看用户提交的功能问题、内容纠错与建议；可筛选、勾选多条批量处理、填写内部处理备注、回复用户、更新状态或删除反馈。
        </p>
      </div>
      <ElButton :loading="loading" @click="refresh">刷新</ElButton>
    </div>

    <div class="fb-card">
      <div class="fb-filters">
        <ElSelect v-model="statusFilter" class="fb-filter-status" aria-label="状态筛选">
          <ElOption v-for="item in statusOptions" :key="item.value" :label="item.label" :value="item.value" />
        </ElSelect>
        <span class="fb-page-size">
          <span>每页</span>
          <ElSelect v-model="pageSize" style="width: 88px" aria-label="每页条数">
            <ElOption v-for="size in pageSizes" :key="size" :label="`${size} 条`" :value="size" />
          </ElSelect>
        </span>
        <span class="fb-count-total">共 {{ total }} 条</span>
      </div>

      <div class="fb-bulk" role="group" aria-label="批量操作">
        <span class="fb-bulk-info">
          已选 <strong>{{ selectedIds.length }}</strong> 条
          <span v-if="hasSelection" class="fb-bulk-scope">（仅当前页）</span>
        </span>
        <div class="fb-bulk-actions">
          <ElButton
            size="small"
            type="success"
            plain
            :loading="bulkAction === 'resolved'"
            :disabled="!hasSelection || bulkBusy"
            @click="bulkSetStatus('resolved')"
          >
            批量标记已解决
          </ElButton>
          <ElButton
            size="small"
            type="info"
            plain
            :loading="bulkAction === 'closed'"
            :disabled="!hasSelection || bulkBusy"
            @click="bulkSetStatus('closed')"
          >
            批量关闭
          </ElButton>
          <ElButton
            size="small"
            type="primary"
            plain
            :loading="bulkAction === 'open'"
            :disabled="!hasSelection || bulkBusy"
            @click="bulkSetStatus('open')"
          >
            重新打开
          </ElButton>
          <ElButton
            size="small"
            type="danger"
            plain
            :loading="bulkAction === 'delete'"
            :disabled="!hasSelection || bulkBusy"
            @click="bulkRemove"
          >
            批量删除
          </ElButton>
        </div>
      </div>

      <p class="fb-hint">
        「内部处理备注」仅管理员可见，不会通知用户；「回复用户」保存后会通过通知中心提醒用户（已开启邮件通知时同步发送邮件）。
      </p>

      <div v-if="error" class="fb-error" role="alert">
        <span>{{ error }}</span>
        <ElButton size="small" @click="refresh">重试</ElButton>
      </div>

      <ElTable
        ref="tableRef"
        v-loading="loading"
        :data="items"
        row-key="id"
        stripe
        style="width: 100%"
        @selection-change="onSelectionChange"
      >
        <ElTableColumn type="expand" width="40">
          <template #default="{ row }">
            <div class="fb-detail">
              <div>
                <span class="fb-detail-label">完整内容</span>
                <p class="fb-detail-content">{{ row.content }}</p>
              </div>
              <div>
                <span class="fb-detail-label">回复用户</span>
                <p v-if="row.reply" class="fb-detail-reply">{{ row.reply }}</p>
                <p v-else class="fb-detail-reply is-empty">尚未回复用户</p>
              </div>
              <dl class="fb-detail-grid">
                <div>
                  <dt>反馈编号</dt>
                  <dd>
                    <code>{{ row.id }}</code>
                  </dd>
                </div>
                <div>
                  <dt>提交用户</dt>
                  <dd>{{ row.userId || '匿名访客' }}</dd>
                </div>
                <div>
                  <dt>联系方式</dt>
                  <dd>{{ row.contact || '未填写' }}</dd>
                </div>
                <div>
                  <dt>页面地址</dt>
                  <dd>
                    <RouterLink
                      v-if="isInternalPath(row.pageUrl)"
                      :to="row.pageUrl || '/home'"
                      target="_blank"
                    >
                      {{ row.pageUrl }}
                    </RouterLink>
                    <span v-else>{{ row.pageUrl || '未提供' }}</span>
                  </dd>
                </div>
                <div>
                  <dt>最近处理人</dt>
                  <dd>{{ row.handledBy || '—' }}</dd>
                </div>
                <div>
                  <dt>回复时间</dt>
                  <dd>{{ repliedAtText(row.repliedAt) }}</dd>
                </div>
                <div>
                  <dt>最后更新</dt>
                  <dd>
                    {{ formatTime(row.updatedAt) }}
                    <span v-if="row.updatedAt">（UTC：{{ row.updatedAt }}）</span>
                  </dd>
                </div>
              </dl>
            </div>
          </template>
        </ElTableColumn>

        <ElTableColumn type="selection" width="44" />
        <ElTableColumn label="时间" width="150">
          <template #default="{ row }">
            <span class="fb-time" :title="row.createdAt ? `UTC：${row.createdAt}` : undefined">
              {{ formatTime(row.createdAt) }}
            </span>
          </template>
        </ElTableColumn>
        <ElTableColumn label="类型" width="98">
          <template #default="{ row }">
            <ElTag :type="kindTagType(row.kind)" effect="plain" size="small">
              {{ kindLabel(row.kind) }}
            </ElTag>
          </template>
        </ElTableColumn>
        <ElTableColumn label="内容" min-width="220">
          <template #default="{ row }">
            <div class="fb-content" :title="row.content">{{ row.content }}</div>
          </template>
        </ElTableColumn>
        <ElTableColumn label="联系方式" width="140">
          <template #default="{ row }">
            <span class="fb-ellipsis" :title="row.contact || undefined">{{ row.contact || '—' }}</span>
          </template>
        </ElTableColumn>
        <ElTableColumn label="页面" width="150">
          <template #default="{ row }">
            <span class="fb-ellipsis" :title="row.pageUrl || undefined">{{ row.pageUrl || '—' }}</span>
          </template>
        </ElTableColumn>
        <ElTableColumn label="状态" width="88">
          <template #default="{ row }">
            <ElTag :type="statusTagType(row.status)" size="small">
              {{ statusLabel(row.status) }}
            </ElTag>
          </template>
        </ElTableColumn>
        <ElTableColumn label="内部处理备注" width="160">
          <template #default="{ row }">
            <span class="fb-note-preview" :title="row.adminNote || undefined">
              {{ row.adminNote || '—' }}
            </span>
          </template>
        </ElTableColumn>
        <ElTableColumn label="回复用户" width="180">
          <template #default="{ row }">
            <div v-if="row.reply" class="fb-reply-cell">
              <span class="fb-reply-text" :title="row.reply">{{ row.reply }}</span>
              <span v-if="row.repliedAt" class="fb-reply-time" :title="`UTC：${row.repliedAt}`">
                {{ formatTime(row.repliedAt) }}
              </span>
            </div>
            <span v-else class="fb-reply-empty">未回复</span>
          </template>
        </ElTableColumn>
        <ElTableColumn label="处理" width="296" fixed="right">
          <template #default="{ row }">
            <div class="fb-edit">
              <div class="fb-edit-row">
                <ElSelect
                  v-model="drafts[row.id].status"
                  size="small"
                  class="fb-edit-status"
                  :disabled="Boolean(saving[row.id])"
                >
                  <ElOption
                    v-for="item in editableStatuses"
                    :key="item.value"
                    :label="item.label"
                    :value="item.value"
                  />
                </ElSelect>
                <ElButton
                  size="small"
                  :type="isDirty(row as FeedbackItem) ? 'primary' : 'default'"
                  :loading="Boolean(saving[row.id])"
                  :disabled="Boolean(saving[row.id])"
                  @click="save(row as FeedbackItem)"
                >
                  保存
                </ElButton>
                <ElButton
                  size="small"
                  type="danger"
                  text
                  :disabled="Boolean(saving[row.id])"
                  @click="remove(row as FeedbackItem)"
                >
                  删除
                </ElButton>
              </div>
              <span class="fb-edit-label">内部处理备注</span>
              <ElInput
                v-model="drafts[row.id].adminNote"
                type="textarea"
                size="small"
                :autosize="{ minRows: 1, maxRows: 3 }"
                maxlength="1000"
                show-word-limit
                aria-label="内部处理备注"
                placeholder="内部处理备注（仅管理员可见，不会通知用户，最多 1000 字）"
                :disabled="Boolean(saving[row.id])"
              />
              <span class="fb-edit-label">
                回复用户
                <span class="fb-edit-label-tip">保存后通知用户</span>
              </span>
              <ElInput
                v-model="drafts[row.id].reply"
                type="textarea"
                size="small"
                :autosize="{ minRows: 2, maxRows: 4 }"
                maxlength="1000"
                show-word-limit
                aria-label="回复用户"
                placeholder="回复用户（最多 1000 字；清空并保存可撤回回复）"
                :disabled="Boolean(saving[row.id])"
              />
            </div>
          </template>
        </ElTableColumn>
        <template #empty>
          <ElEmpty :description="emptyText" />
        </template>
      </ElTable>

      <div class="fb-foot">
        <ElPagination
          v-if="total > 0"
          background
          layout="total, prev, pager, next"
          prev-text="上一页"
          next-text="下一页"
          :current-page="page"
          :page-size="pageSize"
          :total="total"
          @current-change="changePage"
        />
        <span v-else class="fb-foot-empty">共 0 条</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.admin-feedback {
  display: grid;
  gap: 18px;
  max-width: 1320px;
}

.fb-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.fb-head h1 {
  margin: 0 0 6px;
  color: #17263c;
  font-size: 24px;
  letter-spacing: -0.3px;
}

.fb-head p {
  margin: 0;
  color: #7a8ba3;
  font-size: 13px;
  line-height: 1.7;
}

.fb-card {
  min-width: 0;
  padding: 14px 14px 16px;
  border: 1px solid #e6edf6;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 12px 34px -24px rgba(23, 48, 79, 0.28);
  overflow: hidden;
}

.fb-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.fb-filter-status {
  width: 140px;
}

.fb-page-size {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: #7a8ba3;
  font-size: 12.5px;
  white-space: nowrap;
}

.fb-count-total {
  margin-left: auto;
  color: #8c9bb0;
  font-size: 12px;
}

.fb-bulk {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin-bottom: 10px;
  padding: 9px 12px;
  border: 1px solid #e6edf6;
  border-radius: 10px;
  background: #f7fafd;
}

.fb-bulk-info {
  color: #5f728b;
  font-size: 12.5px;
  white-space: nowrap;
}

.fb-bulk-info strong {
  color: #245786;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.fb-bulk-scope {
  color: #8c9bb0;
  font-size: 11.5px;
}

.fb-bulk-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.fb-bulk-actions :deep(.el-button) {
  margin-left: 0;
}

.fb-hint {
  margin: 0 0 12px;
  color: #7a8ba3;
  font-size: 12px;
  line-height: 1.65;
}

.fb-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border: 1px solid rgba(180, 60, 40, 0.24);
  border-radius: 10px;
  background: rgba(251, 233, 227, 0.72);
  color: #a33a24;
  font-size: 12.5px;
  line-height: 1.6;
}

.fb-time {
  color: #5f728b;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.fb-content {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  color: #2b3a50;
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.fb-ellipsis {
  display: block;
  overflow: hidden;
  color: #5f728b;
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fb-note-preview {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  color: #5f728b;
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.fb-reply-cell {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.fb-reply-text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  color: #2b3a50;
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.fb-reply-time {
  color: #8c9bb0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.fb-reply-empty {
  color: #a3b1c4;
  font-size: 12px;
}

.fb-edit {
  display: grid;
  gap: 6px;
  padding: 2px 0;
}

.fb-edit-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.fb-edit-status {
  flex: 0 0 auto;
  width: 96px;
}

.fb-edit-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: #7a8ba3;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.5;
}

.fb-edit-label-tip {
  color: #a3b1c4;
  font-weight: 400;
}

.fb-edit :deep(.el-button) {
  margin-left: 0;
  padding: 5px 8px;
}

.fb-edit :deep(.el-textarea__inner) {
  font-size: 12px;
  line-height: 1.55;
}

.fb-detail {
  display: grid;
  gap: 12px;
  padding: 4px 14px 8px 10px;
}

.fb-detail-label {
  display: block;
  margin-bottom: 5px;
  color: #8c9bb0;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1px;
}

.fb-detail-content {
  margin: 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: #f7fafd;
  color: #2b3a50;
  font-size: 13px;
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.fb-detail-reply {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid #dbe8f6;
  border-radius: 10px;
  background: #f5f9fe;
  color: #2b3a50;
  font-size: 13px;
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.fb-detail-reply.is-empty {
  border-color: #e9eff6;
  background: #f7fafd;
  color: #9aabbf;
}

.fb-detail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px 18px;
  margin: 0;
}

.fb-detail-grid dt {
  color: #8c9bb0;
  font-size: 11px;
  font-weight: 700;
}

.fb-detail-grid dd {
  margin: 2px 0 0;
  color: #40536d;
  font-size: 12.5px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.fb-detail-grid code {
  padding: 1px 5px;
  border-radius: 4px;
  background: #eef3f9;
  color: #245786;
  font-size: 11.5px;
}

.fb-detail-grid a {
  color: #245786;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.fb-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-top: 16px;
}

.fb-foot-empty {
  color: #8c9bb0;
  font-size: 12px;
}

@media (max-width: 720px) {
  .fb-head {
    align-items: flex-start;
  }

  .fb-count-total {
    margin-left: 0;
  }

  .fb-bulk {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
