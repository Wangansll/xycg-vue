<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { http } from '../api/client'
import { errorMessage } from '../lib/errors'
import { useAuthStore } from '../stores/auth'
import { useUiStore } from '../stores/ui'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const ui = useUiStore()

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const email = ref('')
const code = ref('')
const codeSent = ref(false)
const cooldown = ref(0)
const sending = ref(false)
const submitting = ref(false)
const error = ref('')
const notice = ref('')
let cooldownTimer: number | undefined

function stopCooldown() {
  if (cooldownTimer !== undefined) {
    window.clearInterval(cooldownTimer)
    cooldownTimer = undefined
  }
  cooldown.value = 0
}

function startCooldown(seconds = 60) {
  stopCooldown()
  cooldown.value = seconds
  cooldownTimer = window.setInterval(() => {
    cooldown.value -= 1
    if (cooldown.value <= 0) stopCooldown()
  }, 1000)
}

onBeforeUnmount(stopCooldown)

function safeRedirect(): string {
  const redirect = route.query.redirect
  if (
    typeof redirect === 'string' &&
    redirect.startsWith('/') &&
    !redirect.startsWith('/bind-email') &&
    !redirect.startsWith('/login') &&
    !redirect.startsWith('/admin')
  ) {
    return redirect
  }
  return '/me'
}

async function sendCode() {
  if (sending.value || cooldown.value > 0) return
  error.value = ''
  notice.value = ''
  const value = email.value.trim().toLowerCase()
  if (!EMAIL_RE.test(value)) {
    error.value = '请输入正确的邮箱地址'
    return
  }
  sending.value = true
  try {
    const { data } = await http.post<{ ok: boolean; message?: string }>('/account/email/send', {
      email: value,
    })
    email.value = value
    codeSent.value = true
    notice.value = data?.message || '验证码已发送，请查收邮箱（含垃圾箱）'
    startCooldown(60)
  } catch (err) {
    error.value = errorMessage(err, '验证码发送失败，请稍后再试')
  } finally {
    sending.value = false
  }
}

async function submit() {
  if (submitting.value) return
  error.value = ''
  notice.value = ''
  const value = email.value.trim().toLowerCase()
  const codeValue = code.value.trim()
  if (!EMAIL_RE.test(value)) {
    error.value = '请输入正确的邮箱地址'
    return
  }
  if (!/^\d{6}$/.test(codeValue)) {
    error.value = '请输入 6 位邮箱验证码'
    return
  }
  submitting.value = true
  try {
    await http.post('/account/email/bind', { email: value, code: codeValue })
    await auth.restore(true)
    ui.showToast('邮箱绑定成功')
    await router.replace(safeRedirect())
  } catch (err) {
    error.value = errorMessage(err, '邮箱绑定失败，请重试')
  } finally {
    submitting.value = false
  }
}

async function logout() {
  try {
    await auth.logout()
  } catch {
    /* auth.logout 已在 finally 中清理本地状态 */
  }
  await router.replace({ path: '/login', query: { logged_out: '1' } })
}
</script>

