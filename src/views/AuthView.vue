<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { authApi } from '../api/auth'
import { isTwoFactorChallenge } from '../api/types'
import type { AuthProviders, AuthRole } from '../api/types'
import { errorMessage } from '../lib/errors'
import { hasSignedOutMark, useAuthStore } from '../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const isRegister = computed(() => route.path.startsWith('/register'))
const isReset = computed(() => route.path.startsWith('/forgot-password'))
const isLogin = computed(() => !isRegister.value && !isReset.value)
const providers = ref<AuthProviders>({
  email: false,
  oauth: { qq: false, alipay: false },
  inviteRequired: true,
  requireVerifiedContact: false,
})
const form = ref({
  username: '',
  name: '',
  password: '',
  confirm: '',
  inviteCode: '',
  email: '',
  emailCode: '',
  resetNew: '',
  resetConfirm: '',
})
const error = ref('')
const codeNotice = ref('')
const codeSending = ref(false)
const submitting = ref(false)
const showPassword = ref(false)
const restored = ref(false)
/** 管理员已开启两步验证：密码校验通过后保存挑战，页面切换到动态码步骤。 */
const challengeId = ref('')
const totpCode = ref('')
const totpInput = ref<HTMLInputElement | null>(null)

const USERNAME_RE = /^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const verifying2fa = computed(() => isLogin.value && Boolean(challengeId.value))

// 退出登录后的第三方登录保护：本站的会话 / Cookie 退出即清，但支付宝、QQ 自己在浏览器里的
// 登录状态属于对方域名，本站无权清除，一点第三方登录就会被静默放行免密登入。
// 所以退出后点第三方登录必须先说明事实并让用户亲手确认。
type OAuthProvider = 'qq' | 'alipay'
const oauthGuard = ref<'' | OAuthProvider>('')
const oauthProviderName = computed(() => (oauthGuard.value === 'qq' ? 'QQ' : '支付宝'))
const loggedOutNotice = computed(() => isLogin.value && route.query.logged_out === '1')

function oauthStartHref(provider: OAuthProvider): string {
  return `/api/auth/oauth/${provider}/start`
}

function onOAuthClick(provider: OAuthProvider): void {
  if (!hasSignedOutMark()) {
    window.location.href = oauthStartHref(provider)
    return
  }
  oauthGuard.value = provider
}

function continueOAuth(): void {
  const provider = oauthGuard.value
  oauthGuard.value = ''
  if (provider) window.location.href = oauthStartHref(provider)
}

function cancelOAuthGuard(): void {
  oauthGuard.value = ''
}

function goThirdPartyLogout(): void {
  const url = oauthGuard.value === 'qq' ? 'https://i.qq.com/' : 'https://www.alipay.com/'
  window.open(url, '_blank', 'noopener')
}

const notice = computed(() => {
  if (route.query.reset === '1') return '密码已重置，请使用新密码登录。'
  const value = String(route.query.oauth_error || '')
  if (!value) return ''
  const map: Record<string, string> = {
    not_configured: '该第三方登录尚未配置，请联系管理员。',
    state_invalid: '授权请求已过期，请重新发起登录。',
    denied: '你取消了第三方授权。',
    disabled: '该账号已被停用，无法登录。',
    database: '账号数据库暂时不可用，请稍后再试。',
    failed: '第三方登录暂时失败，请重试或使用密码登录。',
  }
  return map[value] || '第三方登录失败，请重试。'
})

function nextTarget(role: AuthRole): string {
  const redirect = route.query.redirect
  if (
    typeof redirect === 'string' &&
    redirect.startsWith('/') &&
    !redirect.startsWith('//') &&
    !redirect.startsWith('/login') &&
    !redirect.startsWith('/register')
  ) {
    if (role === 'user' && redirect.startsWith('/admin')) return '/me'
    return redirect
  }
  return role === 'user' ? '/me' : '/admin/dashboard'
}

