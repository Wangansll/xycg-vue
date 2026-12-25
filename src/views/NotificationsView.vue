<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import PageHead from '../components/PageHead.vue'
import { notificationsApi, setUnreadCount, unreadNotifications } from '../api/notifications'
import type { NotificationItem, SubscriptionResponse } from '../api/notifications'
import { errorMessage } from '../lib/errors'
import { useAuthStore } from '../stores/auth'

const PAGE_SIZE = 20

const KIND_META: Record<string, { label: string; glyph: string; tone: string }> = {
  news: { label: '内容更新', glyph: '新', tone: 'news' },
  feedback: { label: '反馈回复', glyph: '反', tone: 'feedback' },
  comment: { label: '评论审核', glyph: '评', tone: 'comment' },
  system: { label: '系统通知', glyph: '系', tone: 'system' },
}

const router = useRouter()
const auth = useAuthStore()

// ----- 通知列表 -----
const items = ref<NotificationItem[]>([])
const total = ref(0)
const loading = ref(false)
const loadingMore = ref(false)
const listError = ref('')
const notice = ref('')
const markingAll = ref(false)
const openingId = ref('')

// ----- 订阅设置 -----
const email = ref<string | null>(null)
const emailVerified = ref(false)
const subscriptionUpdatedAt = ref<string | null>(null)
const form = reactive({ newsInApp: false, newsEmail: false, feedbackEmail: false })
const subLoading = ref(false)
const subLoaded = ref(false)
const subError = ref('')
const saving = ref(false)
const closingMails = ref(false)
const subNotice = ref('')
const subActionError = ref('')
let subNoticeTimer: number | undefined

const unread = computed(() => unreadNotifications.value)
const isAuthed = computed(() => auth.isAuthenticated)
const initLoading = computed(() => !auth.initialized)
const hasMore = computed(() => items.value.length < total.value)
const mailEnabled = computed(() => form.newsEmail || form.feedbackEmail)

function kindMeta(kind: string): { label: string; glyph: string; tone: string } {
  return KIND_META[kind] || KIND_META.system
}

/** 服务端时间为 UTC 的 'YYYY-MM-DD HH:MM:SS'；转换为浏览者本地时间显示。 */
function formatTime(value: string | null | undefined): string {
  if (!value) return ''
  const text = String(value)
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  let date: Date
  if (match) {
    date = new Date(
      Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6]),
      ),
    )
  } else {
    date = new Date(text)
  }
  if (Number.isNaN(date.getTime())) return text
  const pad = (n: number) => (n < 10 ? '0' : '') + n
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

type LinkTarget = { kind: 'internal'; path: string } | { kind: 'sameOrigin'; href: string } | null

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/**
 * 通知链接白名单：只允许站内路径（以单个 / 开头，非 /api/）或同源 https 绝对链接。
 * 用于阻止 javascript:、data:、跨站链接等被点击时打开。
 */
function safeTarget(link: string | null): LinkTarget {
  const raw = String(link == null ? '' : link).trim()
  if (!raw || raw.length > 500) return null
  if (hasControlChar(raw)) return null
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') && !raw.startsWith('/api/')) {
    return { kind: 'internal', path: raw }
  }
  try {
    const url = new URL(raw)
    if (
      url.protocol === 'https:' &&
      url.origin === window.location.origin &&
      url.pathname.startsWith('/') &&
      !url.pathname.startsWith('/api/')
    ) {
      return { kind: 'sameOrigin', href: url.href }
    }
  } catch {
    /* 不是合法绝对 URL，按不安全处理 */
  }
  return null
}

function applySubscription(data: SubscriptionResponse): void {
  email.value = data.email
  emailVerified.value = data.emailVerified
  subscriptionUpdatedAt.value = data.subscription.updatedAt
  form.newsInApp = data.subscription.newsInApp
  form.newsEmail = data.subscription.newsEmail
  form.feedbackEmail = data.subscription.feedbackEmail
}

function flashSubNotice(text: string): void {
  subNotice.value = text
  subActionError.value = ''
  if (subNoticeTimer !== undefined) window.clearTimeout(subNoticeTimer)
  subNoticeTimer = window.setTimeout(() => {
    subNotice.value = ''
    subNoticeTimer = undefined
  }, 4500)
}

