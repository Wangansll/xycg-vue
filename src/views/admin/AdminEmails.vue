<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  ElButton,
  ElEmpty,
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

type EmailStatus = 'pending' | 'sending' | 'sent' | 'failed'
type StatusFilter = EmailStatus | 'all'

interface EmailItem {
  id: string
  toEmailMasked: string
  subject: string
  kind: string
  status: EmailStatus
  attempts: number
  maxAttempts: number
  lastError: string | null
  nextAttemptAt: string | null
  sentAt: string | null
  createdAt: string | null
  updatedAt: string | null
}

interface EmailListResponse {
  ok: boolean
  items: EmailItem[]
  total: number
  limit: number
  offset: number
  counts: Record<EmailStatus, number>
}

interface ProcessResult {
  ok: boolean
  processed: number
  sent: number
  retried: number
  failed: number
  skipped: number
}

interface RetryResponse {
  ok: boolean
  id?: string
  status?: string
}

const statusOptions: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'pending', label: '待发送' },
  { value: 'sending', label: '发送中' },
  { value: 'sent', label: '已发送' },
  { value: 'failed', label: '失败' },
]

const chips: Array<{ status: EmailStatus; label: string; tone: string }> = [
  { status: 'pending', label: '待发送', tone: 'pending' },
  { status: 'sending', label: '发送中', tone: 'sending' },
  { status: 'sent', label: '已发送', tone: 'sent' },
  { status: 'failed', label: '失败', tone: 'failed' },
]

const statusLabels: Record<EmailStatus, string> = {
  pending: '待发送',
  sending: '发送中',
  sent: '已发送',
  failed: '失败',
}

const kindLabels: Record<string, string> = {
  notification: '通知',
  news: '内容更新',
  feedback: '反馈通知',
  comment: '评论审核',
  comment_reply: '评论回复',
  newsletter: '邮件订阅',
}

const pageSizes = [10, 20, 30, 50, 100]
const AUTO_REFRESH_MS = 30000

const items = ref<EmailItem[]>([])
const total = ref(0)
const statusFilter = ref<StatusFilter>('all')
const pageSize = ref(30)
const page = ref(1)
const loading = ref(false)
const processing = ref(false)
const error = ref('')
const counts = reactive<Record<EmailStatus, number>>({ pending: 0, sending: 0, sent: 0, failed: 0 })
const retrying = reactive<Record<string, boolean>>({})
const lastResult = ref<ProcessResult | null>(null)
let requestSeq = 0
let autoTimer: ReturnType<typeof setInterval> | null = null

const emptyText = error.value ? '加载失败，请点击“刷新”重试' : '当前筛选条件下暂无邮件记录'

function toStatus(value: unknown): EmailStatus {
  return value === 'pending' || value === 'sending' || value === 'sent' || value === 'failed'
    ? value
    : 'pending'
}

function normalizeItem(raw: Partial<EmailItem> | null | undefined): EmailItem {
  return {
    id: String(raw?.id ?? ''),
    toEmailMasked: String(raw?.toEmailMasked || '***'),
    subject: String(raw?.subject || ''),
    kind: String(raw?.kind || 'notification'),
    status: toStatus(raw?.status),
    attempts: Math.max(0, Number(raw?.attempts) || 0),
    maxAttempts: Math.max(1, Number(raw?.maxAttempts) || 1),
    lastError: raw?.lastError == null || raw.lastError === '' ? null : String(raw.lastError),
    nextAttemptAt: raw?.nextAttemptAt == null || raw.nextAttemptAt === '' ? null : String(raw.nextAttemptAt),
    sentAt: raw?.sentAt == null || raw.sentAt === '' ? null : String(raw.sentAt),
    createdAt: raw?.createdAt == null || raw.createdAt === '' ? null : String(raw.createdAt),
    updatedAt: raw?.updatedAt == null || raw.updatedAt === '' ? null : String(raw.updatedAt),
  }
}

