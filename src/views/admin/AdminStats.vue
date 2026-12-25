<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Component } from 'vue'
import { useRouter } from 'vue-router'
import {
  ElAlert,
  ElButton,
  ElEmpty,
  ElIcon,
  ElRadioButton,
  ElRadioGroup,
  ElSkeleton,
  ElTag,
} from 'element-plus'
import {
  Bell,
  ChatDotRound,
  ChatLineSquare,
  Document,
  Lock,
  Message,
  Reading,
  User,
} from '@element-plus/icons-vue'
import { http } from '../../api/client'
import { errorMessage } from '../../lib/errors'

type TagType = 'primary' | 'success' | 'info' | 'warning' | 'danger'
type MetricTone = 'blue' | 'green' | 'amber' | 'rose' | 'violet' | 'cyan' | 'slate' | 'red'
type TrendTone = 'blue' | 'amber' | 'violet' | 'green'
type TrendKey = 'users' | 'feedback' | 'comments' | 'newsPublished'
type AuthState = '' | 'unauthorized' | 'forbidden'
type ValueTone = 'default' | 'success' | 'warning' | 'danger'

interface StatsTotals {
  users: number
  users7d: number
  news: number
  newsPublished: number
  newsDraft: number
  comments: number
  commentsPending: number
  commentsApproved: number
  commentsRejected: number
  feedback: number
  feedbackOpen: number
  feedbackResolved: number
  feedbackClosed: number
  subscriptions: number
  newsInAppSubscribers: number
  newsEmailSubscribers: number
  feedbackEmailSubscribers: number
  notifications: number
  notificationsUnread: number
  auditLogs7d: number
  loginFailures7d: number
}

interface StatsByStatus {
  feedback: { open: number; resolved: number; closed: number }
  comments: { approved: number; rejected: number; pending: number }
}

interface StatsTrends {
  labels: string[]
  users: number[]
  feedback: number[]
  comments: number[]
  newsPublished: number[]
}

interface RecentFeedbackItem {
  id: string
  kind: string
  status: string
  createdAt: string
  hasReply: boolean
}

interface RecentCommentItem {
  id: string
  newsId: string
  author: string
  status: string
  createdAt: string
}

interface StatsData {
  ok: true
  generatedAt: string
  rangeDays: number
  totals: StatsTotals
  byStatus: StatsByStatus
  trends: StatsTrends
  recent: { feedback: RecentFeedbackItem[]; comments: RecentCommentItem[] }
}

interface MetricItem {
  label: string
  value: number
  tone?: ValueTone
}

interface MetricCard {
  key: string
  title: string
  icon: Component
  tone: MetricTone
  value: number
  unit: string
  hint: string
  items: MetricItem[]
}

interface TrendDef {
  key: TrendKey
  title: string
  unit: string
  tone: TrendTone
}

interface TrendChart extends TrendDef {
  values: number[]
  total: number
  max: number
  ticks: number[]
}

const RANGE_OPTIONS = [7, 14, 30] as const
const AUTO_REFRESH_SECONDS = 60
const AUTO_REFRESH_MS = AUTO_REFRESH_SECONDS * 1000

const EMPTY_TOTALS: StatsTotals = {
  users: 0,
  users7d: 0,
  news: 0,
  newsPublished: 0,
  newsDraft: 0,
  comments: 0,
  commentsPending: 0,
  commentsApproved: 0,
  commentsRejected: 0,
  feedback: 0,
  feedbackOpen: 0,
  feedbackResolved: 0,
  feedbackClosed: 0,
  subscriptions: 0,
  newsInAppSubscribers: 0,
  newsEmailSubscribers: 0,
  feedbackEmailSubscribers: 0,
  notifications: 0,
  notificationsUnread: 0,
  auditLogs7d: 0,
  loginFailures7d: 0,
}

const EMPTY_TRENDS: StatsTrends = {
  labels: [],
  users: [],
  feedback: [],
  comments: [],
  newsPublished: [],
}

const TREND_DEFS: TrendDef[] = [
  { key: 'users', title: '新增用户', unit: '人', tone: 'blue' },
  { key: 'feedback', title: '新增反馈', unit: '条', tone: 'amber' },
  { key: 'comments', title: '新增评论', unit: '条', tone: 'violet' },
  { key: 'newsPublished', title: '发布新闻', unit: '篇', tone: 'green' },
]

const FEEDBACK_KIND_LABELS: Record<string, string> = {
  bug: '功能问题',
  content: '内容纠错',
  suggestion: '功能建议',
  other: '其他',
}

const FEEDBACK_STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  resolved: '已解决',
  closed: '已关闭',
}

const COMMENT_STATUS_LABELS: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
}

const numberFormatter = new Intl.NumberFormat('zh-CN')

const router = useRouter()
const rangeDays = ref(7)
const loading = ref(true)
const errorText = ref('')
const authState = ref<AuthState>('')
const stats = ref<StatsData | null>(null)

let requestSeq = 0
let disposed = false
let refreshTimer: ReturnType<typeof setInterval> | null = null