function passwordRule(value: string): string {
  if (value.length < 8 || value.length > 72) return '密码长度需为 8-72 位'
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return '密码至少包含字母和数字'
  return ''
}

function emailProblem(value: string): string {
  if (!value) return '请输入邮箱地址'
  return EMAIL_RE.test(value) ? '' : '请输入正确的邮箱地址'
}

function validate(): string {
  if (isReset.value) {
    if (!providers.value.email) {
      return '邮箱服务尚未配置，请联系管理员重置密码'
    }
    const eProblem = emailProblem(form.value.email.trim())
    if (eProblem) return eProblem
    if (!form.value.emailCode.trim()) return '请输入验证码'
    const pProblem = passwordRule(form.value.resetNew)
    if (pProblem) return pProblem
    if (form.value.resetNew !== form.value.resetConfirm) return '两次输入的新密码不一致'
    return ''
  }
  const username = form.value.username.trim()
  const password = form.value.password
  if (!username) return isRegister.value ? '请输入用户名' : '请输入用户名 / 邮箱'
  if (!password) return '请输入密码'
  if (!isRegister.value) return ''
  if (!USERNAME_RE.test(username)) return '用户名需为 3-24 位中文、字母、数字或下划线'
  const pProblem = passwordRule(password)
  if (pProblem) return pProblem
  if (password !== form.value.confirm) return '两次输入的密码不一致'
  const email = form.value.email.trim()
  if (email) {
    const eProblem = emailProblem(email)
    if (eProblem) return eProblem
    if (!form.value.emailCode.trim()) return '请输入邮箱验证码'
  }
  if (providers.value.requireVerifiedContact && !email) {
    return '请先完成邮箱验证'
  }
  if (
    providers.value.inviteRequired &&
    !providers.value.requireVerifiedContact &&
    !form.value.inviteCode.trim()
  ) {
    return '请输入邀请码'
  }
  return ''
}

async function sendCode(): Promise<void> {
  if (codeSending.value) return
  error.value = ''
  codeNotice.value = ''
  const email = form.value.email.trim()
  const problem = emailProblem(email)
  if (problem) {
    error.value = problem
    return
  }
  codeSending.value = true
  try {
    await authApi.sendCode({
      email,
      purpose: isReset.value ? 'reset' : 'register',
    })
    codeNotice.value = '邮箱验证码已发送，10 分钟内有效'
  } catch (err) {
    error.value = errorMessage(err, '验证码发送失败，请稍后再试')
  } finally {
    codeSending.value = false
  }
}

async function submit(): Promise<void> {
  if (submitting.value) return
  error.value = ''
  if (verifying2fa.value) {
    const code = totpCode.value.trim()
    if (!code) {
      error.value = '请输入 6 位动态验证码或备用码'
      return
    }
    if (!/^\d{6}$/.test(code) && !/^[A-Za-z0-9]{8,12}$/.test(code.replace(/[\s-]/g, ''))) {
      error.value = '请输入 6 位动态验证码，或 8-10 位备用码'
      return
    }
    submitting.value = true
    try {
      const verified = await auth.verify2fa(challengeId.value, code)
      challengeId.value = ''
      totpCode.value = ''
      await router.replace(nextTarget(verified.role))
    } catch (err) {
      error.value = errorMessage(err, '验证失败，请返回上一步重新登录')
    } finally {
      submitting.value = false
    }
    return
  }
  error.value = validate()
  if (error.value) return
  submitting.value = true
  try {
    if (isReset.value) {
      await authApi.resetPassword({
        email: form.value.email.trim(),
        code: form.value.emailCode.trim(),
        newPassword: form.value.resetNew,
        confirmPassword: form.value.resetConfirm,
      })
      await router.replace({ path: '/login', query: { reset: '1' } })
      return
    }
    if (isRegister.value) {
      const user = await auth.register({
        username: form.value.username.trim(),
        name: form.value.name.trim() || undefined,
        password: form.value.password,
        inviteCode: form.value.inviteCode.trim() || undefined,
        email: form.value.email.trim() || undefined,
        emailCode: form.value.emailCode.trim() || undefined,
      })
      await router.replace(nextTarget(user.role))
      return
    }
    const result = await auth.login({ username: form.value.username.trim(), password: form.value.password })
    if (isTwoFactorChallenge(result)) {
      // 密码校验通过但尚未建立会话：保留表单与当前页面，切换为动态码步骤，不跳转。
      challengeId.value = result.challengeId
      totpCode.value = ''
      await nextTick()
      totpInput.value?.focus()
      return
    }
    await router.replace(nextTarget(result.role))
  } catch (err) {
    error.value = errorMessage(
      err,
      isReset.value
        ? '密码重置失败，请稍后再试'
        : isRegister.value
          ? '注册失败，请稍后再试'
          : '登录失败，请稍后再试',
    )
  } finally {
    submitting.value = false
  }
}