function applyCounts(raw: Record<EmailStatus, number> | null | undefined): void {
  for (const status of ['pending', 'sending', 'sent', 'failed'] as EmailStatus[]) {
    counts[status] = Math.max(0, Number(raw?.[status]) || 0)
  }
}

function kindLabel(kind: string): string {
  return kindLabels[kind] || kind || '通知'
}

function statusLabel(status: unknown): string {
  return statusLabels[toStatus(status)]
}

function kindTagType(kind: string): 'primary' | 'success' | 'warning' | 'info' | 'danger' {
  if (kind === 'news' || kind === 'newsletter') return 'success'
  if (kind === 'feedback') return 'warning'
  if (kind === 'comment' || kind === 'comment_reply') return 'info'
  return 'primary'
}

function statusTagType(status: EmailStatus): 'primary' | 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'sent') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'sending') return 'primary'
  return 'warning'
}

function pad2(value: number): string {
  return value < 10 ? '0' + value : String(value)
}

/** 服务端时间为 UTC 文本（YYYY-MM-DD HH:mm:ss），按浏览器本地时区展示。 */
function formatTime(value: string | null): string {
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

function loadErrorText(err: unknown, fallback: string): string {
  const status = (err as { status?: number } | null)?.status
  if (status === 401) return '登录已过期或未登录，请重新登录后台后再试'
  if (status === 403) {
    const message = errorMessage(err, '')
    return message && message !== '请求失败，请稍后再试'
      ? message
      : '当前账号没有邮件队列权限（仅管理员可用）'
  }
  return errorMessage(err, fallback)
}

function nextRetryText(row: EmailItem): string {
  if (row.status !== 'pending' && row.status !== 'failed') return '—'
  return formatTime(row.nextAttemptAt)
}

function anyRetrying(): boolean {
  return Object.keys(retrying).some((id) => Boolean(retrying[id]))
}

async function load(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  try {
    const { data } = await http.get<EmailListResponse>('/admin/emails', {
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
    items.value = list
    total.value = nextTotal
    applyCounts(data?.counts)
    // 当前页被删空或越界时回到最后一页再取一次。
    if (!list.length && nextTotal > 0 && page.value > maxPage) {
      page.value = maxPage
      loading.value = false
      await load()
    }
  } catch (err) {
    if (seq !== requestSeq) return
    items.value = []
    total.value = 0
    error.value = loadErrorText(err, '邮件队列加载失败，请稍后重试')
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function refresh(): void {
  void load()
}

function changePage(value: number): void {
  const target = Math.max(1, Number(value) || 1)
  if (target === page.value) return
  page.value = target
  void load()
}

function pickStatus(status: EmailStatus): void {
  statusFilter.value = statusFilter.value === status ? 'all' : status
}

watch(statusFilter, () => {
  page.value = 1
  void load()
})

watch(pageSize, () => {
  page.value = 1
  void load()
})

async function processNow(): Promise<void> {
  if (processing.value) return
  try {
    await ElMessageBox.confirm(
      '将立即处理最多 20 封到期的待发送邮件，可能触发真实发信（失败会按退避策略重试或标记失败）。确定继续吗？',
      '立即处理队列',
      { type: 'warning', confirmButtonText: '开始处理', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  processing.value = true
  try {
    // 一次处理可能触发多封真实发信，单独放宽超时时间。
    const { data } = await http.post<ProcessResult>('/admin/emails/process', {}, { timeout: 120000 })
    const result: ProcessResult = {
      ok: data?.ok !== false,
      processed: Math.max(0, Number(data?.processed) || 0),
      sent: Math.max(0, Number(data?.sent) || 0),
      retried: Math.max(0, Number(data?.retried) || 0),
      failed: Math.max(0, Number(data?.failed) || 0),
      skipped: Math.max(0, Number(data?.skipped) || 0),
    }
    lastResult.value = result
    if (result.processed > 0) {
      const skippedText = result.skipped > 0 ? `，跳过 ${result.skipped}` : ''
      ElMessage.success(
        `已处理 ${result.processed} 封：发送成功 ${result.sent}，待重试 ${result.retried}，失败 ${result.failed}${skippedText}`,
      )
    } else if (result.skipped > 0) {
      ElMessage.info(`没有成功处理的邮件（跳过 ${result.skipped} 封，可能正被其他任务领取）`)
    } else {
      ElMessage.info('当前没有到期的待发送邮件')
    }
    await load()
  } catch (err) {
    ElMessage.error(loadErrorText(err, '处理队列失败，请稍后重试'))
  } finally {
    processing.value = false
  }
}

async function retry(row: EmailItem): Promise<void> {
  if (row.status !== 'failed' || retrying[row.id]) return
  try {
    await ElMessageBox.confirm(
      `确定重发这封邮件吗？主题「${row.subject || '（无主题）'}」将重新进入待发送队列，清空已尝试次数与最后错误，并在下次队列处理时重试。`,
      '重发邮件',
      { type: 'warning', confirmButtonText: '重发', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  retrying[row.id] = true
  try {
    await http.post<RetryResponse>(`/admin/emails/${encodeURIComponent(row.id)}/retry`)
    ElMessage.success('已重新加入发送队列；可点击“立即处理队列”马上尝试')
    await load()
  } catch (err) {
    ElMessage.error(loadErrorText(err, '重发失败，请稍后重试'))
  } finally {
    retrying[row.id] = false
  }
}

onMounted(() => {
  void load()
  // 每 30 秒静默刷新一次；页面不可见或已有操作进行中时跳过，卸载时清理。
  autoTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return
    if (loading.value || processing.value || anyRetrying()) return
    void load()
  }, AUTO_REFRESH_MS)
})

onBeforeUnmount(() => {
  if (autoTimer !== null) {
    clearInterval(autoTimer)
    autoTimer = null
  }
  requestSeq += 1
})
</script>

<template>
  <div class="admin-emails">
    <div class="emails-head">
      <div>
        <h1>邮件队列</h1>
        <p>
          通知邮件先写入发件箱，由后台 worker 每 30 秒重试发送；发送失败会按退避策略重试，超过次数标记失败。
          收件邮箱已掩码，不展示邮件正文；仅管理员可见。
        </p>
      </div>
      <div class="emails-head-actions">
        <ElButton :loading="loading" :disabled="processing" @click="refresh">刷新</ElButton>
        <ElButton type="primary" :loading="processing" :disabled="loading" @click="processNow">
          立即处理队列
        </ElButton>
      </div>
    </div>

    <div class="emails-chips" role="group" aria-label="按状态筛选">
      <button
        v-for="chip in chips"
        :key="chip.status"
        type="button"
        class="emails-chip"
        :class="[`is-${chip.tone}`, { 'is-active': statusFilter === chip.status }]"
        :aria-pressed="statusFilter === chip.status"
        :title="`只看${chip.label}的邮件`"
        @click="pickStatus(chip.status)"
      >
        <span class="emails-chip-label">{{ chip.label }}</span>
        <strong class="emails-chip-value">{{ counts[chip.status] }}</strong>
      </button>
      <span class="emails-auto-hint">每 30 秒自动刷新</span>
    </div>

    <div class="emails-card">
      <div class="emails-filters">
        <ElSelect v-model="statusFilter" class="emails-filter-status" aria-label="状态筛选">
          <ElOption v-for="item in statusOptions" :key="item.value" :label="item.label" :value="item.value" />
        </ElSelect>
        <span class="emails-page-size">
          <span>每页</span>
          <ElSelect v-model="pageSize" style="width: 88px" aria-label="每页条数">
            <ElOption v-for="size in pageSizes" :key="size" :label="`${size} 条`" :value="size" />
          </ElSelect>
        </span>
        <span class="emails-count-total">共 {{ total }} 条</span>
      </div>

      <div v-if="lastResult" class="emails-result" role="status">
        <span class="emails-result-title">上次处理结果</span>
        <span
          >共 <strong>{{ lastResult.processed }}</strong> 封</span
        >
        <span
          >成功 <strong>{{ lastResult.sent }}</strong></span
        >
        <span
          >待重试 <strong>{{ lastResult.retried }}</strong></span
        >
        <span
          >失败 <strong>{{ lastResult.failed }}</strong></span
        >
        <span
          >跳过 <strong>{{ lastResult.skipped }}</strong></span
        >
      </div>

      <p class="emails-hint">
        「待发送」为等待重试的邮件，「发送中」为已被 worker 领取的邮件（超过 10 分钟未完成会自动回收）。
        失败邮件可在操作列「重发」：会清零尝试次数并立即到期；是否真正发出取决于发信服务配置。
      </p>

      <div v-if="error" class="emails-error" role="alert">
        <span>{{ error }}</span>
        <ElButton size="small" :loading="loading" @click="refresh">重试</ElButton>
      </div>

      <div class="emails-table-wrap">
        <ElTable
          v-loading="loading"
          :data="items"
          row-key="id"
          stripe
          class="emails-table"
          style="width: 100%"
        >
          <ElTableColumn label="创建时间" width="158">
            <template #default="{ row }">
              <span class="emails-time" :title="row.createdAt ? `UTC：${row.createdAt}` : undefined">
                {{ formatTime(row.createdAt) }}
              </span>
            </template>
          </ElTableColumn>
          <ElTableColumn label="收件人（掩码）" width="180" show-overflow-tooltip>
            <template #default="{ row }">
              <span class="emails-masked">{{ row.toEmailMasked || '***' }}</span>
            </template>
          </ElTableColumn>
          <ElTableColumn prop="subject" label="主题" min-width="220" show-overflow-tooltip>
            <template #default="{ row }">
              <span class="emails-subject">{{ row.subject || '（无主题）' }}</span>
            </template>
          </ElTableColumn>
          <ElTableColumn label="类型" width="104">
            <template #default="{ row }">
              <ElTag :type="kindTagType(row.kind)" effect="plain" size="small">{{
                kindLabel(row.kind)
              }}</ElTag>
            </template>
          </ElTableColumn>
          <ElTableColumn label="状态" width="96">
            <template #default="{ row }">
              <ElTag :type="statusTagType(row.status)" size="small">{{ statusLabel(row.status) }}</ElTag>
            </template>
          </ElTableColumn>
          <ElTableColumn label="尝试次数" width="96" align="center">
            <template #default="{ row }">
              <span class="emails-attempts" :title="`已尝试 ${row.attempts} 次，最多 ${row.maxAttempts} 次`">
                {{ row.attempts }} / {{ row.maxAttempts }}
              </span>
            </template>
          </ElTableColumn>
          <ElTableColumn label="最后错误" min-width="180" show-overflow-tooltip>
            <template #default="{ row }">
              <span v-if="row.lastError" class="emails-last-error">{{ row.lastError }}</span>
              <span v-else class="emails-muted">—</span>
            </template>
          </ElTableColumn>
          <ElTableColumn label="下次重试时间" width="158">
            <template #default="{ row }">
              <span class="emails-time" :title="row.nextAttemptAt ? `UTC：${row.nextAttemptAt}` : undefined">
                {{ nextRetryText(row as EmailItem) }}
              </span>
            </template>
          </ElTableColumn>
          <ElTableColumn label="发送时间" width="158">
            <template #default="{ row }">
              <span class="emails-time" :title="row.sentAt ? `UTC：${row.sentAt}` : undefined">
                {{ formatTime(row.sentAt) }}
              </span>
            </template>
          </ElTableColumn>
          <ElTableColumn label="操作" width="96" fixed="right">
            <template #default="{ row }">
              <ElButton
                v-if="row.status === 'failed'"
                size="small"
                type="primary"
                plain
                :loading="Boolean(retrying[row.id])"
                :disabled="processing"
                @click="retry(row as EmailItem)"
              >
                重发
              </ElButton>
              <span v-else class="emails-muted">—</span>
            </template>
          </ElTableColumn>
          <template #empty>
            <ElEmpty :description="emptyText" :image-size="72" />
          </template>
        </ElTable>
      </div>

      <div class="emails-foot">
        <span class="emails-foot-total">共 {{ total }} 条记录</span>
        <ElPagination
          v-if="total > pageSize"
          :current-page="page"
          :page-size="pageSize"
          :total="total"
          layout="prev, pager, next"
          :disabled="loading"
          @current-change="changePage"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.admin-emails {
  display: grid;
  gap: 18px;
  max-width: 1400px;
  min-width: 0;
}

.emails-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
}

.emails-head h1 {
  margin: 0 0 6px;
  color: #17263c;
  font-size: 24px;
  letter-spacing: -0.3px;
}

.emails-head p {
  max-width: 720px;
  margin: 0;
  color: #7a8ba3;
  font-size: 13px;
  line-height: 1.7;
}

.emails-head-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.emails-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: 10px;
}

.emails-chip {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  padding: 10px 16px;
  border: 1px solid #e6edf6;
  border-radius: 12px;
  background: #fff;
  color: #5f728b;
  font-size: 12.5px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease,
    background-color 0.15s ease;
  box-shadow: 0 8px 22px -20px rgba(23, 48, 79, 0.35);
}

.emails-chip:hover {
  border-color: #bcd4ee;
}

.emails-chip:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 2px;
}

.emails-chip.is-active {
  border-color: #409eff;
  background: #f2f8ff;
  box-shadow: 0 0 0 2px rgba(64, 158, 255, 0.14);
}

.emails-chip-value {
  color: #17263c;
  font-size: 20px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}

.emails-chip.is-pending .emails-chip-value {
  color: #b7791f;
}

.emails-chip.is-sending .emails-chip-value {
  color: #245786;
}

.emails-chip.is-sent .emails-chip-value {
  color: #2f855a;
}

.emails-chip.is-failed .emails-chip-value {
  color: #c0392b;
}

.emails-auto-hint {
  align-self: center;
  margin-left: auto;
  color: #a3b1c4;
  font-size: 12px;
  white-space: nowrap;
}

.emails-card {
  min-width: 0;
  padding: 14px 14px 16px;
  border: 1px solid #e6edf6;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 12px 34px -24px rgba(23, 48, 79, 0.28);
  overflow: hidden;
}

.emails-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.emails-filter-status {
  width: 140px;
}

.emails-page-size {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: #7a8ba3;
  font-size: 12.5px;
  white-space: nowrap;
}

.emails-count-total {
  margin-left: auto;
  color: #8c9bb0;
  font-size: 12px;
}

.emails-result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  margin-bottom: 10px;
  padding: 9px 12px;
  border: 1px solid #d9e9d9;
  border-radius: 10px;
  background: #f5fbf5;
  color: #47624a;
  font-size: 12.5px;
  line-height: 1.6;
}

.emails-result-title {
  color: #2f6b37;
  font-weight: 700;
}

.emails-result strong {
  color: #1f4a27;
  font-variant-numeric: tabular-nums;
}

.emails-hint {
  margin: 0 0 12px;
  color: #7a8ba3;
  font-size: 12px;
  line-height: 1.65;
}

.emails-error {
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

.emails-table-wrap {
  width: 100%;
  min-width: 0;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  border: 1px solid #eef3f9;
  border-radius: 10px;
}

.emails-table {
  min-width: 1400px;
}

.emails-time {
  color: #5f728b;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.emails-masked {
  color: #40536d;
  font-size: 12.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  white-space: nowrap;
}

.emails-subject {
  color: #2b3a50;
  font-size: 13px;
}

.emails-attempts {
  color: #40536d;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.emails-last-error {
  color: #b44a39;
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.emails-muted {
  color: #a3b1c4;
  font-size: 12px;
}

.emails-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 14px 6px 0;
}

.emails-foot-total {
  color: #8c9bb0;
  font-size: 12px;
}

@media (max-width: 720px) {
  .emails-head {
    align-items: flex-start;
  }

  .emails-head-actions {
    width: 100%;
  }

  .emails-auto-hint {
    width: 100%;
    margin-left: 0;
  }

  .emails-count-total {
    margin-left: 0;
  }
}
</style>