async function loadList(reset = true): Promise<void> {
  if (!auth.isAuthenticated) return
  if (reset) {
    loading.value = true
    listError.value = ''
  } else {
    if (loadingMore.value) return
    loadingMore.value = true
    listError.value = ''
  }
  try {
    const offset = reset ? 0 : items.value.length
    const data = await notificationsApi.listNotifications({ limit: PAGE_SIZE, offset })
    if (!auth.isAuthenticated) return
    if (reset) {
      items.value = data.items
    } else {
      const seen = new Set(items.value.map((item) => item.id))
      items.value = [...items.value, ...data.items.filter((item) => !seen.has(item.id))]
    }
    total.value = data.total
    setUnreadCount(data.unread)
  } catch (err) {
    if (!auth.isAuthenticated) return
    listError.value = errorMessage(err, '加载通知失败，请稍后再试')
  } finally {
    if (reset) loading.value = false
    else loadingMore.value = false
  }
}

async function loadSubscription(): Promise<void> {
  if (!auth.isAuthenticated) return
  subLoading.value = true
  subError.value = ''
  try {
    const data = await notificationsApi.getSubscription()
    if (!auth.isAuthenticated) return
    applySubscription(data)
    subLoaded.value = true
  } catch (err) {
    if (!auth.isAuthenticated) return
    subError.value = errorMessage(err, '加载订阅设置失败，请稍后再试')
  } finally {
    subLoading.value = false
  }
}

async function loadAll(): Promise<void> {
  await Promise.all([loadList(true), loadSubscription()])
}

function loadMore(): void {
  void loadList(false)
}

/** 点击通知：先标为已读，再按白名单打开链接；无 link 的通知只标已读。 */
async function openNotification(item: NotificationItem): Promise<void> {
  if (openingId.value) return
  notice.value = ''
  const target = safeTarget(item.link)
  openingId.value = item.id
  try {
    if (!item.readAt) {
      const result = await notificationsApi.markRead(item.id)
      item.readAt = result.item?.readAt || new Date().toISOString()
      setUnreadCount(unread.value - 1)
    }
  } catch (err) {
    notice.value = errorMessage(err, '标记已读失败，请稍后再试')
    return
  } finally {
    openingId.value = ''
  }
  if (!item.link) return
  if (!target) {
    notice.value = '该通知链接不在允许范围内，已阻止打开'
    return
  }
  if (target.kind === 'internal') {
    if (router.currentRoute.value.fullPath !== target.path) await router.push(target.path)
  } else {
    window.location.assign(target.href)
  }
}

async function markAllRead(): Promise<void> {
  if (markingAll.value || unread.value <= 0) return
  notice.value = ''
  markingAll.value = true
  try {
    const result = await notificationsApi.markAllRead()
    if (result.updated === 0 && unread.value > 0) {
      // 本地未读数可能过期（例如另一端已读）：重新拉取一次对齐。
      await loadList(true)
    } else {
      const now = new Date().toISOString()
      items.value = items.value.map((item) => (item.readAt ? item : { ...item, readAt: now }))
      setUnreadCount(0)
    }
  } catch (err) {
    notice.value = errorMessage(err, '全部标为已读失败，请稍后再试')
  } finally {
    markingAll.value = false
  }
}

async function saveSubscription(): Promise<void> {
  if (saving.value || closingMails.value || !subLoaded.value) return
  subActionError.value = ''
  subNotice.value = ''
  if (!emailVerified.value && (form.newsEmail || form.feedbackEmail)) {
    subActionError.value = '当前账号没有已验证邮箱，不能开启邮件通知'
    return
  }
  saving.value = true
  try {
    const data = await notificationsApi.updateSubscription({
      newsInApp: form.newsInApp,
      newsEmail: emailVerified.value ? form.newsEmail : false,
      feedbackEmail: emailVerified.value ? form.feedbackEmail : false,
    })
    applySubscription(data)
    flashSubNotice('订阅设置已保存')
  } catch (err) {
    subActionError.value = errorMessage(err, '保存订阅设置失败，请稍后再试')
  } finally {
    saving.value = false
  }
}

async function closeAllEmails(): Promise<void> {
  if (closingMails.value || saving.value || !subLoaded.value) return
  subActionError.value = ''
  subNotice.value = ''
  closingMails.value = true
  try {
    const data = await notificationsApi.updateSubscription({ newsEmail: false, feedbackEmail: false })
    applySubscription(data)
    flashSubNotice('已关闭全部邮件通知，站内通知不受影响')
  } catch (err) {
    subActionError.value = errorMessage(err, '关闭邮件通知失败，请稍后再试')
  } finally {
    closingMails.value = false
  }
}