function cancelTwoFactor(): void {
  if (submitting.value) return
  challengeId.value = ''
  totpCode.value = ''
  error.value = ''
}

watch(
  () => route.path,
  () => {
    error.value = ''
    codeNotice.value = ''
    challengeId.value = ''
    totpCode.value = ''
    form.value.password = ''
    form.value.confirm = ''
    form.value.resetNew = ''
    form.value.resetConfirm = ''
  },
)

onMounted(async () => {
  restored.value = true
  try {
    const next = await authApi.providers()
    providers.value = next
  } catch {
    // 保持默认值：未配置邮箱/三方时仍可使用用户名密码登录。
  }
  const authed = await auth.restore()
  if (authed && auth.user) await router.replace(nextTarget(auth.user.role))
})
</script>

<template>
  <main class="auth-page">
    <div class="container auth-shell">
      <section class="auth-intro" aria-labelledby="auth-intro-title">
        <span class="eyebrow">校园账号 · ACCOUNT</span>
        <h1 id="auth-intro-title">
          {{ isReset ? '重置密码，' : isRegister ? '创建账号，' : '欢迎回来，' }}<br /><span>{{
            isReset ? '重新回到校园。' : isRegister ? '把校园装进口袋。' : '继续逛校园。'
          }}</span>
        </h1>
        <p class="auth-lead">
          {{
            isReset
              ? '通过已验证的邮箱获取验证码，重置登录密码。'
              : isRegister
                ? providers.requireVerifiedContact
                  ? '完成邮箱验证即可创建账号，注册后自动登录。'
                  : '填写用户名和密码并校验邀请码，注册后自动登录；如已开启邮箱验证，可顺便验证邮箱。'
                : '登录后进入个人中心；支持用户名或已验证邮箱登录。'
          }}
        </p>
        <ul class="auth-points">
          <li><b>01</b><span>密码使用 scrypt 加盐哈希，服务端只保存摘要</span></li>
          <li><b>02</b><span>同一账号同一时间只保留一个有效登录会话；离开页面 30 分钟后失效</span></li>
          <li><b>03</b><span>普通用户与管理员分角色，后台接口独立鉴权</span></li>
        </ul>
        <RouterLink class="auth-home-link" to="/home">← 返回首页</RouterLink>
      </section>

      <section class="auth-card" :aria-busy="submitting">
        <div v-if="!isReset" class="auth-tabs" role="tablist" aria-label="登录或注册">
          <RouterLink
            :to="{ path: '/login', query: route.query }"
            class="auth-tab"
            :class="{ on: isLogin }"
            role="tab"
            :aria-selected="isLogin"
          >
            登录
          </RouterLink>
          <RouterLink
            :to="{ path: '/register', query: route.query }"
            class="auth-tab"
            :class="{ on: isRegister }"
            role="tab"
            :aria-selected="isRegister"
          >
            注册
          </RouterLink>
        </div>

        <p v-if="notice" class="auth-notice" role="status">{{ notice }}</p>
        <div v-if="loggedOutNotice" class="auth-notice auth-logged-out" role="status">
          <strong>已退出登录。</strong>本站的服务端会话和 Cookie
          已经清除，其它设备上的会话也一并作废。但这台浏览器里支付宝 / QQ
          自己的登录状态属于对方域名，本站清不掉——退出后直接点第三方登录，会被对方静默放行、免密登回原账号（支付宝网页授权没有强制重新输密码的参数）。要彻底退出，请先到
          <a href="https://www.alipay.com/" target="_blank" rel="noopener">alipay.com</a>
          退出支付宝账号；想在本站重新登录，建议直接用上面的账号密码。
        </div>
        <h2>
          {{ isReset ? '找回密码' : isRegister ? '注册新账号' : verifying2fa ? '两步验证' : '登录账号' }}
        </h2>
        <p class="auth-sub">
          {{
            isReset
              ? '获取邮箱验证码后设置新密码。'
              : isRegister
                ? providers.requireVerifiedContact
                  ? '请完成邮箱验证；昵称可留空，默认使用用户名。'
                  : '填写用户名和密码；如站点开启邀请注册，请填写管理员提供的邀请码。'
                : verifying2fa
                  ? '该账号已开启两步验证，请输入身份验证器中的 6 位动态验证码，或使用一个尚未使用的备用码。'
                  : '支持用户名或已验证的邮箱。'
          }}
        </p>

        <p class="auth-sub">
          登录后，姓名、班级、课表、收藏、足迹、GPA
          与指南进度会随账号自动云同步；东盟清单、小栖会话、搜索与考试记录仅保存在本机。可在“我的”管理或清空；导出与注销需再次验证本人身份。
        </p>
        <p class="auth-sub">
          继续即表示同意 <RouterLink to="/terms">用户协议</RouterLink> 与
          <RouterLink to="/privacy">隐私政策</RouterLink>；注册邮箱用于验证码及你选择开启的通知，AI
          助手会按隐私政策所述处理提问与必要上下文。
        </p>

        <form class="auth-form" novalidate :hidden="!restored" @submit.prevent="submit">
          <template v-if="verifying2fa">
            <div class="auth-oauth-hint auth-2fa-hint">
              管理员账号已开启两步验证。请打开 Google Authenticator、Microsoft Authenticator
              等身份验证器查看动态验证码；如果手机丢失，可输入一个尚未使用的备用码（每个只能使用一次）。
            </div>
            <label class="auth-field">
              <span>动态验证码 / 备用码</span>
              <input
                ref="totpInput"
                v-model.trim="totpCode"
                name="totpCode"
                type="text"
                autocomplete="one-time-code"
                maxlength="14"
                placeholder="6 位动态验证码，或 10 位备用码"
                :disabled="submitting"
              />
            </label>
            <p v-if="error" class="auth-error" role="alert">{{ error }}</p>
            <button class="auth-submit" type="submit" :disabled="submitting">
              {{ submitting ? '请稍候…' : '验证并登录' }}
            </button>
            <button class="auth-back-step" type="button" :disabled="submitting" @click="cancelTwoFactor">
              ← 返回上一步重新登录
            </button>
          </template>

          <template v-else-if="isReset">
            <div v-if="!providers.email" class="auth-oauth-hint">
              邮箱服务尚未配置，暂时无法自助找回密码，请联系管理员在后台重置。
            </div>
            <template v-else>
              <label class="auth-field">
                <span>邮箱</span>
                <input
                  v-model.trim="form.email"
                  name="resetEmail"
                  type="email"
                  autocomplete="email"
                  placeholder="请输入已绑定的邮箱"
                  :disabled="submitting"
                />
              </label>
              <label class="auth-field">
                <span>邮箱验证码</span>
                <div class="auth-code-row">
                  <input
                    v-model.trim="form.emailCode"
                    name="resetEmailCode"
                    type="text"
                    inputmode="numeric"
                    maxlength="6"
                    autocomplete="one-time-code"
                    placeholder="6 位验证码"
                    :disabled="submitting"
                  />
                  <button
                    type="button"
                    class="auth-code-btn"
                    :disabled="codeSending || submitting"
                    @click="sendCode"
                  >
                    {{ codeSending ? '发送中…' : '获取验证码' }}
                  </button>
                </div>
              </label>
              <p v-if="codeNotice" class="auth-code-note">{{ codeNotice }}</p>
              <label class="auth-field">
                <span>新密码</span>
                <input
                  v-model="form.resetNew"
                  name="resetNew"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="8-72 位，需包含字母和数字"
                  :disabled="submitting"
                />
              </label>
              <label class="auth-field">
                <span>确认新密码</span>
                <input
                  v-model="form.resetConfirm"
                  name="resetConfirm"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="再输入一次新密码"
                  :disabled="submitting"
                />
              </label>
            </template>
          </template>

          <template v-else>
            <label class="auth-field">
              <span>{{ isRegister ? '用户名' : '用户名 / 邮箱' }}</span>
              <input
                v-model.trim="form.username"
                name="username"
                type="text"
                autocomplete="username"
                :maxlength="isRegister ? 24 : 190"
                :placeholder="isRegister ? '3-24 位中文、字母、数字或下划线' : '用户名或已验证的邮箱'"
                :disabled="submitting"
              />
            </label>

            <label v-if="isRegister" class="auth-field">
              <span>昵称 <em>可选</em></span>
              <input
                v-model.trim="form.name"
                name="name"
                type="text"
                autocomplete="nickname"
                maxlength="32"
                placeholder="展示在头像旁的名字"
                :disabled="submitting"
              />
            </label>

            <label class="auth-field">
              <span>密码</span>
              <div class="auth-password">
                <input
                  v-model="form.password"
                  name="password"
                  :type="showPassword ? 'text' : 'password'"
                  :autocomplete="isRegister ? 'new-password' : 'current-password'"
                  :placeholder="isRegister ? '8-72 位，需包含字母和数字' : '请输入密码'"
                  :disabled="submitting"
                />
                <button
                  type="button"
                  class="auth-eye"
                  :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                  @click="showPassword = !showPassword"
                >
                  {{ showPassword ? '隐藏' : '显示' }}
                </button>
              </div>
            </label>

            <label v-if="isRegister" class="auth-field">
              <span>确认密码</span>
              <input
                v-model="form.confirm"
                name="confirm"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="new-password"
                placeholder="再输入一次密码"
                :disabled="submitting"
              />
            </label>

            <template v-if="isRegister && providers.email">
              <div class="auth-verify">
                <div class="auth-verify-title">
                  联系方式验证
                  <em>{{ providers.requireVerifiedContact ? '必填' : '可选，验证后可用于找回密码' }}</em>
                </div>
                <label class="auth-field">
                  <span>邮箱</span>
                  <input
                    v-model.trim="form.email"
                    name="email"
                    type="email"
                    autocomplete="email"
                    placeholder="用于接收验证码"
                    :disabled="submitting"
                  />
                </label>
                <label class="auth-field">
                  <span>邮箱验证码</span>
                  <div class="auth-code-row">
                    <input
                      v-model.trim="form.emailCode"
                      name="emailCode"
                      type="text"
                      inputmode="numeric"
                      maxlength="6"
                      autocomplete="one-time-code"
                      placeholder="6 位验证码"
                      :disabled="submitting"
                    />
                    <button
                      type="button"
                      class="auth-code-btn"
                      :disabled="codeSending || submitting"
                      @click="sendCode"
                    >
                      {{ codeSending ? '发送中…' : '获取验证码' }}
                    </button>
                  </div>
                </label>
                <p v-if="codeNotice" class="auth-code-note">{{ codeNotice }}</p>
              </div>
            </template>

            <label
              v-if="isRegister && providers.inviteRequired && !providers.requireVerifiedContact"
              class="auth-field"
            >
              <span>邀请码</span>
              <input
                v-model.trim="form.inviteCode"
                name="inviteCode"
                type="text"
                autocomplete="off"
                maxlength="64"
                placeholder="向管理员获取邀请码"
                :disabled="submitting"
              />
            </label>
          </template>

          <p v-if="error && !verifying2fa" class="auth-error" role="alert">{{ error }}</p>

          <button v-if="!verifying2fa" class="auth-submit" type="submit" :disabled="submitting">
            {{ submitting ? '请稍候…' : isReset ? '重置密码' : isRegister ? '注册并登录' : '登录' }}
          </button>
        </form>

        <p class="auth-switch">
          <template v-if="isReset">
            <RouterLink to="/login">← 返回登录</RouterLink>
            <RouterLink to="/admin/login">管理员入口 →</RouterLink>
          </template>
          <template v-else-if="isRegister">
            已有账号？<RouterLink :to="{ path: '/login', query: route.query }">直接登录</RouterLink>
            <RouterLink to="/forgot-password">忘记密码？</RouterLink>
          </template>
          <template v-else>
            还没有账号？<RouterLink :to="{ path: '/register', query: route.query }">立即注册</RouterLink>
            <RouterLink to="/forgot-password">忘记密码？</RouterLink>
          </template>
        </p>

        <div
          v-if="!isReset && !verifying2fa && (providers.oauth.qq || providers.oauth.alipay)"
          class="auth-oauth"
        >
          <div class="auth-oauth-divider"><span>或使用第三方账号登录</span></div>
          <div class="auth-oauth-buttons">
            <button
              v-if="providers.oauth.qq"
              type="button"
              class="auth-oauth-btn qq"
              @click="onOAuthClick('qq')"
            >
              QQ 登录
            </button>
            <button
              v-if="providers.oauth.alipay"
              type="button"
              class="auth-oauth-btn alipay"
              @click="onOAuthClick('alipay')"
            >
              支付宝登录
            </button>
          </div>
        </div>
        <p v-else-if="!isReset && !verifying2fa && restored && !providers.email" class="auth-oauth-hint">
          邮箱验证、QQ / 支付宝登录尚未配置；管理员配置服务后会显示在这里。
        </p>
      </section>
    </div>

    <!-- 退出后的第三方登录确认：不解释清楚、不让用户亲手确认，就不放行 -->
    <Teleport to="body">
      <div
        v-if="oauthGuard"
        class="oauth-guard-mask"
        role="dialog"
        aria-modal="true"
        aria-labelledby="oauth-guard-title"
      >
        <div class="oauth-guard-modal">
          <h3 id="oauth-guard-title">退出后点第三方登录仍会免密登入</h3>
          <p>
            你刚在本机退出过登录。本站的会话与 Cookie 已经清除，但这台浏览器里
            {{ oauthProviderName }} 还处于登录状态（属于对方域名，本站无权清除）——{{ oauthProviderName }}
            授权页检测到它就会直接静默放行，一点就免密登回原账号，不会让你输密码或扫码。
          </p>
          <p>
            要真的重新验证身份：先到 {{ oauthProviderName }}
            官网退出登录（或清除浏览器里该站点的 Cookie）再回来点第三方登录；或者直接在本站用账号密码登录。
          </p>
          <div class="oauth-guard-actions">
            <button type="button" class="btn ghost" @click="goThirdPartyLogout">
              {{ oauthGuard === 'qq' ? '去退出 QQ 登录' : '去退出支付宝登录' }}
            </button>
            <button type="button" class="btn ghost" @click="cancelOAuthGuard">取消</button>
            <button type="button" class="btn" @click="continueOAuth">
              仍然继续{{ oauthProviderName }}登录
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </main>
</template>

