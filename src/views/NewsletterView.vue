<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import PageHead from '../components/PageHead.vue'
import { http } from '../api/client'
import { errorMessage } from '../lib/errors'
import { useAuthStore } from '../stores/auth'

interface SubscribeResponse {
  ok?: boolean
  message?: string
}

const EMAIL_MAX = 190
const FALLBACK_SUCCESS = '如果该邮箱可订阅，确认邮件已发送，请查收并点击确认链接。'

const auth = useAuthStore()
const email = ref('')
const submitting = ref(false)
const submitted = ref(false)
const successMessage = ref('')
const error = ref('')
const emailInput = ref<HTMLInputElement | null>(null)

/** 只用于展示“已登录用户可在通知中心管理账号订阅”的提示，不会读取或预填任何邮箱。 */
const accountName = computed(() => {
  const user = auth.user
  if (!user) return ''
  return user.name || user.username || ''
})

function hasControlOrSpace(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0
    if (code <= 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) return true
    if (/\s/.test(ch)) return true
  }
  return false
}

/** 与 server/newsletter.cjs 的邮箱校验保持一致：≤190、单个 @、域名含点、不含空白 / 控制字符。 */
function emailProblem(value: string): string {
  if (!value) return '请输入邮箱地址'
  if (value.length > EMAIL_MAX) return `邮箱地址过长（最多 ${EMAIL_MAX} 个字符）`
  if (hasControlOrSpace(value)) return '邮箱地址不能包含空白或控制字符'
  const parts = value.split('@')
  if (parts.length !== 2) return '请输入正确的邮箱地址（需要包含且只包含一个 @）'
  const local = parts[0]
  const domain = parts[1]
  if (!local || !domain) return '请输入正确的邮箱地址'
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return '请输入正确的邮箱地址（域名需包含点）'
  }
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return '请输入正确的邮箱地址'
  return ''
}

async function submit(): Promise<void> {
  if (submitting.value) return
  error.value = ''
  const value = email.value.trim().toLowerCase()
  const problem = emailProblem(value)
  if (problem) {
    error.value = problem
    return
  }
  submitting.value = true
  try {
    const { data } = await http.post<SubscribeResponse>('/newsletter/subscribe', { email: value })
    const message = data?.message
    successMessage.value = typeof message === 'string' && message.trim() ? message.trim() : FALLBACK_SUCCESS
    email.value = ''
    submitted.value = true
  } catch (err) {
    error.value = errorMessage(err, '订阅请求失败，请稍后再试')
  } finally {
    submitting.value = false
  }
}

async function subscribeAnother(): Promise<void> {
  submitted.value = false
  successMessage.value = ''
  error.value = ''
  await nextTick()
  emailInput.value?.focus()
}

watch(email, () => {
  if (error.value) error.value = ''
})

onMounted(() => {
  // 仅用于显示已登录提示；未登录或账号服务不可用时仍可正常订阅。
  void auth.restore()
})
</script>