function resetView(): void {
  items.value = []
  total.value = 0
  loading.value = false
  loadingMore.value = false
  listError.value = ''
  notice.value = ''
  markingAll.value = false
  openingId.value = ''
  email.value = null
  emailVerified.value = false
  subscriptionUpdatedAt.value = null
  form.newsInApp = false
  form.newsEmail = false
  form.feedbackEmail = false
  subLoading.value = false
  subLoaded.value = false
  subError.value = ''
  saving.value = false
  closingMails.value = false
  subNotice.value = ''
  subActionError.value = ''
  if (subNoticeTimer !== undefined) {
    window.clearTimeout(subNoticeTimer)
    subNoticeTimer = undefined
  }
  setUnreadCount(0)
}

watch(isAuthed, (authed) => {
  if (authed) void loadAll()
  else resetView()
})

onMounted(async () => {
  const wasAuthed = auth.isAuthenticated
  try {
    await auth.restore()
  } catch {
    /* 登录态确认失败时按未登录展示 */
  }
  // 若 restore() 把未登录变为已登录，上面的 watch 会负责加载；
  // 若之前就已登录（store 已缓存），watch 不会触发，这里补一次加载。
  if (auth.isAuthenticated && wasAuthed) void loadAll()
})

onBeforeUnmount(() => {
  if (subNoticeTimer !== undefined) {
    window.clearTimeout(subNoticeTimer)
    subNoticeTimer = undefined
  }
})
</script>

