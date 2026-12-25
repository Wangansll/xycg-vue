<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageHead from '../components/PageHead.vue'
import { notificationsApi } from '../api/notifications'
import type { UnsubscribeType } from '../api/notifications'
import { errorMessage } from '../lib/errors'
import { useAuthStore } from '../stores/auth'

type Stage = 'confirm' | 'submitting' | 'done' | 'error'

const TYPE_LABELS: Record<UnsubscribeType, string> = {
  news: '内容更新邮件通知',
  feedback: '反馈 / 评论处理邮件通知',
  all: '全部邮件通知（内容更新 + 反馈 / 评论处理）',
}

const route = useRoute()
const auth = useAuthStore()

const stage = ref<Stage>('confirm')
const error = ref('')
const result = ref<{ newsEmail: boolean; feedbackEmail: boolean } | null>(null)

const token = computed(() => {
  const raw = route.query.token
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value.trim() : ''
})

const type = computed<UnsubscribeType>(() => {
  const raw = route.query.type
  const value = Array.isArray(raw) ? raw[0] : raw
  if (value === 'news' || value === 'feedback' || value === 'all') return value
  return 'all'
})

/** 与后端 token 形态保持一致：随机 base64url 字符，8-64 位；格式不对的链接直接提示，不调用接口。 */
const tokenLooksValid = computed(() => /^[A-Za-z0-9_-]{8,64}$/.test(token.value))
const typeLabel = computed(() => TYPE_LABELS[type.value])
const manageLink = computed(() =>
  auth.isAuthenticated ? '/notifications' : { path: '/login', query: { redirect: '/notifications' } },
)
const manageLabel = computed(() => (auth.isAuthenticated ? '前往通知中心重新开启' : '登录后重新开启'))

// 同一页面内 query 变化（例如浏览器前进/后退）时回到待确认状态；不会自动发起退订请求。
watch([token, type], () => {
  stage.value = 'confirm'
  error.value = ''
  result.value = null
})

async function confirmUnsubscribe(): Promise<void> {
  if (stage.value === 'submitting') return
  if (!tokenLooksValid.value || !token.value) {
    stage.value = 'error'
    error.value = '退订链接不完整或已失效，请点击邮件底部的完整退订链接'
    return
  }
  stage.value = 'submitting'
  error.value = ''
  try {
    const data = await notificationsApi.unsubscribe(token.value, type.value)
    result.value = {
      newsEmail: Boolean(data.subscription?.newsEmail),
      feedbackEmail: Boolean(data.subscription?.feedbackEmail),
    }
    stage.value = 'done'
  } catch (err) {
    stage.value = 'error'
    error.value = errorMessage(err, '退订失败，请稍后再试')
  }
}

onMounted(() => {
  // 仅用于决定“重新开启”按钮跳通知中心还是先登录；未登录也不影响退订本身。
  void auth.restore()
})
</script>

