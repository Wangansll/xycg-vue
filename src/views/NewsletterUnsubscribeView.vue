<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageHead from '../components/PageHead.vue'
import { http } from '../api/client'
import { errorMessage } from '../lib/errors'

type Stage = 'confirm' | 'submitting' | 'done' | 'error'

interface UnsubscribeResponse {
  ok?: boolean
  unsubscribed?: boolean
  alreadyUnsubscribed?: boolean
}

const route = useRoute()
const stage = ref<Stage>('confirm')
const error = ref('')
const alreadyUnsubscribed = ref(false)

const token = computed(() => {
  const raw = route.query.token
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value.trim() : ''
})

/** 与后端退订令牌形态一致：crypto.randomBytes(24).toString('hex') → 48 位小写十六进制。 */
const tokenLooksValid = computed(() => /^[a-f0-9]{48}$/.test(token.value))

// 同一页面内 query 变化（浏览器前进 / 后退）时回到待确认状态；不会自动发起退订请求。
watch(token, () => {
  stage.value = 'confirm'
  error.value = ''
  alreadyUnsubscribed.value = false
})

/**
 * 只有用户主动点击按钮才会调用退订接口。
 * 不在 onMounted 自动 POST：部分邮件客户端会预取链接，自动退订会替代本人操作。
 */
async function unsubscribe(): Promise<void> {
  if (stage.value === 'submitting' || stage.value === 'done') return
  error.value = ''
  if (!tokenLooksValid.value) {
    stage.value = 'error'
    error.value = '退订链接无效或已失效，请点击更新邮件底部的完整退订链接'
    return
  }
  stage.value = 'submitting'
  try {
    const { data } = await http.post<UnsubscribeResponse>('/newsletter/unsubscribe', { token: token.value })
    alreadyUnsubscribed.value = Boolean(data?.alreadyUnsubscribed)
    stage.value = 'done'
  } catch (err) {
    stage.value = 'error'
    error.value = errorMessage(err, '退订失败，请稍后再试')
  }
}
</script>

<template>
  <PageHead
    crumb="退订邮件订阅"
    title="退订邮件订阅"
    sub="确认后，将不再收到数科云栖校园通过匿名邮件订阅发送的新内容更新邮件。"
  />

  <div class="container nlu-page">
    <section class="panel nlu-card">
      <div class="bd nlu-bd">
        <template v-if="!token">
          <div class="nlu-icon warn" aria-hidden="true">!</div>
          <h2>退订链接不完整</h2>
          <p class="nlu-lead">
            链接中缺少退订令牌，无法处理。请直接点击更新邮件底部的完整退订链接；如果已经找不到原邮件，可重新订阅后再通过新邮件退订。
          </p>
          <div class="nlu-actions">
            <RouterLink class="btn" to="/newsletter">前往邮件订阅</RouterLink>
            <RouterLink class="btn ghost" to="/home">返回首页</RouterLink>
          </div>
        </template>

        <template v-else-if="!tokenLooksValid">
          <div class="nlu-icon warn" aria-hidden="true">!</div>
          <h2>退订链接无效或已失效</h2>
          <p class="nlu-lead">
            这个退订链接不完整或格式不正确。请直接点击更新邮件底部的完整退订链接；如果链接已失效，可重新订阅或等待下一封内容更新邮件。
          </p>
          <div class="nlu-actions">
            <RouterLink class="btn" to="/newsletter">前往邮件订阅</RouterLink>
            <RouterLink class="btn ghost" to="/home">返回首页</RouterLink>
          </div>
        </template>

        <template v-else-if="stage === 'done'">
          <div class="nlu-icon ok" aria-hidden="true">✓</div>
          <h2>已退订</h2>
          <p class="nlu-lead">
            <template v-if="alreadyUnsubscribed">这个邮箱此前已经退订，无需重复操作。</template>
            <template v-else>已退订成功。</template>
            后续不会再收到「数科云栖校园」的新内容更新邮件。
          </p>
          <ul class="nlu-points">
            <li>退订立即生效，无需登录；</li>
            <li>只停止匿名邮件订阅的内容更新邮件，不影响账号的站内通知或账号邮件订阅；</li>
            <li>如果以后想继续接收，可以重新订阅（需要再次点击确认邮件里的链接）。</li>
          </ul>
          <div class="nlu-actions">
            <RouterLink class="btn" to="/newsletter">重新订阅</RouterLink>
            <RouterLink class="btn ghost" to="/home">返回首页</RouterLink>
          </div>
        </template>

        <template v-else>
          <div class="nlu-icon" aria-hidden="true">✉</div>
          <h2>确认退订</h2>
          <p class="nlu-lead">你正在退订「数科云栖校园」通过匿名邮件订阅发送的新内容更新邮件。</p>
          <ul class="nlu-points">
            <li>确认后立即生效，无需登录；</li>
            <li>只停止匿名邮件订阅的内容更新邮件，不影响账号的站内通知或账号邮件订阅；</li>
            <li>之后仍可随时重新订阅。</li>
          </ul>
          <p v-if="stage === 'error' && error" class="nlu-error" role="alert">{{ error }}</p>
          <div class="nlu-actions">
            <button
              type="button"
              class="btn nlu-confirm"
              :disabled="stage === 'submitting'"
              @click="unsubscribe"
            >
              {{ stage === 'submitting' ? '正在退订…' : '确认退订' }}
            </button>
            <RouterLink class="btn ghost" to="/home">暂不退订</RouterLink>
          </div>
          <p v-if="stage === 'error'" class="tiny nlu-hint">
            如果链接已失效，可<RouterLink class="nlu-link" to="/newsletter">重新提交订阅</RouterLink
            >，或继续使用更新邮件底部的退订链接。
          </p>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.nlu-page {
  padding-top: 8px;
  padding-bottom: 44px;
}

.nlu-card {
  max-width: 620px;
  margin: 28px auto 0;
}

.nlu-card .bd.nlu-bd {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 40px 30px;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.8;
  text-align: center;
}

.nlu-bd p {
  margin: 0;
}

.nlu-icon {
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

.nlu-icon.ok {
  background: #e7f3ec;
  color: #237a4b;
}

.nlu-icon.warn {
  background: var(--orange-soft);
  color: #8a4c14;
}

.nlu-bd h2 {
  margin: 6px 0 0;
  color: var(--ink);
  font-size: 22px;
  letter-spacing: -0.3px;
}

.nlu-lead {
  max-width: 480px;
  line-height: 1.85;
  overflow-wrap: anywhere;
}

.nlu-points {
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

.nlu-points li::before {
  content: '· ';
  color: var(--orange);
  font-weight: 700;
}

.nlu-error {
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

.nlu-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  width: 100%;
  margin-top: 10px;
}

.nlu-actions .btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.nlu-hint {
  margin-top: 6px !important;
  line-height: 1.75;
}

.nlu-link {
  color: var(--blue);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}

@media (max-width: 560px) {
  .nlu-page {
    padding-bottom: 18px;
  }

  .nlu-card {
    margin-top: 18px;
  }

  .nlu-card .bd.nlu-bd {
    padding: 32px 16px;
  }

  .nlu-bd h2 {
    font-size: 20px;
  }

  .nlu-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .nlu-actions .btn {
    width: 100%;
  }
}
</style>
