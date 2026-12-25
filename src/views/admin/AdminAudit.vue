<script setup lang="ts">
import { onMounted, ref } from 'vue'
import {
  ElAlert,
  ElButton,
  ElEmpty,
  ElInput,
  ElOption,
  ElPagination,
  ElSelect,
  ElTable,
  ElTableColumn,
  ElTag,
} from 'element-plus'
import { http } from '../../api/client'
import { errorMessage } from '../../lib/errors'

interface AuditLogItem {
  id: number
  actorUserId: string
  actorUsername: string
  action: string
  targetType: string
  targetId: string
  detail: string
  ip: string
  userAgent: string
  createdAt: string
}

interface AuditLogResponse {
  ok: boolean
  items: AuditLogItem[]
  total: number
  limit: number
  offset: number
}

interface AuditFilter {
  limit: number
  offset: number
  action?: string
  actor?: string
}

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100]

const ACTION_OPTIONS = [
  { value: '', label: '全部动作' },
  { value: 'auth.login', label: '登录（成功 / 失败）' },
  { value: 'auth.login.success', label: '登录成功' },
  { value: 'auth.login.failed', label: '登录失败' },
  { value: 'auth.logout', label: '退出登录' },
  { value: 'auth.password.change', label: '修改密码' },
  { value: 'auth.password.reset', label: '邮箱重置密码' },
  { value: 'admin.user', label: '管理员用户操作' },
  { value: 'admin.user.disable', label: '停用用户' },
  { value: 'admin.user.enable', label: '启用用户' },
  { value: 'admin.user.reset_password', label: '管理员重置用户密码' },
  { value: 'admin.user.delete', label: '删除用户' },
  { value: 'admin.feedback.update', label: '反馈：更新处理状态/回复' },
  { value: 'admin.feedback.delete', label: '反馈：删除' },
  { value: 'admin.feedback.bulk', label: '反馈：批量处理状态' },
  { value: 'admin.feedback.bulk-delete', label: '反馈：批量删除' },
  { value: 'admin.comment.approve', label: '评论：通过' },
  { value: 'admin.comment.reject', label: '评论：驳回' },
  { value: 'admin.comment.pending', label: '评论：设为待审核' },
  { value: 'admin.comment.delete', label: '评论：删除' },
  { value: 'admin.comment.bulk_approve', label: '评论：批量通过' },
  { value: 'admin.comment.bulk_reject', label: '评论：批量驳回' },
  { value: 'admin.comment.bulk_pending', label: '评论：批量设为待审核' },
  { value: 'admin.comment.bulk_delete', label: '评论：批量删除' },
]

const ACTION_LABELS: Record<string, string> = {
  'auth.login.success': '登录成功',
  'auth.login.failed': '登录失败',
  'auth.logout': '退出登录',
  'auth.password.change': '修改密码',
  'auth.password.reset': '重置密码',
  'admin.user.disable': '停用用户',
  'admin.user.enable': '启用用户',
  'admin.user.reset_password': '重置密码',
  'admin.user.delete': '删除用户',
  'admin.feedback.update': '更新反馈处理/回复',
  'admin.feedback.delete': '删除反馈',
  'admin.feedback.bulk': '批量处理反馈',
  'admin.feedback.bulk-delete': '批量删除反馈',
  'admin.comment.approve': '通过评论',
  'admin.comment.reject': '驳回评论',
  'admin.comment.pending': '评论设为待审核',
  'admin.comment.delete': '删除评论',
  'admin.comment.bulk_approve': '批量通过评论',
  'admin.comment.bulk_reject': '批量驳回评论',
  'admin.comment.bulk_pending': '批量设为待审核',
  'admin.comment.bulk_delete': '批量删除评论',
}

const logs = ref<AuditLogItem[]>([])
const total = ref(0)
const loading = ref(false)
const errorText = ref('')
const action = ref('')
const actor = ref('')
const pageSize = ref(30)
const page = ref(1)

let requestSeq = 0

function actionLabel(value: string): string {
  return ACTION_LABELS[value] || value || '—'
}