<template>
  <PageHead
    crumb="通知中心"
    title="通知中心"
    sub="新内容更新、反馈回复与评论审核结果都会在这里提醒你；登录后还可以管理站内通知与邮件订阅偏好。"
  />

  <div class="container nt-page">
    <section v-if="initLoading" class="panel nt-guest" aria-busy="true">
      <div class="bd nt-guest-bd">
        <span class="nt-spinner" aria-hidden="true"></span>
        <p>正在确认登录状态…</p>
      </div>
    </section>

    <section v-else-if="!isAuthed" class="panel nt-guest">
      <div class="bd nt-guest-bd">
        <span class="nt-guest-icon" aria-hidden="true">🔔</span>
        <h2>登录后查看你的通知</h2>
        <p class="nt-guest-text">
          站内通知与订阅设置只对你的登录账号可见。登录后，有新内容、反馈回复或评论审核结果时会在这里提醒你。
        </p>
        <div class="nt-guest-actions">
          <RouterLink class="btn" :to="{ path: '/login', query: { redirect: '/notifications' } }">
            去登录
          </RouterLink>
          <RouterLink class="btn ghost" :to="{ path: '/register', query: { redirect: '/notifications' } }">
            注册账号
          </RouterLink>
        </div>
        <p class="tiny nt-guest-hint">在邮件中点击退订链接无需登录，可直接前往退订页面。</p>
      </div>
    </section>

    <template v-else>
      <div class="nt-head">
        <div class="nt-head-title">
          <h2>通知中心</h2>
          <span class="nt-unread-pill" :class="{ zero: unread === 0 }">
            {{ unread > 0 ? `未读 ${unread}` : '全部已读' }}
          </span>
        </div>
        <div class="nt-head-actions">
          <button
            type="button"
            class="btn ghost sm"
            :disabled="markingAll || unread === 0 || loading"
            @click="markAllRead"
          >
            {{ markingAll ? '处理中…' : '全部标为已读' }}
          </button>
        </div>
      </div>

      <p v-if="notice" class="nt-alert nt-alert-error" role="alert">{{ notice }}</p>

      <div class="nt-grid">
        <section class="panel nt-list-panel" aria-labelledby="nt-list-title">
          <div class="panel-h">
            <h3 id="nt-list-title">通知列表</h3>
            <span class="tiny nt-total">共 {{ total }} 条</span>
            <button type="button" class="nt-refresh" :disabled="loading" @click="loadList(true)">
              {{ loading ? '刷新中…' : '刷新' }}
            </button>
          </div>
          <div class="bd nt-list-bd" :aria-busy="loading">
            <div v-if="loading && items.length === 0" class="nt-state">
              <span class="nt-spinner" aria-hidden="true"></span>
              <p>正在加载通知…</p>
            </div>
            <div v-else-if="listError && items.length === 0" class="nt-state nt-state-error" role="alert">
              <p>{{ listError }}</p>
              <button type="button" class="btn ghost sm" @click="loadList(true)">重试</button>
            </div>
            <div v-else-if="items.length === 0" class="nt-state nt-empty">
              <span class="nt-empty-icon" aria-hidden="true">📭</span>
              <p class="nt-empty-title">暂无通知</p>
              <p class="tiny">发布新内容、反馈有新回复或评论审核有结果时，会在这里提醒你。</p>
            </div>
            <template v-else>
              <ul class="nt-items">
                <li v-for="item in items" :key="item.id">
                  <button
                    type="button"
                    class="nt-item"
                    :class="{ unread: !item.readAt, opening: openingId === item.id }"
                    :disabled="openingId === item.id"
                    @click="openNotification(item)"
                  >
                    <span class="nt-kind" :class="'kind-' + kindMeta(item.kind).tone" aria-hidden="true">
                      {{ kindMeta(item.kind).glyph }}
                    </span>
                    <span class="nt-item-main">
                      <span class="nt-item-top">
                        <span class="nt-tag" :class="'kind-' + kindMeta(item.kind).tone">
                          {{ kindMeta(item.kind).label }}
                        </span>
                        <span v-if="!item.readAt" class="nt-dot" aria-hidden="true"></span>
                        <span v-if="!item.readAt" class="nt-sr">未读</span>
                        <span class="nt-time">{{ formatTime(item.createdAt) }}</span>
                      </span>
                      <span class="nt-title">{{ item.title }}</span>
                      <span v-if="item.body" class="nt-body">{{ item.body }}</span>
                    </span>
                    <span v-if="item.link" class="nt-go" aria-hidden="true">查看 →</span>
                  </button>
                </li>
              </ul>
              <p v-if="listError" class="nt-inline-error" role="alert">{{ listError }}</p>
              <div v-if="hasMore" class="nt-more">
                <button type="button" class="btn ghost sm" :disabled="loadingMore" @click="loadMore">
                  {{ loadingMore ? '加载中…' : `加载更多（已显示 ${items.length} / ${total}）` }}
                </button>
              </div>
              <p v-else class="tiny nt-end">已显示全部 {{ total }} 条通知</p>
            </template>
          </div>
        </section>

        <div class="nt-side">
          <section class="panel" aria-labelledby="nt-sub-title">
            <div class="panel-h">
              <h3 id="nt-sub-title">订阅设置</h3>
              <button
                type="button"
                class="nt-refresh"
                :disabled="subLoading || saving || closingMails"
                @click="loadSubscription"
              >
                {{ subLoading ? '加载中…' : '刷新' }}
              </button>
            </div>
            <div class="bd nt-sub-bd">
              <div v-if="subLoading && !subLoaded" class="nt-state nt-state-sm">
                <span class="nt-spinner" aria-hidden="true"></span>
                <p>正在加载订阅设置…</p>
              </div>
              <div
                v-else-if="subError && !subLoaded"
                class="nt-state nt-state-error nt-state-sm"
                role="alert"
              >
                <p>{{ subError }}</p>
                <button type="button" class="btn ghost sm" @click="loadSubscription">重试</button>
              </div>
              <template v-else>
                <div class="nt-mailbox" :class="{ verified: emailVerified }">
                  <span class="nt-mailbox-label">通知邮箱</span>
                  <template v-if="emailVerified && email">
                    <b class="nt-mailbox-value">{{ email }}</b>
                    <span class="nt-mailbox-state">已验证</span>
                  </template>
                  <template v-else>
                    <b class="nt-mailbox-value muted">未绑定已验证邮箱</b>
                    <span class="nt-mailbox-state muted">邮件通知不可用</span>
                  </template>
                </div>
                <p v-if="!emailVerified" class="nt-note nt-note-warn">
                  当前账号没有已验证邮箱，无法开启邮件通知；站内通知仍可正常使用。站内通知不要求订阅开关，反馈回复与评论审核结果会直接送达通知中心。
                </p>

                <div class="nt-switches">
                  <label class="nt-switch">
                    <span class="nt-switch-text">
                      <b>站内内容更新通知</b>
                      <span>发布新内容时，在通知中心提醒你</span>
                    </span>
                    <span class="nt-switch-control">
                      <input
                        v-model="form.newsInApp"
                        type="checkbox"
                        role="switch"
                        :disabled="saving || closingMails || !subLoaded"
                      />
                      <span class="nt-slider" aria-hidden="true"></span>
                    </span>
                  </label>
                  <label class="nt-switch" :class="{ disabled: !emailVerified }">
                    <span class="nt-switch-text">
                      <b>内容更新邮件通知</b>
                      <span>新内容发布时，发送邮件到已验证邮箱</span>
                    </span>
                    <span class="nt-switch-control">
                      <input
                        v-model="form.newsEmail"
                        type="checkbox"
                        role="switch"
                        :disabled="!emailVerified || saving || closingMails || !subLoaded"
                      />
                      <span class="nt-slider" aria-hidden="true"></span>
                    </span>
                  </label>
                  <label class="nt-switch" :class="{ disabled: !emailVerified }">
                    <span class="nt-switch-text">
                      <b>反馈 / 评论处理邮件通知</b>
                      <span>反馈有新回复、评论有审核结果时发送邮件</span>
                    </span>
                    <span class="nt-switch-control">
                      <input
                        v-model="form.feedbackEmail"
                        type="checkbox"
                        role="switch"
                        :disabled="!emailVerified || saving || closingMails || !subLoaded"
                      />
                      <span class="nt-slider" aria-hidden="true"></span>
                    </span>
                  </label>
                </div>

                <p v-if="subError && subLoaded" class="nt-inline-error" role="alert">{{ subError }}</p>
                <p v-if="subActionError" class="nt-alert nt-alert-error nt-alert-sm" role="alert">
                  {{ subActionError }}
                </p>
                <p v-if="subNotice" class="nt-alert nt-alert-ok nt-alert-sm" role="status" aria-live="polite">
                  {{ subNotice }}
                </p>

                <div class="nt-sub-actions">
                  <button
                    type="button"
                    class="btn"
                    :disabled="saving || closingMails || !subLoaded"
                    @click="saveSubscription"
                  >
                    {{ saving ? '保存中…' : '保存订阅设置' }}
                  </button>
                </div>
                <p v-if="subscriptionUpdatedAt" class="tiny nt-updated">
                  上次更新：{{ formatTime(subscriptionUpdatedAt) }}
                </p>
              </template>
            </div>
          </section>

          <section class="panel" aria-labelledby="nt-unsub-title">
            <div class="panel-h">
              <h3 id="nt-unsub-title">退订管理</h3>
            </div>
            <div class="bd nt-unsub-bd">
              <p class="nt-unsub-text">
                可以在这里一键关闭全部邮件通知，也可以单独关闭上面的邮件开关后保存。站内通知不受影响。
              </p>
              <button
                type="button"
                class="btn ghost nt-close-mails"
                :disabled="closingMails || saving || !subLoaded || !mailEnabled"
                @click="closeAllEmails"
              >
                {{ closingMails ? '处理中…' : '一键关闭全部邮件通知' }}
              </button>
              <p class="tiny nt-unsub-hint">
                每封通知邮件底部都带有免登录退订链接（随机 token），点击后会打开退订确认页，不会自动退订。
              </p>
            </div>
          </section>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.nt-page {
  padding-top: 8px;
  padding-bottom: 44px;
}

