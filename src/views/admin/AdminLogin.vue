<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElAlert, ElButton, ElForm, ElFormItem, ElInput } from 'element-plus'
import type { InputInstance } from 'element-plus'
import 'element-plus/dist/index.css'
import { isTwoFactorChallenge } from '../../api/types'
import { errorMessage } from '../../lib/errors'
import { useAuthStore } from '../../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const form = ref({ username: '', password: '' })
const error = ref('')
const submitting = ref(false)
/** 两步验证第一步返回的挑战；非空时页面显示动态码输入步骤。 */
const challengeId = ref('')
const code = ref('')
const codeInput = ref<InputInstance | null>(null)

function targetAfterLogin(): string {
  const redirect = route.query.redirect
  if (typeof redirect === 'string' && redirect.startsWith('/admin') && !redirect.startsWith('/admin/login')) {
    return redirect
  }
  return '/admin/dashboard'
}

async function submit(): Promise<void> {
  if (submitting.value) return
  error.value = ''
  if (challengeId.value) {
    await submitTwoFactor()
    return
  }
  if (!form.value.username.trim() || !form.value.password) {
    error.value = '请输入用户名和密码'
    return
  }
  submitting.value = true
  try {
    const result = await auth.login({ username: form.value.username.trim(), password: form.value.password })
    if (isTwoFactorChallenge(result)) {
      // 密码校验通过但尚未建立会话：不清空表单、不跳转，进入动态码步骤。
      challengeId.value = result.challengeId
      code.value = ''
      await nextTick()
      codeInput.value?.focus()
      return
    }
    if (result.role === 'user') {
      await auth.logout()
      error.value = '该账号是普通用户，请从首页「登录 / 注册」入口登录'
      return
    }
    await router.replace(targetAfterLogin())
  } catch (err) {
    error.value = errorMessage(err, '登录失败，请稍后再试')
  } finally {
    submitting.value = false
  }
}

async function submitTwoFactor(): Promise<void> {
  const value = code.value.trim()
  if (!value) {
    error.value = '请输入 6 位动态验证码或备用码'
    return
  }
  if (!/^\d{6}$/.test(value) && !/^[A-Za-z0-9]{8,12}$/.test(value.replace(/[\s-]/g, ''))) {
    error.value = '请输入 6 位动态验证码，或 8-10 位备用码'
    return
  }
  submitting.value = true
  try {
    const user = await auth.verify2fa(challengeId.value, value)
    if (user.role === 'user') {
      await auth.logout()
      challengeId.value = ''
      code.value = ''
      error.value = '该账号是普通用户，请从首页「登录 / 注册」入口登录'
      return
    }
    challengeId.value = ''
    code.value = ''
    await router.replace(targetAfterLogin())
  } catch (err) {
    error.value = errorMessage(err, '验证失败，请返回上一步重新登录')
  } finally {
    submitting.value = false
  }
}

function backToPassword(): void {
  if (submitting.value) return
  challengeId.value = ''
  code.value = ''
  error.value = ''
}
</script>

<template>
  <main class="admin-login-page">
    <section class="admin-login-card" aria-labelledby="admin-login-title">
      <RouterLink class="admin-login-brand" to="/home">
        <img src="/img/brand-mark.png" alt="" />
        <span><b>数科云栖</b><em>新闻内容后台</em></span>
      </RouterLink>

      <div class="admin-login-head">
        <span class="kicker">ADMIN CONSOLE</span>
        <h1 id="admin-login-title">{{ challengeId ? '两步验证' : '登录后台' }}</h1>
        <p v-if="challengeId">
          该管理员账号已开启两步验证，请输入身份验证器中的 6 位动态验证码，或使用一个尚未使用的备用码。
        </p>
        <p v-else>登录后可管理新闻、分类与发布状态。</p>
      </div>

      <ElAlert v-if="error" :title="error" type="error" :closable="false" show-icon class="login-alert" />

      <ElForm class="admin-login-form" label-position="top" @submit.prevent="submit">
        <template v-if="challengeId">
          <ElFormItem label="动态验证码 / 备用码">
            <ElInput
              ref="codeInput"
              v-model.trim="code"
              autocomplete="one-time-code"
              maxlength="14"
              placeholder="6 位动态验证码或 10 位备用码"
              size="large"
              @keyup.enter="submit"
            />
          </ElFormItem>
          <ElButton
            type="primary"
            size="large"
            native-type="submit"
            :loading="submitting"
            class="login-submit"
          >
            验证并登录
          </ElButton>
          <ElButton text class="login-back" :disabled="submitting" @click="backToPassword">
            ← 返回上一步重新登录
          </ElButton>
        </template>
        <template v-else>
          <ElFormItem label="用户名">
            <ElInput
              v-model="form.username"
              autocomplete="username"
              placeholder="请输入后台用户名"
              size="large"
              autofocus
            />
          </ElFormItem>
          <ElFormItem label="密码">
            <ElInput
              v-model="form.password"
              type="password"
              show-password
              autocomplete="current-password"
              placeholder="请输入密码"
              size="large"
              @keyup.enter="submit"
            />
          </ElFormItem>
          <ElButton
            type="primary"
            size="large"
            native-type="submit"
            :loading="submitting"
            class="login-submit"
          >
            登录
          </ElButton>
        </template>
      </ElForm>

      <p class="admin-login-note">
        仅管理员 / 编辑可登录后台；普通用户请
        <RouterLink to="/login">从首页入口登录</RouterLink>。
      </p>
      <RouterLink class="admin-login-back" to="/home">← 返回公共站</RouterLink>
    </section>
  </main>
</template>

<style scoped>
.admin-login-page {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 32px 18px;
  background:
    radial-gradient(circle at 20% 10%, rgba(36, 87, 134, 0.26), transparent 34%),
    linear-gradient(145deg, #0d2239, #12304f 48%, #0a1b2d);
}

.admin-login-card {
  width: min(420px, 100%);
  padding: 30px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 30px 80px -30px rgba(0, 0, 0, 0.6);
}

.admin-login-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #12304f;
  text-decoration: none;
}

.admin-login-brand img {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: #f4f7fb;
}

.admin-login-brand b {
  display: block;
  font-size: 16px;
  line-height: 1.2;
}

.admin-login-brand em {
  display: block;
  margin-top: 3px;
  color: #7a8ba3;
  font-size: 10px;
  font-style: normal;
  letter-spacing: 0.8px;
}

.admin-login-head {
  margin: 28px 0 20px;
}

.admin-login-head .kicker {
  color: #245786;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 2px;
}

.admin-login-head h1 {
  margin: 8px 0 6px;
  color: #17263c;
  font-size: 28px;
  letter-spacing: -0.6px;
}

.admin-login-head p {
  margin: 0;
  color: #7a8ba3;
  font-size: 12.5px;
  line-height: 1.7;
}

.login-alert {
  margin-bottom: 16px;
}

.admin-login-form :deep(.el-form-item__label) {
  color: #40536b;
  font-size: 12px;
  font-weight: 600;
}

.login-submit {
  width: 100%;
  margin-top: 4px;
}

.login-back {
  width: 100%;
  margin: 10px 0 0;
  justify-content: center;
}

.admin-login-note {
  margin: 18px 0 0;
  color: #91a0b4;
  font-size: 11.5px;
  line-height: 1.7;
}

.admin-login-back {
  display: inline-block;
  margin-top: 14px;
  color: #245786;
  font-size: 12px;
  text-decoration: none;
}

.admin-login-back:hover {
  text-decoration: underline;
}
</style>