<style scoped>
.auth-page {
  padding: 44px 0 68px;
  background:
    radial-gradient(circle at 8% 8%, rgba(196, 104, 28, 0.1), transparent 28%),
    radial-gradient(circle at 92% 18%, rgba(23, 63, 122, 0.1), transparent 32%),
    linear-gradient(160deg, #f8f3e9 0%, #f1ebdd 56%, #eef2f8 100%);
}

.auth-shell {
  max-width: 1020px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(340px, 410px);
  gap: 56px;
  align-items: center;
}

.auth-intro .eyebrow {
  color: var(--blue);
}

.auth-intro h1 {
  margin: 20px 0 16px;
  font-size: 46px;
  line-height: 1.16;
  letter-spacing: -1.4px;
  color: var(--ink);
}

.auth-intro h1 span {
  color: var(--blue);
}

.auth-lead {
  max-width: 480px;
  margin: 0;
  color: var(--sub);
  font-size: 14.5px;
  line-height: 1.9;
}

.auth-points {
  list-style: none;
  margin: 26px 0 0;
  padding: 0;
  display: grid;
  gap: 10px;
}

.auth-points li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--ink-2);
  font-size: 12.5px;
  line-height: 1.7;
}

.auth-points b {
  flex: 0 0 auto;
  color: var(--orange);
  font-size: 10.5px;
  letter-spacing: 1.5px;
  padding-top: 2px;
}