<template>
  <section class="bind-page" aria-labelledby="bind-title">
    <div class="bind-card">
      <span class="bind-step">必须完成</span>
      <h1 id="bind-title">绑定邮箱</h1>
      <p class="bind-lead">
        当前账号
        <strong>{{ auth.user?.name || auth.user?.username || '普通用户' }}</strong>
        还没有绑定已验证的邮箱。按站规，普通账号必须绑定邮箱后才能继续使用。
      </p>
      <ul class="bind-reasons">
        <li>导出账号数据、注销账号前，用邮箱验证码确认是本人操作</li>
        <li>忘记密码时，通过邮箱重置</li>
        <li>绑定后支持用邮箱 + 密码登录</li>
      </ul>
      <form class="bind-form" novalidate @submit.prevent="submit">
        <label for="bind-email">邮箱地址</label>
        <input
          id="bind-email"
          v-model="email"
          type="email"
          autocomplete="email"
          inputmode="email"
          placeholder="you@example.com"
          :disabled="submitting"
        />
        <label for="bind-code">邮箱验证码</label>
        <div class="bind-code-row">
          <input
            id="bind-code"
            v-model="code"
            inputmode="numeric"
            maxlength="6"
            autocomplete="one-time-code"
            placeholder="6 位数字验证码"
            :disabled="submitting"
          />
          <button
            class="bind-send"
            type="button"
            :disabled="sending || submitting || cooldown > 0"
            @click="sendCode"
          >
            {{
              cooldown > 0
                ? `${cooldown}s 后重发`
                : sending
                  ? '发送中…'
                  : codeSent
                    ? '重新发送'
                    : '发送验证码'
            }}
          </button>
        </div>
        <p v-if="error" class="bind-error" role="alert">{{ error }}</p>
        <p v-else-if="notice" class="bind-notice" role="status">{{ notice }}</p>
        <button class="bind-submit" type="submit" :disabled="submitting || sending">
          {{ submitting ? '绑定中…' : '绑定并继续' }}
        </button>
      </form>
      <p class="bind-foot">
        不是你的账号？
        <button type="button" class="bind-link" :disabled="submitting" @click="logout">退出登录</button>
      </p>
      <p class="bind-foot">
        继续即表示同意 <RouterLink to="/terms">用户协议</RouterLink> 与
        <RouterLink to="/privacy">隐私政策</RouterLink>；可在
        <RouterLink to="/service">工具说明</RouterLink> 查看数据如何处理。
      </p>
    </div>
  </section>
</template>

<style scoped>
.bind-page {
  min-height: 70vh;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 48px 16px 72px;
  background: radial-gradient(600px 240px at 50% 0%, rgba(37, 99, 235, 0.1), transparent 70%), #f6f8fb;
}
.bind-card {
  width: 100%;
  max-width: 460px;
  background: #fff;
  border: 1px solid #e5eaf2;
  border-radius: 16px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
  padding: 28px 28px 22px;
}
.bind-step {
  display: inline-block;
  font-size: 12px;
  font-weight: 600;
  color: #b45309;
  background: #fef3c7;
  border: 1px solid #fde68a;
  border-radius: 999px;
  padding: 2px 10px;
  margin-bottom: 10px;
}
.bind-card h1 {
  margin: 0 0 10px;
  font-size: 24px;
  color: #0f172a;
}
.bind-lead {
  margin: 0 0 12px;
  color: #334155;
  font-size: 14px;
  line-height: 1.7;
}
.bind-reasons {
  margin: 0 0 18px;
  padding: 10px 14px 10px 30px;
  background: #f8fafc;
  border: 1px dashed #cbd5e1;
  border-radius: 10px;
  color: #475569;
  font-size: 13px;
  line-height: 1.8;
}
.bind-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bind-form label {
  font-size: 13px;
  font-weight: 600;
  color: #1e293b;
  margin-top: 4px;
}
.bind-form input {
  width: 100%;
  box-sizing: border-box;
  height: 42px;
  padding: 0 12px;
  border: 1px solid #cbd5e1;
  border-radius: 10px;
  font-size: 14px;
  color: #0f172a;
  background: #fff;
  outline: none;
  transition:
    border-color 0.15s,
    box-shadow 0.15s;
}
.bind-form input:focus {
  border-color: #2563eb;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15);
}
.bind-form input:disabled {
  background: #f1f5f9;
}
.bind-code-row {
  display: flex;
  gap: 8px;
}
.bind-code-row input {
  flex: 1 1 auto;
  min-width: 0;
  letter-spacing: 2px;
}
.bind-send {
  flex: 0 0 auto;
  height: 42px;
  padding: 0 14px;
  border: 1px solid #bfdbfe;
  border-radius: 10px;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.bind-send:hover:not(:disabled) {
  background: #dbeafe;
}
.bind-send:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.bind-error {
  margin: 4px 0 0;
  font-size: 13px;
  color: #dc2626;
}
.bind-notice {
  margin: 4px 0 0;
  font-size: 13px;
  color: #15803d;
}
.bind-submit {
  margin-top: 10px;
  height: 44px;
  border: 0;
  border-radius: 10px;
  background: #2563eb;
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.bind-submit:hover:not(:disabled) {
  background: #1d4ed8;
}
.bind-submit:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}
.bind-foot {
  margin: 16px 0 0;
  text-align: center;
  font-size: 13px;
  color: #64748b;
}
.bind-link {
  border: 0;
  background: none;
  padding: 0 2px;
  color: #2563eb;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;
}
</style>