<template>
  <PageHead crumb="邮件订阅" title="邮件订阅" sub="无需账号，用邮箱接收数科云栖校园的新内容更新。" />

  <div class="container nl-page">
    <div class="nl-grid">
      <aside class="nl-aside">
        <span class="eyebrow">不错过校园新内容</span>
        <h2>留个邮箱，<br /><span>新内容发到你的收件箱。</span></h2>
        <p class="nl-lead">
          无需注册账号，填写常用邮箱即可订阅「数科云栖校园」的新内容更新邮件。提交后请查收确认邮件，点击确认链接后订阅才会生效。
        </p>
        <ul class="nl-points">
          <li><b>01</b><span>填写邮箱并提交，我们会发送一封确认邮件</span></li>
          <li><b>02</b><span>点击确认邮件里的链接，完成双重确认（double opt-in）</span></li>
          <li><b>03</b><span>之后有新内容发布时，会通过邮件通知你</span></li>
        </ul>
        <p class="nl-note">
          邮箱只用于发送内容更新邮件，可随时通过更新邮件底部的退订链接退订；未点击确认的邮箱不会收到内容更新。
        </p>
      </aside>

      <section v-if="submitted" class="nl-card nl-success" role="status" aria-live="polite">
        <div class="nl-success-icon" aria-hidden="true">✉</div>
        <h2>请查收确认邮件</h2>
        <p>{{ successMessage }}</p>
        <ul class="nl-success-points">
          <li>只有点击确认邮件里的确认链接，订阅才会生效；</li>
          <li>如果此前已经确认过订阅，无需重复操作，不会再次收到确认邮件；</li>
          <li>如果没收到，请检查垃圾邮件，或稍等 60 秒后重新提交；</li>
          <li>在完成确认之前，不会收到内容更新邮件。</li>
        </ul>
        <div class="nl-success-actions">
          <RouterLink class="nl-btn nl-btn-ghost" to="/home">返回首页</RouterLink>
          <button type="button" class="nl-btn" @click="subscribeAnother">更换邮箱 / 重新订阅</button>
        </div>
      </section>

      <section v-else class="nl-card" :aria-busy="submitting">
        <div v-if="auth.isAuthenticated" class="nl-account">
          <span class="nl-account-dot" aria-hidden="true"></span>
          <span>
            <template v-if="accountName"
              >当前已登录：<b>{{ accountName }}</b
              >。</template
            >
            <template v-else>当前已登录。</template>
            站内通知与账号邮件订阅可在
            <RouterLink to="/notifications">通知中心</RouterLink>
            管理；它与这里的匿名邮件订阅相互独立。
          </span>
        </div>

        <form class="nl-form" novalidate @submit.prevent="submit">
          <label class="nl-field" for="nl-email">
            <span class="nl-label">邮箱地址 <em>无需账号</em></span>
            <input
              id="nl-email"
              ref="emailInput"
              v-model="email"
              name="email"
              type="email"
              inputmode="email"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              :maxlength="EMAIL_MAX"
              placeholder="name@example.com"
              :disabled="submitting"
              aria-describedby="nl-email-hint"
              required
            />
            <span id="nl-email-hint" class="nl-hint">提交后请查收确认邮件并点击确认链接，订阅才会生效。</span>
          </label>

          <p v-if="error" class="nl-error" role="alert">{{ error }}</p>

          <div class="nl-actions">
            <button class="nl-submit" type="submit" :disabled="submitting">
              {{ submitting ? '提交中…' : '订阅新内容邮件' }}
            </button>
            <span class="nl-privacy">只用于内容更新 · 可随时退订 · 双确认</span>
          </div>
        </form>

        <ul class="nl-privacy-list">
          <li><b>用途：</b>邮箱只用于发送「数科云栖校园」新内容更新邮件，不会用于其他用途或提供给他人。</li>
          <li><b>双确认：</b>提交后需点击确认邮件里的链接，订阅才会生效，避免他人误填你的邮箱。</li>
          <li><b>退订：</b>每封更新邮件都附带退订链接，可随时退订，无需登录。</li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.nl-page {
  padding-top: 8px;
  padding-bottom: 44px;
}

.nl-grid {
  max-width: 1020px;
  margin: 26px auto 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(340px, 470px);
  gap: 48px;
  align-items: start;
}

.nl-aside {
  padding-top: 22px;
}

.nl-aside .eyebrow {
  display: inline-block;
  color: var(--blue);
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 2px;
}

.nl-aside h2 {
  margin: 16px 0 14px;
  color: var(--ink);
  font-size: 38px;
  line-height: 1.2;
  letter-spacing: -1px;
}

.nl-aside h2 span {
  color: var(--blue);
}

.nl-lead {
  max-width: 460px;
  margin: 0;
  color: var(--sub);
  font-size: 14px;
  line-height: 1.9;
}

.nl-points {
  list-style: none;
  margin: 24px 0 0;
  padding: 0;
  display: grid;
  gap: 10px;
}

.nl-points li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--ink-2);
  font-size: 12.5px;
  line-height: 1.75;
}

.nl-points b {
  flex: 0 0 auto;
  padding-top: 2px;
  color: var(--orange);
  font-size: 10.5px;
  letter-spacing: 1.5px;
}

.nl-note {
  margin: 24px 0 0;
  padding: 10px 12px;
  border-left: 3px solid var(--orange);
  border-radius: 0 10px 10px 0;
  background: var(--orange-soft);
  color: #82501b;
  font-size: 12px;
  line-height: 1.7;
}

.nl-card {
  min-width: 0;
  padding: 26px 30px;
  border: 1px solid rgba(186, 165, 122, 0.42);
  border-radius: 20px;
  background: rgba(255, 252, 244, 0.94);
  box-shadow: 0 26px 60px -34px rgba(45, 35, 20, 0.38);
}