.auth-home-link {
  display: inline-block;
  margin-top: 26px;
  color: var(--blue);
  font-size: 12.5px;
  font-weight: 600;
}

.auth-home-link:hover {
  text-decoration: underline;
}

.auth-card {
  padding: 26px 30px 24px;
  border: 1px solid rgba(186, 165, 122, 0.42);
  border-radius: 20px;
  background: rgba(255, 252, 244, 0.94);
  box-shadow: 0 26px 60px -34px rgba(45, 35, 20, 0.38);
}

.auth-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  border-radius: 11px;
  background: #ede5d6;
}

.auth-tab {
  text-align: center;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--sub);
  font-size: 13.5px;
  font-weight: 600;
}

.auth-tab.on {
  background: #fffdf8;
  color: var(--blue);
  box-shadow: 0 2px 8px -4px rgba(45, 35, 20, 0.28);
}

.auth-card h2 {
  margin: 22px 0 6px;
  color: var(--ink);
  font-size: 22px;
  letter-spacing: -0.3px;
}

.auth-sub {
  margin: 0 0 18px;
  color: var(--sub);
  font-size: 12.5px;
  line-height: 1.75;
}

.auth-form {
  display: grid;
  gap: 13px;
}

.auth-field {
  display: grid;
  gap: 6px;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 600;
}

