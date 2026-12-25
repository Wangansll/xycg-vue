<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageHead from '../components/PageHead.vue'
import { http } from '../api/client'
import { errorMessage } from '../lib/errors'

type Stage = 'confirm' | 'submitting' | 'done' | 'error'

interface ConfirmResponse {
  ok?: boolean
  confirmed?: boolean
  alreadyConfirmed?: boolean
}

const route = useRoute()
const stage = ref<Stage>('confirm')
const error = ref('')
const alreadyConfirmed = ref(false)

const token = computed(() => {
  const raw = route.query.token
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value.trim() : ''
})

/** 与后端确认令牌形态一致：crypto.randomBytes(24).toString('hex') → 48 位小写十六进制。 */
const tokenLooksValid = computed(() => /^[a-f0-9]{48}$/.test(token.value))

// 同一页面内 query 变化（浏览器前进 / 后退）时回到待确认状态；不会自动发起确认请求。
watch(token, () => {
  stage.value = 'confirm'
  error.value = ''
  alreadyConfirmed.value = false
})

/**
 * 只有用户主动点击按钮才会调用确认接口。
 * 不在 onMounted 自动 POST：部分邮件客户端会预取链接，自动确认会替代本人完成 double opt-in。
 */
async function confirm(): Promise<void> {
  if (stage.value === 'submitting' || stage.value === 'done') return
  error.value = ''
  if (!tokenLooksValid.value) {
    stage.value = 'error'
    error.value = '确认链接无效或已失效，请重新提交订阅获取新的确认邮件'
    return
  }
  stage.value = 'submitting'
  try {
    const { data } = await http.post<ConfirmResponse>('/newsletter/confirm', { token: token.value })
    alreadyConfirmed.value = Boolean(data?.alreadyConfirmed)
    stage.value = 'done'
  } catch (err) {
    stage.value = 'error'
    error.value = errorMessage(err, '确认失败，请稍后再试')
  }
}
</script>

<template>
  <PageHead
    crumb="确认邮件订阅"
    title="确认邮件订阅"
    sub="确认后才会开始接收数科云栖校园的新内容更新邮件。"
  />

  <div class="container nlc-page">
    <section class="panel nlc-card">
      <div class="bd nlc-bd">
        <template v-if="!token">
          <div class="nlc-icon warn" aria-hidden="true">!</div>
          <h2>确认链接不完整</h2>
          <p class="nlc-lead">
            链接中缺少确认令牌，无法完成订阅确认。请直接点击确认邮件里的完整链接，或重新提交订阅以获取新的确认邮件。
          </p>
          <div class="nlc-actions">
            <RouterLink class="btn" to="/newsletter">重新提交订阅</RouterLink>
            <RouterLink class="btn ghost" to="/home">返回首页</RouterLink>
          </div>
        </template>

        <template v-else-if="!tokenLooksValid">
          <div class="nlc-icon warn" aria-hidden="true">!</div>
          <h2>确认链接无效或已失效</h2>
          <p class="nlc-lead">
            这个确认链接不完整或格式不正确。请直接点击确认邮件里的完整链接；如果链接已失效，可重新提交订阅获取新的确认邮件。
          </p>
          <div class="nlc-actions">
            <RouterLink class="btn" to="/newsletter">重新提交订阅</RouterLink>
            <RouterLink class="btn ghost" to="/home">返回首页</RouterLink>
          </div>
        </template>

        <template v-else-if="stage === 'done'">
          <div class="nlc-icon ok" aria-hidden="true">✓</div>
          <h2>邮件订阅已确认</h2>
          <p class="nlc-lead">
            <template v-if="alreadyConfirmed">这个邮箱的邮件订阅此前已经确认，无需重复操作。</template>
            <template v-else>已确认订阅成功。后续有新内容发布时，我们会通过邮件通知你。</template>
          </p>
          <ul class="nlc-points">
            <li>每封更新邮件底部都附带退订链接，可随时退订；</li>
            <li>站内通知与账号邮件订阅可在通知中心管理，它与本次匿名订阅相互独立。</li>
          </ul>
          <div class="nlc-actions">
            <RouterLink class="btn" to="/home">返回首页</RouterLink>
            <RouterLink class="btn ghost" to="/newsletter">了解邮件订阅</RouterLink>
          </div>
        </template>

        <template v-else>
          <div class="nlc-icon" aria-hidden="true">✉</div>
          <h2>确认邮件订阅</h2>
          <p class="nlc-lead">
            你正在确认订阅「数科云栖校园」的新内容更新邮件。点击下方按钮后，订阅才会正式生效。
          </p>
          <ul class="nlc-points">
            <li>确认后，有新内容发布时会通过邮件通知你；</li>
            <li>无需登录，确认仅对你收到的这个订阅生效；</li>
            <li>确认前不会收到内容更新邮件。</li>
          </ul>
          <p v-if="stage === 'error' && error" class="nlc-error" role="alert">{{ error }}</p>
          <div class="nlc-actions">
            <button type="button" class="btn nlc-confirm" :disabled="stage === 'submitting'" @click="confirm">
              {{ stage === 'submitting' ? '正在确认…' : '确认邮件订阅' }}
            </button>
            <RouterLink class="btn ghost" to="/home">暂不确认</RouterLink>
          </div>
          <p v-if="stage === 'error'" class="tiny nlc-hint">
            如果链接已失效，可<RouterLink class="nlc-link" to="/newsletter">重新提交订阅</RouterLink
            >，我们会发送新的确认邮件。
          </p>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.nlc-page {
  padding-top: 8px;
  padding-bottom: 44px;
}

.nlc-card {
  max-width: 620px;
  margin: 28px auto 0;
}

.nlc-card .bd.nlc-bd {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 40px 30px;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.8;
  text-align: center;
}

.nlc-bd p {
  margin: 0;
}

.nlc-icon {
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

.nlc-icon.ok {
  background: #e7f3ec;
  color: #237a4b;
}

.nlc-icon.warn {
  background: var(--orange-soft);
  color: #8a4c14;
}

.nlc-bd h2 {
  margin: 6px 0 0;
  color: var(--ink);
  font-size: 22px;
  letter-spacing: -0.3px;
}

.nlc-lead {
  max-width: 480px;
  line-height: 1.85;
  overflow-wrap: anywhere;
}

.nlc-points {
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

.nlc-points li::before {
  content: '· ';
  color: var(--orange);
  font-weight: 700;
}

.nlc-error {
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

.nlc-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  width: 100%;
  margin-top: 10px;
}

.nlc-actions .btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.nlc-hint {
  margin-top: 6px !important;
  line-height: 1.75;
}

.nlc-link {
  color: var(--blue);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}

@media (max-width: 560px) {
  .nlc-page {
    padding-bottom: 18px;
  }

  .nlc-card {
    margin-top: 18px;
  }

  .nlc-card .bd.nlc-bd {
    padding: 32px 16px;
  }

  .nlc-bd h2 {
    font-size: 20px;
  }

  .nlc-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .nlc-actions .btn {
    width: 100%;
  }
}
</style>