<template>
  <PageHead
    crumb="退订邮件通知"
    title="退订邮件通知"
    sub="确认后，我们将停止向你的账号发送相应类别的通知邮件；站内通知不受影响。"
  />

  <div class="container unsub-page">
    <section class="panel unsub-card">
      <div class="bd unsub-bd">
        <template v-if="!tokenLooksValid">
          <div class="unsub-icon warn" aria-hidden="true">!</div>
          <h2>退订链接不完整</h2>
          <p class="unsub-lead">
            链接中缺少有效的退订令牌，无法处理。请直接点击邮件底部的完整退订链接，或登录后在「通知中心 →
            订阅设置」中关闭邮件通知。
          </p>
          <div class="unsub-actions">
            <RouterLink class="btn" :to="manageLink">
              {{ auth.isAuthenticated ? '前往通知中心' : '登录后管理订阅' }}
            </RouterLink>
            <RouterLink class="btn ghost" to="/home">返回首页</RouterLink>
          </div>
        </template>

        <template v-else-if="stage === 'done'">
          <div class="unsub-icon ok" aria-hidden="true">✓</div>
          <h2>已退订</h2>
          <p class="unsub-lead">
            已关闭：<b>{{ typeLabel }}</b
            >。后续不会再收到该类通知邮件，站内通知不受影响。
          </p>
          <div v-if="result" class="unsub-state-list" aria-label="当前邮件通知状态">
            <span class="unsub-state" :class="{ off: !result.newsEmail }">
              内容更新邮件：{{ result.newsEmail ? '开启' : '已关闭' }}
            </span>
            <span class="unsub-state" :class="{ off: !result.feedbackEmail }">
              反馈 / 评论处理邮件：{{ result.feedbackEmail ? '开启' : '已关闭' }}
            </span>
          </div>
          <p class="tiny unsub-hint">如需重新开启，请登录后在「通知中心 → 订阅设置」中打开对应邮件开关。</p>
          <div class="unsub-actions">
            <RouterLink class="btn" :to="manageLink">{{ manageLabel }}</RouterLink>
            <RouterLink class="btn ghost" to="/home">返回首页</RouterLink>
          </div>
        </template>

        <template v-else>
          <div class="unsub-icon" aria-hidden="true">✉</div>
          <h2>确认退订</h2>
          <p class="unsub-lead">
            你正在通过邮件中的专属链接关闭：<b>{{ typeLabel }}</b
            >。
          </p>
          <ul class="unsub-points">
            <li>确认后立即生效，无需登录；</li>
            <li>只关闭邮件通知，站内通知不受影响；</li>
            <li>之后登录仍可在「通知中心 → 订阅设置」中重新开启。</li>
          </ul>
          <p v-if="stage === 'error' && error" class="unsub-error" role="alert">{{ error }}</p>
          <div class="unsub-actions">
            <button
              type="button"
              class="btn unsub-confirm"
              :disabled="stage === 'submitting'"
              @click="confirmUnsubscribe"
            >
              {{ stage === 'submitting' ? '正在退订…' : '确认退订' }}
            </button>
            <RouterLink class="btn ghost" to="/home">暂不退订</RouterLink>
          </div>
          <p v-if="stage === 'error'" class="tiny unsub-hint">
            如果链接已失效，可<RouterLink class="unsub-link" :to="manageLink"
              >登录后在通知中心管理订阅</RouterLink
            >。
          </p>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.unsub-page {
  padding-top: 8px;
  padding-bottom: 44px;
}

.unsub-card {
  max-width: 620px;
  margin: 28px auto 0;
}

.unsub-card .bd.unsub-bd {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 40px 30px;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.8;
  text-align: center;
}

.unsub-bd p {
  margin: 0;
}

.unsub-icon {
  display: inline-grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 24px;
  font-weight: 700;
  line-height: 1;
}

.unsub-icon.ok {
  background: #e7f3ec;
  color: #237a4b;
}

.unsub-icon.warn {
  background: var(--orange-soft);
  color: #8a4c14;
}

.unsub-bd h2 {
  margin: 6px 0 0;
  color: var(--ink);
  font-size: 22px;
  letter-spacing: -0.3px;
}

.unsub-lead {
  max-width: 480px;
  line-height: 1.85;
}

.unsub-lead b {
  color: var(--blue);
  font-weight: 700;
}

.unsub-points {
  display: grid;
  gap: 4px;
  max-width: 460px;
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
  color: var(--sub);
  font-size: 12.5px;
  line-height: 1.75;
  text-align: left;
}

.unsub-points li::before {
  content: '· ';
  color: var(--orange);
  font-weight: 700;
}

.unsub-error {
  width: 100%;
  max-width: 480px;
  padding: 9px 12px;
  border: 1px solid rgba(180, 60, 40, 0.24);
  border-radius: 10px;
  background: rgba(251, 233, 227, 0.72);
  color: #a33a24;
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.unsub-state-list {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 2px;
}

.unsub-state {
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.8;
}

.unsub-state.off {
  background: #f1ede4;
  color: var(--sub);
}

.unsub-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  width: 100%;
  margin-top: 10px;
}

.unsub-actions .btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.unsub-hint {
  margin-top: 6px !important;
  line-height: 1.75;
}

.unsub-link {
  color: var(--blue);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}

@media (max-width: 560px) {
  .unsub-page {
    padding-bottom: 18px;
  }

  .unsub-card {
    margin-top: 18px;
  }

  .unsub-card .bd.unsub-bd {
    padding: 32px 16px;
  }

  .unsub-bd h2 {
    font-size: 20px;
  }

  .unsub-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .unsub-actions .btn {
    width: 100%;
  }
}
</style>