.nt-page .btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.nt-guest {
  max-width: 640px;
  margin: 28px auto 0;
}

.nt-guest .bd.nt-guest-bd {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 42px 28px;
  text-align: center;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.8;
}

.nt-guest-bd p {
  margin: 0;
}

.nt-guest-icon {
  display: inline-grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--blue-soft);
  font-size: 25px;
}

.nt-guest-bd h2 {
  margin: 4px 0 0;
  color: var(--ink);
  font-size: 22px;
  letter-spacing: -0.3px;
}

.nt-guest-text {
  max-width: 460px;
  line-height: 1.85;
}

.nt-guest-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 6px;
}

.nt-guest-hint {
  line-height: 1.7;
}

.nt-spinner {
  display: inline-block;
  width: 22px;
  height: 22px;
  border: 2px solid rgba(23, 63, 122, 0.18);
  border-top-color: var(--blue);
  border-radius: 50%;
  animation: nt-spin 0.8s linear infinite;
}

@keyframes nt-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .nt-spinner {
    animation-duration: 2.4s;
  }
}

.nt-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  margin: 24px 0 14px;
}

.nt-head-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.nt-head-title h2 {
  margin: 0;
  color: var(--ink);
  font-size: 22px;
  letter-spacing: -0.3px;
  line-height: 1.4;
}