const totals = computed<StatsTotals>(() => stats.value?.totals ?? EMPTY_TOTALS)
const trends = computed<StatsTrends>(() => stats.value?.trends ?? EMPTY_TRENDS)
const recentFeedback = computed<RecentFeedbackItem[]>(() => stats.value?.recent.feedback ?? [])
const recentComments = computed<RecentCommentItem[]>(() => stats.value?.recent.comments ?? [])
const activeRangeDays = computed(() => stats.value?.rangeDays || rangeDays.value)

const lastUpdatedText = computed(() => formatDateTime(stats.value?.generatedAt || ''))
const generatedTitle = computed(() => {
  const raw = stats.value?.generatedAt || ''
  return raw ? `UTC：${raw}` : undefined
})

const fatalTitle = computed(() => {
  if (authState.value === 'unauthorized') return '登录状态已失效'
  if (authState.value === 'forbidden') return '没有访问权限'
  return '统计数据加载失败'
})

const metricCards = computed<MetricCard[]>(() => {
  const t = totals.value
  const byStatus = stats.value?.byStatus
  return [
    {
      key: 'users',
      title: '用户总数',
      icon: User,
      tone: 'blue',
      value: t.users,
      unit: '人',
      hint: '全部账号',
      items: [{ label: '近 7 日新增', value: t.users7d, tone: 'success' }],
    },
    {
      key: 'news',
      title: '新闻内容',
      icon: Reading,
      tone: 'green',
      value: t.newsPublished,
      unit: '篇',
      hint: '已发布新闻（前台可见）',
      items: [
        { label: '草稿', value: t.newsDraft, tone: 'warning' },
        { label: '全部新闻', value: t.news },
      ],
    },
    {
      key: 'comments',
      title: '评论总数',
      icon: ChatDotRound,
      tone: 'violet',
      value: t.comments,
      unit: '条',
      hint: '不含已删除评论',
      items: [
        { label: '待审核', value: byStatus?.comments.pending ?? t.commentsPending, tone: 'warning' },
        { label: '已通过', value: byStatus?.comments.approved ?? t.commentsApproved, tone: 'success' },
        { label: '已驳回', value: byStatus?.comments.rejected ?? t.commentsRejected, tone: 'danger' },
      ],
    },
    {
      key: 'feedback',
      title: '反馈总数',
      icon: ChatLineSquare,
      tone: 'amber',
      value: t.feedback,
      unit: '条',
      hint: '含全部处理状态',
      items: [
        { label: '待处理', value: byStatus?.feedback.open ?? t.feedbackOpen, tone: 'warning' },
        { label: '已解决', value: byStatus?.feedback.resolved ?? t.feedbackResolved, tone: 'success' },
        { label: '已关闭', value: byStatus?.feedback.closed ?? t.feedbackClosed },
      ],
    },
    {
      key: 'subscriptions',
      title: '订阅用户',
      icon: Message,
      tone: 'cyan',
      value: t.subscriptions,
      unit: '人',
      hint: '订阅记录数（每用户一行）',
      items: [
        { label: '站内内容订阅', value: t.newsInAppSubscribers },
        { label: '内容邮件订阅', value: t.newsEmailSubscribers },
        { label: '反馈邮件订阅', value: t.feedbackEmailSubscribers },
      ],
    },
    {
      key: 'notifications',
      title: '站内通知',
      icon: Bell,
      tone: 'rose',
      value: t.notifications,
      unit: '条',
      hint: '全部站内通知',
      items: [{ label: '未读', value: t.notificationsUnread, tone: 'warning' }],
    },
    {
      key: 'audit',
      title: '近 7 日审计日志',
      icon: Document,
      tone: 'slate',
      value: t.auditLogs7d,
      unit: '条',
      hint: '全部审计动作 · 固定 7 个 UTC 自然日',
      items: [],
    },
    {
      key: 'loginFailures',
      title: '近 7 日登录失败',
      icon: Lock,
      tone: 'red',
      value: t.loginFailures7d,
      unit: '次',
      hint: '含限流拦截 · 固定 7 个 UTC 自然日',
      items: [],
    },
  ]
})

const trendCharts = computed<TrendChart[]>(() => {
  const source = trends.value
  const count = source.labels.length
  return TREND_DEFS.map((def) => {
    const values = source[def.key]
    const safeValues = Array.isArray(values) ? values : []
    const total = safeValues.reduce((sum, value) => sum + countOf(value), 0)
    const max = safeValues.reduce((peak, value) => Math.max(peak, countOf(value)), 0)
    return {
      ...def,
      values: safeValues,
      total,
      max,
      ticks: tickIndexes(count),
    }
  })
})

const trendTableRows = computed(() =>
  trends.value.labels.map((label, index) => ({
    label,
    values: TREND_DEFS.map((def) => ({
      key: def.key,
      value: countOf(trends.value[def.key][index]),
    })),
  })),
)

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** 统计值统一为非负整数，避免异常值进入页面。 */
function countOf(value: unknown): number {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0
}