function actionTag(value: string): 'success' | 'warning' | 'danger' | 'info' {
  if (value === 'auth.login.success') return 'success'
  if (value === 'auth.login.failed' || value === 'admin.user.disable' || value === 'admin.user.delete') {
    return 'danger'
  }
  if (
    value === 'admin.feedback.delete' ||
    value === 'admin.feedback.bulk-delete' ||
    value === 'admin.comment.delete' ||
    value === 'admin.comment.bulk_delete' ||
    value === 'admin.comment.reject' ||
    value === 'admin.comment.bulk_reject'
  ) {
    return 'danger'
  }
  if (value === 'admin.comment.approve' || value === 'admin.comment.bulk_approve') return 'success'
  if (value.startsWith('admin.user') || value.startsWith('auth.password')) return 'warning'
  return 'info'
}

function targetText(row: unknown): string {
  const item = row as AuditLogItem
  const type = item.targetType === 'user' ? '用户' : item.targetType
  if (type && item.targetId) return `${type} · ${item.targetId}`
  return type || item.targetId || '—'
}

function pad2(value: number): string {
  return value < 10 ? '0' + value : String(value)
}

/** 后端按 UTC 存库并返回 YYYY-MM-DD HH:mm:ss，这里转成浏览器本地时间展示。 */
function formatTime(value: string): string {
  if (!value) return '—'
  const text = String(value).trim()
  let date: Date
  const matched = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/)
  if (matched) {
    date = new Date(matched[1] + 'T' + matched[2] + 'Z')
  } else {
    date = new Date(text)
  }
  if (Number.isNaN(date.getTime())) return text
  return (
    date.getFullYear() +
    '-' +
    pad2(date.getMonth() + 1) +
    '-' +
    pad2(date.getDate()) +
    ' ' +
    pad2(date.getHours()) +
    ':' +
    pad2(date.getMinutes()) +
    ':' +
    pad2(date.getSeconds())
  )
}