.auth-field em {
  margin-left: 4px;
  color: var(--mute);
  font-size: 11px;
  font-style: normal;
  font-weight: 400;
}

.auth-field input {
  width: 100%;
  height: 42px;
  padding: 0 12px;
  border: 1px solid #d8cdbb;
  border-radius: 9px;
  outline: 0;
  background: #fffefb;
  color: var(--ink);
  font: inherit;
  font-size: 13.5px;
  font-weight: 400;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.auth-field input::placeholder {
  color: #a39b8c;
}

.auth-field input:focus {
  border-color: #9fb5d6;
  box-shadow: 0 0 0 3px rgba(23, 63, 122, 0.1);
}

.auth-password {
  position: relative;
}

.auth-password input {
  padding-right: 54px;
}

.auth-eye {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  padding: 5px 6px;
  color: var(--blue);
  font-size: 11.5px;
}

.auth-eye:hover {
  text-decoration: underline;
}

.auth-error {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid rgba(180, 60, 40, 0.24);
  border-radius: 8px;
  background: rgba(251, 233, 227, 0.72);
  color: #a33a24;
  font-size: 12px;
  line-height: 1.6;
}

.auth-submit {
  height: 42px;
  margin-top: 2px;
  border-radius: 9px;
  background: var(--blue);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  transition: background 0.15s ease;
}

.auth-submit:hover:not(:disabled) {
  background: var(--blue-2);
}

.auth-submit:disabled {
  opacity: 0.65;
  cursor: wait;
}

.auth-switch {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px 14px;
  margin: 18px 0 0;
  padding-top: 14px;
  border-top: 1px dashed rgba(186, 165, 122, 0.5);
  color: var(--mute);
  font-size: 12px;
}

.auth-switch a {
  color: var(--blue);
  font-weight: 600;
}

.auth-switch a:hover {
  text-decoration: underline;
}

.auth-notice {
  margin: 16px 0 0;
  padding: 9px 11px;
  border: 1px solid rgba(47, 107, 69, 0.24);
  border-radius: 8px;
  background: rgba(232, 246, 235, 0.85);
  color: #2f6b45;
  font-size: 12px;
  line-height: 1.6;
}

.auth-logged-out {
  margin-top: 12px;
  border-color: rgba(178, 120, 36, 0.32);
  background: rgba(255, 247, 230, 0.92);
  color: #7a4a12;
}

.auth-logged-out a {
  color: #1677ff;
  text-decoration: underline;
}

.oauth-guard-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.48);
}