.nt-unread-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--orange-soft);
  color: #8a4c14;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.7;
  white-space: nowrap;
}

.nt-unread-pill.zero {
  background: #eaf4ed;
  color: #2f6b45;
}

.nt-head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nt-alert {
  margin: 0 0 12px;
  padding: 9px 12px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.nt-alert-error {
  border: 1px solid rgba(180, 60, 40, 0.24);
  background: rgba(251, 233, 227, 0.72);
  color: #a33a24;
}

.nt-alert-ok {
  border: 1px solid rgba(60, 154, 98, 0.26);
  background: #eef8f1;
  color: #237a4b;
}

.nt-alert-sm {
  margin: 10px 0 0;
}

.nt-inline-error {
  margin: 10px 0 0;
  color: #a33a24;
  font-size: 12.5px;
  line-height: 1.7;
}

.nt-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(300px, 1fr);
  gap: 20px;
  align-items: start;
}

.nt-side {
  display: grid;
  gap: 20px;
  min-width: 0;
}

.nt-list-panel,
.nt-side .panel {
  min-width: 0;
}

.nt-total {
  white-space: nowrap;
}

.nt-refresh {
  margin-left: auto;
  padding: 2px 4px;
  border-radius: 6px;
  color: var(--blue);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.nt-refresh:hover:not(:disabled) {
  text-decoration: underline;
}

.nt-refresh:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.nt-refresh:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
}

.nt-list-bd {
  padding-top: 2px;
}

.nt-state {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 40px 16px;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.8;
  text-align: center;
}

.nt-state p {
  margin: 0;
}

.nt-state-sm {
  padding: 20px 10px;
}

.nt-state-error {
  color: #a33a24;
}

.nt-empty-icon {
  font-size: 30px;
  line-height: 1.2;
}

.nt-empty-title {
  color: var(--ink);
  font-size: 14px;
  font-weight: 700;
}

.nt-items {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.nt-item {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  width: 100%;
  padding: 12px;
  border: 1px solid #e9e2d5;
  border-radius: 12px;
  background: #fffefb;
  color: var(--ink);
  text-align: left;
  overflow-wrap: anywhere;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    box-shadow 0.15s ease;
}

.nt-item:hover:not(:disabled) {
  border-color: #c9d8f3;
  background: #fbfdff;
}

.nt-item.unread {
  border-color: rgba(23, 63, 122, 0.26);
  background: #f8fbff;
  box-shadow: inset 3px 0 0 var(--blue);
}

.nt-item:disabled {
  opacity: 0.72;
  cursor: progress;
}

.nt-item:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
}

.nt-kind {
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
}

.nt-kind.kind-news {
  background: var(--blue-soft);
  color: var(--blue);
}

.nt-kind.kind-feedback {
  background: var(--orange-soft);
  color: #8a4c14;
}

.nt-kind.kind-comment {
  background: #e7f3ec;
  color: #2f6b45;
}

.nt-kind.kind-system {
  background: #efeaf8;
  color: #5a4a8a;
}

.nt-item-main {
  display: grid;
  flex: 1 1 auto;
  gap: 4px;
  min-width: 0;
}

.nt-item-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.nt-tag {
  display: inline-flex;
  align-items: center;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.7;
  white-space: nowrap;
}

.nt-tag.kind-news {
  background: var(--blue-soft);
  color: var(--blue);
}

.nt-tag.kind-feedback {
  background: var(--orange-soft);
  color: #8a4c14;
}

.nt-tag.kind-comment {
  background: #e7f3ec;
  color: #2f6b45;
}

.nt-tag.kind-system {
  background: #efeaf8;
  color: #5a4a8a;
}

.nt-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #cf4a2b;
}

.nt-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.nt-time {
  margin-left: auto;
  color: var(--mute);
  font-size: 11px;
  line-height: 1.7;
  white-space: nowrap;
}

.nt-title {
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.55;
}

.nt-item.unread .nt-title {
  color: var(--blue);
  font-weight: 700;
}