async function load(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  errorText.value = ''
  try {
    const params: AuditFilter = {
      limit: pageSize.value,
      offset: (page.value - 1) * pageSize.value,
    }
    if (action.value) params.action = action.value
    const keyword = actor.value.trim()
    if (keyword) params.actor = keyword
    const { data } = await http.get<AuditLogResponse>('/auth/admin/audit-logs', { params })
    if (seq !== requestSeq) return
    logs.value = Array.isArray(data.items) ? data.items : []
    total.value = Math.max(0, Number(data.total) || 0)
    const maxPage = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (page.value > maxPage) {
      page.value = maxPage
      void load()
    }
  } catch (err) {
    if (seq !== requestSeq) return
    logs.value = []
    total.value = 0
    errorText.value = errorMessage(err, '审计日志加载失败')
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function applyFilters(): void {
  page.value = 1
  void load()
}

function handleSizeChange(): void {
  page.value = 1
  void load()
}

function handlePageChange(next: number): void {
  const target = Math.max(1, Number(next) || 1)
  if (target === page.value) return
  page.value = target
  void load()
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="admin-audit">
    <div class="audit-head">
      <div>
        <h1>操作审计</h1>
        <p>
          只读记录登录、退出、改密与管理员对普通用户的操作；仅保存操作元数据，不含密码、验证码或会话令牌。
        </p>
      </div>
      <div class="audit-tools">
        <ElSelect v-model="action" class="audit-action" placeholder="全部动作" @change="applyFilters">
          <ElOption
            v-for="option in ACTION_OPTIONS"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </ElSelect>
        <ElInput
          v-model="actor"
          class="audit-actor"
          clearable
          placeholder="操作人用户名 / 用户 ID"
          @keyup.enter="applyFilters"
          @clear="applyFilters"
        />
        <ElSelect v-model="pageSize" class="audit-size" @change="handleSizeChange">
          <ElOption v-for="size in PAGE_SIZE_OPTIONS" :key="size" :label="`每页 ${size} 条`" :value="size" />
        </ElSelect>
        <ElButton type="primary" @click="applyFilters">查询</ElButton>
        <ElButton :loading="loading" @click="load">刷新</ElButton>
      </div>
    </div>

    <div class="audit-card">
      <ElAlert
        v-if="errorText"
        :title="errorText"
        type="error"
        :closable="false"
        show-icon
        class="audit-error"
      >
        <ElButton link type="primary" size="small" @click="load">重试</ElButton>
      </ElAlert>

      <ElTable v-loading="loading" :data="logs" row-key="id" style="width: 100%">
        <ElTableColumn label="时间" width="168">
          <template #default="{ row }">
            <span class="audit-time">{{ formatTime(row.createdAt) }}</span>
          </template>
        </ElTableColumn>
        <ElTableColumn label="操作人" min-width="150">
          <template #default="{ row }">
            <div class="audit-actor-cell">
              <span>{{ row.actorUsername || '—' }}</span>
              <small v-if="row.actorUserId">{{ row.actorUserId }}</small>
            </div>
          </template>
        </ElTableColumn>
        <ElTableColumn label="动作" min-width="190">
          <template #default="{ row }">
            <div class="audit-action-cell">
              <ElTag :type="actionTag(row.action)" effect="plain" size="small">
                {{ actionLabel(row.action) }}
              </ElTag>
              <code class="audit-code">{{ row.action }}</code>
            </div>
          </template>
        </ElTableColumn>
        <ElTableColumn label="对象" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">
            <span class="audit-target">{{ targetText(row) }}</span>
          </template>
        </ElTableColumn>
        <ElTableColumn prop="detail" label="详情" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">{{ row.detail || '—' }}</template>
        </ElTableColumn>
        <ElTableColumn prop="ip" label="IP" width="132" show-overflow-tooltip>
          <template #default="{ row }">{{ row.ip || '—' }}</template>
        </ElTableColumn>
        <ElTableColumn prop="userAgent" label="User-Agent" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">{{ row.userAgent || '—' }}</template>
        </ElTableColumn>
        <template #empty>
          <ElEmpty
            :description="errorText ? '加载失败，请稍后重试' : '暂无符合条件的审计日志'"
            :image-size="72"
          />
        </template>
      </ElTable>

      <div class="audit-foot">
        <span class="audit-total">共 {{ total }} 条记录</span>
        <ElPagination
          v-if="total > pageSize"
          :current-page="page"
          :page-size="pageSize"
          :total="total"
          layout="prev, pager, next"
          :disabled="loading"
          @current-change="handlePageChange"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.admin-audit {
  display: grid;
  gap: 18px;
}

.audit-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
}

.audit-head h1 {
  margin: 0 0 6px;
  color: #17263c;
  font-size: 24px;
  letter-spacing: -0.3px;
}

.audit-head p {
  max-width: 620px;
  margin: 0;
  color: #7a8ba3;
  font-size: 13px;
  line-height: 1.7;
}

.audit-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.audit-action {
  width: 190px;
}

.audit-actor {
  width: 210px;
}

.audit-size {
  width: 120px;
}

.audit-card {
  background: #fff;
  border: 1px solid #e6edf6;
  border-radius: 14px;
  padding: 14px 12px 16px;
  box-shadow: 0 12px 34px -24px rgba(23, 48, 79, 0.28);
  overflow: hidden;
}

.audit-error {
  margin-bottom: 12px;
}

.audit-time {
  color: #40536b;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.audit-actor-cell {
  display: flex;
  flex-direction: column;
  line-height: 1.45;
}

.audit-actor-cell span {
  color: #17263c;
  font-weight: 600;
}

.audit-actor-cell small {
  color: #93a2b6;
  font-size: 11px;
  word-break: break-all;
}

.audit-action-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  line-height: 1.4;
}

.audit-code {
  color: #8796ab;
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.audit-target {
  color: #40536b;
  font-size: 12px;
  word-break: break-all;
}

.audit-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 14px 6px 0;
}

.audit-total {
  color: #8c9bb0;
  font-size: 12px;
}

@media (max-width: 720px) {
  .audit-tools {
    width: 100%;
  }

  .audit-action,
  .audit-actor {
    flex: 1 1 150px;
    width: auto;
  }
}
</style>