.oauth-guard-modal {
  width: min(480px, 100%);
  padding: 22px 22px 18px;
  border-radius: 14px;
  background: #fffefb;
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.24);
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.8;
}

.oauth-guard-modal h3 {
  margin: 0 0 10px;
  color: var(--ink);
  font-size: 17px;
  line-height: 1.4;
}

.oauth-guard-modal p {
  margin: 0 0 10px;
}

.oauth-guard-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

.auth-verify {
  display: grid;
  gap: 10px;
  padding: 13px 14px 14px;
  border: 1px solid rgba(186, 165, 122, 0.42);
  border-radius: 12px;
  background: rgba(255, 253, 248, 0.72);
}

.auth-verify-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 700;
}

.auth-verify-title em {
  color: var(--mute);
  font-size: 11px;
  font-style: normal;
  font-weight: 400;
}

.auth-code-row {
  display: flex;
  align-items: stretch;
  gap: 8px;
}

.auth-code-row input {
  flex: 1;
  min-width: 0;
}

.auth-code-btn {
  flex: 0 0 auto;
  height: 42px;
  padding: 0 11px;
  border: 1px solid #cfdcf2;
  border-radius: 9px;
  background: #fff;
  color: var(--blue);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.auth-code-btn:hover:not(:disabled) {
  border-color: #9fb5d6;
  background: #f7fbff;
}

.auth-code-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

.auth-code-note {
  margin: 0;
  color: #2f6b45;
  font-size: 11.5px;
  line-height: 1.6;
}

.auth-oauth {
  margin-top: 16px;
}

.auth-oauth-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--mute);
  font-size: 11px;
}