.nl-account {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-bottom: 18px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--blue-soft);
  color: var(--ink-2);
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.nl-account-dot {
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  margin-top: 6px;
  border-radius: 50%;
  background: #3c9a62;
}

.nl-account b {
  color: var(--blue);
}

.nl-account a {
  color: var(--blue);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.nl-form {
  display: grid;
  gap: 16px;
}

.nl-field {
  display: grid;
  gap: 7px;
  min-width: 0;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 700;
}

.nl-label em {
  margin-left: 5px;
  color: var(--mute);
  font-size: 11px;
  font-style: normal;
  font-weight: 400;
}

.nl-field input {
  width: 100%;
  min-width: 0;
  height: 44px;
  padding: 0 12px;
  border: 1px solid #d8cdbb;
  border-radius: 10px;
  outline: 0;
  background: #fffefb;
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  font-weight: 400;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.nl-field input::placeholder {
  color: #a39b8c;
}

.nl-field input:focus {
  border-color: #9fb5d6;
  box-shadow: 0 0 0 3px rgba(23, 63, 122, 0.1);
}

.nl-field input:disabled {
  opacity: 0.7;
}

.nl-hint {
  color: var(--mute);
  font-size: 11.5px;
  font-weight: 400;
  line-height: 1.6;
}

.nl-error {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid rgba(180, 60, 40, 0.24);
  border-radius: 8px;
  background: rgba(251, 233, 227, 0.72);
  color: #a33a24;
  font-size: 12.5px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.nl-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
}

.nl-submit {
  height: 44px;
  padding: 0 30px;
  border-radius: 10px;
  background: var(--blue);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  transition: background 0.15s ease;
}

.nl-submit:hover:not(:disabled) {
  background: var(--blue-2);
}

.nl-submit:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.nl-privacy {
  color: var(--mute);
  font-size: 11.5px;
  line-height: 1.6;
}

.nl-privacy-list {
  display: grid;
  gap: 7px;
  margin: 20px 0 0;
  padding: 14px 14px 14px 16px;
  border-radius: 12px;
  background: rgba(245, 240, 230, 0.72);
  list-style: none;
  color: var(--sub);
  font-size: 12px;
  line-height: 1.75;
}

.nl-privacy-list b {
  color: var(--ink-2);
  font-weight: 700;
}

.nl-privacy-list li::before {
  content: '· ';
  color: var(--orange);
  font-weight: 700;
}

.nl-success {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 42px 30px;
  text-align: center;
}

.nl-success-icon {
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

.nl-success h2 {
  margin: 6px 0 0;
  color: var(--ink);
  font-size: 22px;
  letter-spacing: -0.3px;
}

.nl-success p {
  margin: 0;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.8;
  overflow-wrap: anywhere;
}

.nl-success-points {
  display: grid;
  gap: 4px;
  max-width: 380px;
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
  color: var(--sub);
  font-size: 12.5px;
  line-height: 1.75;
  text-align: left;
}

.nl-success-points li::before {
  content: '· ';
  color: var(--orange);
  font-weight: 700;
}

.nl-success-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 12px;
}

.nl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 42px;
  padding: 0 24px;
  border-radius: 10px;
  background: var(--blue);
  color: #fff;
  font-size: 13.5px;
  font-weight: 700;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.nl-btn:hover {
  background: var(--blue-2);
}

.nl-btn-ghost {
  border: 1px solid #d8cdbb;
  background: #fffefb;
  color: var(--ink-2);
}

.nl-btn-ghost:hover {
  border-color: var(--blue);
  background: #fffefb;
  color: var(--blue);
}

.nl-submit:focus-visible,
.nl-btn:focus-visible,
.nl-account a:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
  border-radius: 6px;
}

@media (max-width: 900px) {
  .nl-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
    margin-top: 18px;
  }

  .nl-aside {
    padding-top: 6px;
  }

  .nl-aside h2 {
    font-size: 30px;
  }

  .nl-points,
  .nl-note {
    margin-top: 16px;
  }
}

@media (max-width: 560px) {
  .nl-page {
    padding-bottom: 18px;
  }

  .nl-card {
    padding: 20px 16px;
    border-radius: 16px;
  }

  .nl-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .nl-submit {
    width: 100%;
  }

  .nl-privacy {
    text-align: center;
  }

  .nl-success {
    padding: 32px 18px;
  }

  .nl-success-actions {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
  }

  .nl-success-actions .nl-btn {
    width: 100%;
  }
}
</style>