.nt-body {
  display: -webkit-box;
  overflow: hidden;
  color: var(--sub);
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-line;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
}

.nt-go {
  flex: 0 0 auto;
  align-self: center;
  color: var(--blue);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.nt-more {
  display: flex;
  justify-content: center;
  margin-top: 14px;
}

.nt-end {
  margin: 14px 0 0;
  text-align: center;
}

.nt-mailbox {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 10px 12px;
  border: 1px solid #ece3d4;
  border-radius: 10px;
  background: #f7f4ec;
  font-size: 12.5px;
  line-height: 1.6;
}

.nt-mailbox.verified {
  border-color: rgba(23, 63, 122, 0.14);
  background: var(--blue-soft);
}

.nt-mailbox-label {
  color: var(--sub);
}

.nt-mailbox-value {
  min-width: 0;
  color: var(--ink);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.nt-mailbox-value.muted {
  color: var(--mute);
  font-weight: 500;
}

.nt-mailbox-state {
  margin-left: auto;
  padding: 1px 8px;
  border-radius: 999px;
  background: #fff;
  color: var(--blue);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.7;
  white-space: nowrap;
}

.nt-mailbox-state.muted {
  color: var(--mute);
}

.nt-note {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.75;
}

.nt-note-warn {
  padding: 8px 10px;
  border-left: 3px solid var(--orange);
  border-radius: 0 8px 8px 0;
  background: var(--orange-soft);
  color: #82501b;
}

.nt-switches {
  display: grid;
  margin-top: 12px;
}

.nt-switch {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0;
  border-top: 1px solid #f2f5fa;
  cursor: pointer;
}

.nt-switch:first-child {
  border-top: 0;
}

.nt-switch-text {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.nt-switch-text b {
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
}

.nt-switch-text span {
  color: var(--sub);
  font-size: 11.5px;
  line-height: 1.65;
}

.nt-switch.disabled {
  cursor: not-allowed;
}

.nt-switch.disabled .nt-switch-text b {
  color: var(--mute);
}

.nt-switch.disabled .nt-switch-text span {
  color: #aaa396;
}

.nt-switch-control {
  position: relative;
  flex: 0 0 auto;
  width: 40px;
  height: 22px;
  margin-top: 2px;
}

.nt-switch-control input {
  position: absolute;
  inset: 0;
  z-index: 2;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.nt-switch-control input:disabled {
  cursor: not-allowed;
}

.nt-slider {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: #d8d2c6;
  transition: background 0.15s ease;
}

.nt-slider::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(52, 43, 28, 0.25);
  transition: transform 0.15s ease;
}

.nt-switch-control input:checked + .nt-slider {
  background: var(--blue);
}

.nt-switch-control input:checked + .nt-slider::after {
  transform: translateX(18px);
}

.nt-switch-control input:focus-visible + .nt-slider {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
}

.nt-switch.disabled .nt-slider {
  opacity: 0.55;
}

.nt-sub-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 14px;
}

.nt-sub-actions .btn {
  width: 100%;
}

.nt-updated {
  margin: 10px 0 0;
  line-height: 1.6;
}

.nt-unsub-text {
  margin: 0 0 12px;
  color: var(--sub);
  font-size: 12.5px;
  line-height: 1.8;
}

.nt-close-mails {
  width: 100%;
}

.nt-unsub-hint {
  margin: 12px 0 0;
  line-height: 1.75;
}

@media (max-width: 980px) {
  .nt-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }

  .nt-side {
    gap: 16px;
  }

  .nt-head {
    margin-top: 18px;
  }
}

@media (max-width: 560px) {
  .nt-page {
    padding-bottom: 18px;
  }

  .nt-guest .bd.nt-guest-bd {
    padding: 32px 16px;
  }

  .nt-head-title h2 {
    font-size: 20px;
  }

  .nt-head-actions {
    width: 100%;
  }

  .nt-head-actions .btn {
    width: 100%;
  }

  .nt-item {
    gap: 9px;
    padding: 11px 10px;
  }

  .nt-kind {
    width: 30px;
    height: 30px;
    border-radius: 9px;
    font-size: 12px;
  }

  .nt-go {
    display: none;
  }

  .nt-time {
    margin-left: 0;
    width: 100%;
  }

  .nt-mailbox-state {
    margin-left: 0;
  }
}
</style>