.auth-oauth-divider::before,
.auth-oauth-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: rgba(186, 165, 122, 0.45);
}

.auth-oauth-buttons {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-top: 10px;
}

.auth-oauth-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  padding: 0 6px;
  border: 1px solid #d8cdbb;
  border-radius: 8px;
  background: #fffefb;
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.auth-oauth-btn:hover {
  border-color: #9fb5d6;
  background: #fff;
}

.auth-oauth-btn.qq {
  color: #1d7eea;
}

.auth-oauth-btn.alipay {
  color: #1677ff;
}

.auth-oauth-hint {
  margin: 14px 0 0;
  color: var(--mute);
  font-size: 11.5px;
  line-height: 1.75;
}

.auth-2fa-hint {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid rgba(186, 165, 122, 0.42);
  border-radius: 10px;
  background: rgba(255, 253, 248, 0.72);
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.75;
}

.auth-back-step {
  justify-self: center;
  padding: 4px 6px;
  color: var(--blue);
  font-size: 12px;
  font-weight: 600;
}

.auth-back-step:hover:not(:disabled) {
  text-decoration: underline;
}

.auth-back-step:disabled {
  opacity: 0.6;
  cursor: wait;
}

@media (max-width: 900px) {
  .auth-shell {
    grid-template-columns: 1fr;
    gap: 24px;
    max-width: 520px;
  }

  .auth-intro h1 {
    font-size: 34px;
  }

  .auth-points {
    display: none;
  }

  .auth-home-link {
    margin-top: 14px;
  }

  .auth-card {
    padding: 22px 22px 20px;
  }
}
</style>