function textOf(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function countArray(value: unknown, length: number): number[] {
  const source = Array.isArray(value) ? value : []
  return Array.from({ length }, (_, index) => countOf(source[index]))
}

function pad2(value: number): string {
  return value < 10 ? '0' + value : String(value)
}

/** 标签缺失时的兜底：与后端一致按 UTC 生成 MM-DD。 */
function fallbackDayLabel(daysAgo: number): string {
  const date = new Date(Date.now() - Math.max(0, daysAgo) * 24 * 60 * 60 * 1000)
  return `${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

function normalizeStats(raw: unknown, requestedRange: number): StatsData | null {
  const data = asRecord(raw)
  if (data.ok !== true) return null

  const rawTotals = asRecord(data.totals)
  const rawByStatus = asRecord(data.byStatus)
  const rawFeedbackStatus = asRecord(rawByStatus.feedback)
  const rawCommentStatus = asRecord(rawByStatus.comments)
  const rawTrends = asRecord(data.trends)
  const rawRecent = asRecord(data.recent)

  const reportedRange = countOf(data.rangeDays)
  const rangeDaysValue = reportedRange > 0 && reportedRange <= 366 ? reportedRange : requestedRange
  const rawLabels = Array.isArray(rawTrends.labels) ? rawTrends.labels : []
  const labels = Array.from(
    { length: rangeDaysValue },
    (_, index) => textOf(rawLabels[index]) || fallbackDayLabel(rangeDaysValue - 1 - index),
  )

  const totalsValue: StatsTotals = {
    users: countOf(rawTotals.users),
    users7d: countOf(rawTotals.users7d),
    news: countOf(rawTotals.news),
    newsPublished: countOf(rawTotals.newsPublished),
    newsDraft: countOf(rawTotals.newsDraft),
    comments: countOf(rawTotals.comments),
    commentsPending: countOf(rawTotals.commentsPending),
    commentsApproved: countOf(rawTotals.commentsApproved),
    commentsRejected: countOf(rawTotals.commentsRejected),
    feedback: countOf(rawTotals.feedback),
    feedbackOpen: countOf(rawTotals.feedbackOpen),
    feedbackResolved: countOf(rawTotals.feedbackResolved),
    feedbackClosed: countOf(rawTotals.feedbackClosed),
    subscriptions: countOf(rawTotals.subscriptions),
    newsInAppSubscribers: countOf(rawTotals.newsInAppSubscribers),
    newsEmailSubscribers: countOf(rawTotals.newsEmailSubscribers),
    feedbackEmailSubscribers: countOf(rawTotals.feedbackEmailSubscribers),
    notifications: countOf(rawTotals.notifications),
    notificationsUnread: countOf(rawTotals.notificationsUnread),
    auditLogs7d: countOf(rawTotals.auditLogs7d),
    loginFailures7d: countOf(rawTotals.loginFailures7d),
  }

  const byStatusValue: StatsByStatus = {
    feedback: {
      open: countOf(rawFeedbackStatus.open ?? totalsValue.feedbackOpen),
      resolved: countOf(rawFeedbackStatus.resolved ?? totalsValue.feedbackResolved),
      closed: countOf(rawFeedbackStatus.closed ?? totalsValue.feedbackClosed),
    },
    comments: {
      approved: countOf(rawCommentStatus.approved ?? totalsValue.commentsApproved),
      rejected: countOf(rawCommentStatus.rejected ?? totalsValue.commentsRejected),
      pending: countOf(rawCommentStatus.pending ?? totalsValue.commentsPending),
    },
  }

  const trendsValue: StatsTrends = {
    labels,
    users: countArray(rawTrends.users, rangeDaysValue),
    feedback: countArray(rawTrends.feedback, rangeDaysValue),
    comments: countArray(rawTrends.comments, rangeDaysValue),
    newsPublished: countArray(rawTrends.newsPublished, rangeDaysValue),
  }

  const feedbackList = Array.isArray(rawRecent.feedback) ? rawRecent.feedback : []
  const commentList = Array.isArray(rawRecent.comments) ? rawRecent.comments : []
  const recent: StatsData['recent'] = {
    feedback: feedbackList.slice(0, 5).map((entry) => {
      const item = asRecord(entry)
      return {
        id: textOf(item.id),
        kind: textOf(item.kind) || 'other',
        status: textOf(item.status) || 'open',
        createdAt: textOf(item.createdAt),
        hasReply: item.hasReply === true,
      }
    }),
    comments: commentList.slice(0, 5).map((entry) => {
      const item = asRecord(entry)
      return {
        id: textOf(item.id),
        newsId: textOf(item.newsId),
        author: textOf(item.author) || '本机访客',
        status: textOf(item.status) || 'pending',
        createdAt: textOf(item.createdAt),
      }
    }),
  }

  return {
    ok: true,
    generatedAt: textOf(data.generatedAt),
    rangeDays: rangeDaysValue,
    totals: totalsValue,
    byStatus: byStatusValue,
    trends: trendsValue,
    recent,
  }
}

function errorStatus(error: unknown): number {
  const record = asRecord(error)
  const response = asRecord(record.response)
  const status = Number(record.status ?? response.status)
  return Number.isFinite(status) ? status : 0
}

async function load(options: { silent?: boolean } = {}): Promise<void> {
  const seq = ++requestSeq
  const wantedRange = rangeDays.value
  // 切换时间范围后旧数据不再对应当前选择，立即隐藏旧范围，等待新快照。
  if (stats.value && stats.value.rangeDays !== wantedRange) stats.value = null
  if (!options.silent) loading.value = true
  errorText.value = ''
  authState.value = ''
  try {
    const { data } = await http.get<unknown>('/admin/stats', { params: { range: wantedRange } })
    if (disposed || seq !== requestSeq) return
    const next = normalizeStats(data, wantedRange)
    if (!next) throw new Error('统计接口返回数据格式异常')
    stats.value = next
  } catch (err) {
    if (disposed || seq !== requestSeq) return
    const status = errorStatus(err)
    if (status === 401) {
      stats.value = null
      authState.value = 'unauthorized'
      errorText.value = '登录状态已失效，请重新登录后再查看统计看板。'
    } else if (status === 403) {
      stats.value = null
      authState.value = 'forbidden'
      errorText.value = '当前账号没有查看统计看板的权限，统计看板仅对管理员开放。'
    } else {
      errorText.value = errorMessage(err, '统计数据加载失败，请稍后重试')
    }
  } finally {
    if (!disposed && seq === requestSeq) loading.value = false
  }
}

function goLogin(): void {
  void router.push({ path: '/admin/login', query: { redirect: '/admin/stats' } })
}

function goDashboard(): void {
  void router.push('/admin/dashboard')
}

watch(rangeDays, () => {
  if (!disposed) void load()
})

function formatNumber(value: number): string {
  return numberFormatter.format(countOf(value))
}

function parseServerTime(value: string): Date | null {
  const text = String(value || '').trim()
  if (!text) return null
  const hasZone = /[zZ]$|[+-]\d\d:?\d\d$/.test(text)
  const date = new Date(hasZone ? text : text.replace(' ', 'T') + 'Z')
  return Number.isNaN(date.getTime()) ? null : date
}

/** 后端时间为 UTC 文本（YYYY-MM-DD HH:mm:ss），这里转成浏览器本地时间展示。 */
function formatDateTime(value: string): string {
  const date = parseServerTime(value)
  if (!date) return '—'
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

function formatRecentTime(value: string): string {
  const date = parseServerTime(value)
  if (!date) return '—'
  return (
    pad2(date.getMonth() + 1) +
    '-' +
    pad2(date.getDate()) +
    ' ' +
    pad2(date.getHours()) +
    ':' +
    pad2(date.getMinutes())
  )
}

function utcTitle(value: string): string | undefined {
  return value ? `UTC：${value}` : undefined
}

function feedbackKindLabel(kind: string): string {
  return FEEDBACK_KIND_LABELS[kind] || kind || '其他'
}

function feedbackKindTag(kind: string): TagType {
  return kind === 'bug'
    ? 'danger'
    : kind === 'content'
      ? 'warning'
      : kind === 'suggestion'
        ? 'success'
        : 'info'
}

function feedbackStatusLabel(status: string): string {
  return FEEDBACK_STATUS_LABELS[status] || status || '待处理'
}

function feedbackStatusTag(status: string): TagType {
  return status === 'resolved' ? 'success' : status === 'closed' ? 'info' : 'warning'
}

function commentStatusLabel(status: string): string {
  return COMMENT_STATUS_LABELS[status] || status || '待审核'
}

function commentStatusTag(status: string): TagType {
  return status === 'approved' ? 'success' : status === 'rejected' ? 'danger' : 'warning'
}

/** 计算横轴最多 5 个刻度（含首尾），数据点本身仍然全部绘制。 */
function tickIndexes(count: number): number[] {
  if (count <= 0) return []
  if (count <= 7) return Array.from({ length: count }, (_, index) => index)
  const tickCount = 5
  const indexes = new Set<number>()
  for (let step = 0; step < tickCount; step += 1) {
    indexes.add(Math.round((step * (count - 1)) / (tickCount - 1)))
  }
  return Array.from(indexes).sort((a, b) => a - b)
}

function barHeight(value: number, max: number): string {
  if (!max || value <= 0) return '2px'
  return `${Math.min(100, Math.max(8, Math.round((value / max) * 100)))}%`
}

onMounted(() => {
  void load()
  refreshTimer = setInterval(() => {
    // 只在已有快照时静默刷新；首次加载失败或未授权时由用户手动重试/重新登录。
    if (disposed || document.hidden || loading.value || authState.value || !stats.value) return
    void load({ silent: true })
  }, AUTO_REFRESH_MS)
})

onBeforeUnmount(() => {
  disposed = true
  requestSeq += 1
  if (refreshTimer !== null) {
    clearInterval(refreshTimer)
    refreshTimer = null
  }
})
</script>

<template>
  <div class="admin-stats">
    <div class="stats-head">
      <div>
        <h1>统计看板</h1>
        <p>运营数据总览 · 趋势按 UTC 自然日统计，今天往前 {{ rangeDays }} 天；数据仅管理员可见。</p>
      </div>
      <div class="stats-tools">
        <ElRadioGroup v-model="rangeDays" class="range-switch" aria-label="统计时间范围">
          <ElRadioButton v-for="option in RANGE_OPTIONS" :key="option" :value="option">
            近 {{ option }} 天
          </ElRadioButton>
        </ElRadioGroup>
        <ElButton type="primary" :loading="loading" @click="load()">刷新</ElButton>
      </div>
    </div>

    <div class="stats-meta">
      <span class="meta-live" :class="{ 'is-loading': loading }" aria-hidden="true"></span>
      <span>
        最后更新：<b :title="generatedTitle">{{ lastUpdatedText }}</b>
      </span>
      <span class="meta-dot" aria-hidden="true">·</span>
      <span>每 {{ AUTO_REFRESH_SECONDS }} 秒自动刷新</span>
      <span class="meta-dot" aria-hidden="true">·</span>
      <span>展示时间为本地时区</span>
    </div>

    <div v-if="!stats && loading" class="stats-skeleton" aria-busy="true" aria-label="统计数据加载中">
      <div class="skeleton-grid">
        <div v-for="index in 4" :key="index" class="panel skeleton-card">
          <ElSkeleton :rows="3" animated />
        </div>
      </div>
      <div class="panel skeleton-panel">
        <ElSkeleton :rows="6" animated />
      </div>
    </div>

    <div v-else-if="!stats && errorText" class="stats-fatal" role="alert">
      <ElAlert
        :title="fatalTitle"
        :type="authState === 'forbidden' ? 'warning' : 'error'"
        :closable="false"
        show-icon
      >
        <p class="fatal-text">{{ errorText }}</p>
        <div class="fatal-actions">
          <ElButton v-if="authState === 'unauthorized'" type="primary" size="small" @click="goLogin">
            重新登录
          </ElButton>
          <ElButton v-else-if="authState === 'forbidden'" size="small" @click="goDashboard">
            返回后台概览
          </ElButton>
          <ElButton v-else type="primary" size="small" :loading="loading" @click="load()">重试</ElButton>
        </div>
      </ElAlert>
    </div>

    <div v-else-if="stats" class="stats-body" :class="{ 'is-refreshing': loading }">
      <ElAlert
        v-if="errorText"
        :title="`刷新失败：${errorText}`"
        type="warning"
        :closable="false"
        show-icon
        class="stats-banner"
      >
        <span class="banner-note">当前展示的是上一次成功加载的数据。</span>
        <ElButton link type="primary" size="small" :loading="loading" @click="load()">重试</ElButton>
      </ElAlert>

      <section aria-labelledby="stats-overview-title">
        <div class="block-head">
          <h2 id="stats-overview-title">运营概览</h2>
          <p>评论统计已排除软删除；“近 7 日”固定为含今天的 7 个 UTC 自然日。</p>
        </div>
        <div class="metrics">
          <article
            v-for="card in metricCards"
            :key="card.key"
            class="panel metric-card"
            :class="`tone-${card.tone}`"
          >
            <div class="metric-top">
              <span class="metric-title">{{ card.title }}</span>
              <span class="metric-icon" aria-hidden="true">
                <ElIcon><component :is="card.icon" /></ElIcon>
              </span>
            </div>
            <div class="metric-value">
              {{ formatNumber(card.value) }}<small>{{ card.unit }}</small>
            </div>
            <p class="metric-hint">{{ card.hint }}</p>
            <dl v-if="card.items.length" class="metric-items">
              <div v-for="item in card.items" :key="item.label" class="metric-item">
                <dt>{{ item.label }}</dt>
                <dd :class="`value-${item.tone || 'default'}`">{{ formatNumber(item.value) }}</dd>
              </div>
            </dl>
          </article>
        </div>
      </section>

      <section class="panel trends-panel" aria-labelledby="stats-trend-title">
        <div class="trends-head">
          <div>
            <h2 id="stats-trend-title">每日趋势</h2>
            <p>
              近 {{ activeRangeDays }} 天每日新增用户、反馈、评论与发布新闻数；按 UTC 自然日归日，缺失日期补
              0。
            </p>
          </div>
          <span class="trends-note">柱高按各指标自身峰值归一化，点击“查看每日明细”可读具体数值。</span>
        </div>

        <div class="trend-grid">
          <article
            v-for="chart in trendCharts"
            :key="chart.key"
            class="trend-card"
            :class="`tone-${chart.tone}`"
          >
            <div class="trend-head">
              <span class="trend-name">{{ chart.title }}</span>
              <span class="trend-total">
                近 {{ activeRangeDays }} 日合计 <b>{{ formatNumber(chart.total) }}</b> {{ chart.unit }}
              </span>
            </div>
            <div
              class="trend-plot"
              role="img"
              :aria-label="`${chart.title}：近 ${activeRangeDays} 日每日趋势`"
            >
              <div v-if="chart.max === 0" class="trend-empty">近 {{ activeRangeDays }} 日暂无数据</div>
              <div class="trend-bars">
                <div v-for="(value, index) in chart.values" :key="index" class="trend-col">
                  <div
                    class="trend-bar"
                    :class="{ 'is-zero': value === 0 }"
                    :style="{ height: barHeight(value, chart.max) }"
                    :title="`${chart.title} · ${trends.labels[index] || ''}：${formatNumber(value)} ${chart.unit}`"
                  ></div>
                </div>
              </div>
              <div class="trend-axis" aria-hidden="true">
                <span v-for="(label, index) in trends.labels" :key="index" class="trend-tick">
                  {{ chart.ticks.includes(index) ? label : '' }}
                </span>
              </div>
            </div>
          </article>
        </div>

        <details class="trend-details">
          <summary>查看每日明细</summary>
          <div class="trend-table-wrap">
            <table class="trend-table">
              <thead>
                <tr>
                  <th scope="col">日期（UTC）</th>
                  <th v-for="def in TREND_DEFS" :key="def.key" scope="col">{{ def.title }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, index) in trendTableRows" :key="index">
                  <th scope="row">{{ row.label }}</th>
                  <td v-for="cell in row.values" :key="cell.key">{{ formatNumber(cell.value) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section aria-labelledby="stats-recent-title">
        <div class="block-head">
          <h2 id="stats-recent-title">最近动态</h2>
          <p>最近 5 条记录，仅展示必要的元数据，不包含反馈正文、联系方式或评论正文。</p>
        </div>
        <div class="recent-grid">
          <article class="panel recent-panel">
            <div class="panel-head">
              <div>
                <h2>最近反馈</h2>
                <p>仅展示类型、状态、时间与是否已回复。</p>
              </div>
              <RouterLink class="panel-link" to="/admin/feedback">反馈管理 →</RouterLink>
            </div>
            <ul v-if="recentFeedback.length" class="recent-list">
              <li v-for="item in recentFeedback" :key="item.id" class="recent-item">
                <div class="recent-main">
                  <ElTag :type="feedbackKindTag(item.kind)" effect="plain" size="small">
                    {{ feedbackKindLabel(item.kind) }}
                  </ElTag>
                  <ElTag :type="feedbackStatusTag(item.status)" size="small">
                    {{ feedbackStatusLabel(item.status) }}
                  </ElTag>
                  <ElTag v-if="item.hasReply" type="success" effect="plain" size="small">已回复</ElTag>
                  <ElTag v-else type="info" effect="plain" size="small">未回复</ElTag>
                </div>
                <div class="recent-side">
                  <span class="recent-time" :title="utcTitle(item.createdAt)">
                    {{ formatRecentTime(item.createdAt) }}
                  </span>
                  <code v-if="item.id" class="recent-id" :title="item.id">{{ item.id }}</code>
                </div>
              </li>
            </ul>
            <ElEmpty v-else :image-size="64" description="暂无反馈记录" />
          </article>

          <article class="panel recent-panel">
            <div class="panel-head">
              <div>
                <h2>最近评论</h2>
                <p>最近 5 条（不含已删除）· 作者、状态与时间。</p>
              </div>
              <RouterLink class="panel-link" to="/admin/comments">评论审核 →</RouterLink>
            </div>
            <ul v-if="recentComments.length" class="recent-list">
              <li v-for="item in recentComments" :key="item.id" class="recent-item">
                <div class="recent-main">
                  <span class="comment-author" :title="item.author">{{ item.author }}</span>
                  <ElTag :type="commentStatusTag(item.status)" size="small">
                    {{ commentStatusLabel(item.status) }}
                  </ElTag>
                </div>
                <div class="recent-side">
                  <RouterLink
                    v-if="item.newsId"
                    class="news-link"
                    :to="`/news/${encodeURIComponent(item.newsId)}`"
                    target="_blank"
                    rel="noopener"
                  >
                    所属新闻 ↗
                  </RouterLink>
                  <span class="recent-time" :title="utcTitle(item.createdAt)">
                    {{ formatRecentTime(item.createdAt) }}
                  </span>
                </div>
              </li>
            </ul>
            <ElEmpty v-else :image-size="64" description="暂无评论记录" />
          </article>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.admin-stats {
  display: grid;
  gap: 18px;
  max-width: 1360px;
  min-width: 0;
}

.admin-stats > * {
  min-width: 0;
}

.stats-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.stats-head h1 {
  margin: 0 0 6px;
  color: #17263c;
  font-size: 24px;
  letter-spacing: -0.3px;
}

.stats-head p {
  margin: 0;
  color: #7a8ba3;
  font-size: 13px;
  line-height: 1.7;
}

.stats-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.range-switch {
  flex-wrap: wrap;
}

.range-switch :deep(.el-radio-button__inner) {
  padding: 8px 13px;
  font-size: 12.5px;
}

.stats-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-top: -6px;
  color: #8595aa;
  font-size: 12px;
  line-height: 1.6;
}

.stats-meta b {
  color: #40536b;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.meta-dot {
  color: #b6c2d2;
}

.meta-live {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #22a06b;
  box-shadow: 0 0 0 3px rgba(34, 160, 107, 0.12);
}

.meta-live.is-loading {
  background: #e6a23c;
  box-shadow: 0 0 0 3px rgba(230, 162, 60, 0.14);
  animation: meta-pulse 1s ease-in-out infinite;
}

@keyframes meta-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

.panel {
  min-width: 0;
  background: #fff;
  border: 1px solid #e6edf6;
  border-radius: 14px;
  box-shadow: 0 12px 34px -24px rgba(23, 48, 79, 0.28);
}

.tone-blue {
  --tone: #2f6fed;
  --tone-soft: #86b1ff;
  --tone-bg: #ebf2ff;
}

.tone-green {
  --tone: #168a5b;
  --tone-soft: #62c59b;
  --tone-bg: #e9f8f1;
}

.tone-amber {
  --tone: #c47708;
  --tone-soft: #f0b459;
  --tone-bg: #fff5e6;
}

.tone-rose {
  --tone: #c2455a;
  --tone-soft: #e88b9c;
  --tone-bg: #fff0f3;
}

.tone-violet {
  --tone: #6a52d9;
  --tone-soft: #a495f0;
  --tone-bg: #f1efff;
}

.tone-cyan {
  --tone: #12819a;
  --tone-soft: #62bdd2;
  --tone-bg: #e9f8fc;
}

.tone-red {
  --tone: #c23b32;
  --tone-soft: #e77d75;
  --tone-bg: #fdeeec;
}

.tone-slate {
  --tone: #475c78;
  --tone-soft: #8fa4bd;
  --tone-bg: #eef2f7;
}

.block-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-bottom: 10px;
}

.block-head h2 {
  margin: 0;
  color: #17263c;
  font-size: 17px;
  letter-spacing: -0.2px;
}

.block-head p {
  margin: 0;
  color: #8b9bb0;
  font-size: 12px;
  line-height: 1.6;
}

.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 16px;
}

.metric-card {
  display: flex;
  flex-direction: column;
  padding: 16px 16px 15px;
}

.metric-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.metric-title {
  color: #5f728b;
  font-size: 13px;
  font-weight: 600;
}

.metric-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--tone-bg);
  color: var(--tone);
  font-size: 17px;
}

.metric-value {
  margin-top: 10px;
  color: #17263c;
  font-size: 30px;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.8px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.metric-value small {
  margin-left: 5px;
  color: #8b9bb0;
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0;
}

.metric-hint {
  margin: 5px 0 0;
  color: #8b9bb0;
  font-size: 12px;
  line-height: 1.55;
}

.metric-items {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(74px, 1fr));
  gap: 8px;
  margin: 14px 0 0;
  padding-top: 12px;
  border-top: 1px dashed #e8eef7;
}

.metric-item {
  min-width: 0;
  padding: 8px 9px;
  border: 1px solid #eef3fa;
  border-radius: 10px;
  background: #f7fafe;
}

.metric-item dt {
  color: #8495ab;
  font-size: 11px;
  line-height: 1.4;
}

.metric-item dd {
  margin: 4px 0 0;
  color: #243a57;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.metric-item dd.value-success {
  color: #12805a;
}

.metric-item dd.value-warning {
  color: #b76a06;
}

.metric-item dd.value-danger {
  color: #c23b32;
}

.trends-panel {
  padding: 18px 20px 16px;
}

.trends-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 18px;
  margin-bottom: 14px;
}

.trends-head h2 {
  margin: 0;
  color: #17263c;
  font-size: 17px;
  letter-spacing: -0.2px;
}

.trends-head p {
  margin: 5px 0 0;
  color: #8b9bb0;
  font-size: 12px;
  line-height: 1.6;
}

.trends-note {
  color: #9aa9bd;
  font-size: 11.5px;
  line-height: 1.6;
}

.trend-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.trend-card {
  min-width: 0;
  padding: 14px 14px 10px;
  border: 1px solid #eaf0f8;
  border-radius: 12px;
  background: #fbfdff;
}

.trend-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-bottom: 10px;
}

.trend-name {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: #243a57;
  font-size: 13px;
  font-weight: 700;
}

.trend-name::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--tone);
}

.trend-total {
  color: #8797ac;
  font-size: 11.5px;
  white-space: nowrap;
}

.trend-total b {
  margin-left: 2px;
  color: #243a57;
  font-size: 14px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.trend-plot {
  position: relative;
  min-width: 0;
}

.trend-bars {
  display: flex;
  align-items: flex-end;
  gap: clamp(1px, 0.35vw, 3px);
  height: 126px;
  padding: 0 6px;
  border-bottom: 1px solid #e4edf7;
  background: repeating-linear-gradient(to top, #f1f6fc 0, #f1f6fc 1px, transparent 1px, transparent 42px);
}

.trend-col {
  display: flex;
  align-items: flex-end;
  flex: 1 1 0;
  min-width: 0;
  height: 100%;
}

.trend-bar {
  width: 100%;
  min-height: 2px;
  border-radius: 4px 4px 2px 2px;
  background: linear-gradient(180deg, var(--tone) 0%, var(--tone-soft) 100%);
  transition: height 0.25s ease;
}

.trend-bar.is-zero {
  opacity: 0.3;
}

.trend-empty {
  position: absolute;
  inset: 0 0 19px;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #93a3b8;
  font-size: 12px;
  pointer-events: none;
}

.trend-axis {
  display: flex;
  gap: clamp(1px, 0.35vw, 3px);
  padding: 7px 6px 0;
}

.trend-tick {
  flex: 1 1 0;
  min-width: 0;
  color: #93a3b8;
  font-size: 10px;
  line-height: 1.2;
  text-align: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.trend-details {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px dashed #e8eef7;
}

.trend-details summary {
  width: fit-content;
  color: #3568a8;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.6;
  cursor: pointer;
  user-select: none;
}

.trend-details summary:hover {
  color: #245786;
}

.trend-details summary:focus-visible,
.panel-link:focus-visible,
.news-link:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 3px;
  border-radius: 4px;
}

.trend-table-wrap {
  max-width: 100%;
  margin-top: 10px;
  overflow-x: auto;
}

.trend-table {
  width: 100%;
  min-width: 420px;
  border-collapse: collapse;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.trend-table th,
.trend-table td {
  padding: 7px 10px;
  border-bottom: 1px solid #eef3f9;
  text-align: right;
  white-space: nowrap;
}

.trend-table th:first-child,
.trend-table td:first-child {
  text-align: left;
}

.trend-table thead th {
  color: #7a8ba3;
  font-weight: 600;
  background: #f8fafd;
}

.trend-table tbody th {
  color: #40536b;
  font-weight: 600;
}

.trend-table tbody td {
  color: #243a57;
}

.trend-table tbody tr:last-child th,
.trend-table tbody tr:last-child td {
  border-bottom: 0;
}

.recent-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.recent-panel {
  padding: 18px 20px 10px;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-bottom: 10px;
}

.panel-head h2 {
  margin: 0;
  color: #17263c;
  font-size: 17px;
  letter-spacing: -0.2px;
}

.panel-head p {
  margin: 5px 0 0;
  color: #8b9bb0;
  font-size: 12px;
  line-height: 1.6;
}

.panel-link {
  color: #245786;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.6;
  text-decoration: none;
  white-space: nowrap;
}

.panel-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.recent-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.recent-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  padding: 11px 0;
  border-bottom: 1px dashed #edf2f8;
}

.recent-item:last-child {
  border-bottom: 0;
}

.recent-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.recent-side {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-width: 0;
  margin-left: auto;
}

.comment-author {
  max-width: 190px;
  overflow: hidden;
  color: #243a57;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-time {
  color: #7a8ba3;
  font-size: 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.recent-id {
  max-width: 150px;
  overflow: hidden;
  color: #9aa9bd;
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.news-link {
  color: #3568a8;
  font-size: 12px;
  text-decoration: none;
  white-space: nowrap;
}

.news-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.stats-body {
  display: grid;
  gap: 20px;
  min-width: 0;
  transition: opacity 0.2s ease;
}

.stats-body.is-refreshing {
  opacity: 0.72;
}

.stats-banner {
  border-radius: 12px;
}

.banner-note {
  margin-right: 8px;
}

.stats-fatal :deep(.el-alert) {
  align-items: flex-start;
  padding: 14px 16px;
  border-radius: 12px;
}

.fatal-text {
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 1.7;
}

.fatal-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.stats-skeleton {
  display: grid;
  gap: 16px;
}

.skeleton-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 16px;
}

.skeleton-card {
  padding: 18px 16px;
}

.skeleton-panel {
  padding: 20px;
}

@media (max-width: 960px) {
  .trend-grid,
  .recent-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 720px) {
  .stats-head {
    align-items: flex-start;
  }

  .stats-tools {
    width: 100%;
  }

  .stats-tools > .el-button {
    margin-left: auto;
  }

  .stats-meta {
    margin-top: 0;
  }

  .trends-panel,
  .recent-panel {
    padding: 16px 14px 12px;
  }

  .trend-card {
    padding: 12px 10px 8px;
  }

  .trend-total {
    white-space: normal;
  }
}

@media (max-width: 420px) {
  .metric-value {
    font-size: 27px;
  }

  .metric-item {
    padding: 7px 6px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .meta-live.is-loading {
    animation: none;
  }

  .trend-bar,
  .stats-body {
    transition: none;
  }
}
</style>
