<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElAlert, ElButton, ElInput, ElMessage, ElMessageBox, ElTag } from 'element-plus'
import { authApi } from '../../api/auth'
import type { TwoFactorSetupResult, TwoFactorStatus } from '../../api/types'
import { errorMessage } from '../../lib/errors'

const router = useRouter()

const loading = ref(false)
const busy = ref(false)
const errorText = ref('')
const notice = ref('')
const status = ref<TwoFactorStatus | null>(null)
const setup = ref<TwoFactorSetupResult | null>(null)
const enableCode = ref('')
const backupCodes = ref<string[]>([])
const disableForm = ref({ password: '', code: '' })

const enabled = computed(() => status.value?.enabled === true)

function redirectOn401(err: unknown): boolean {
  if (!err || typeof err !== 'object' || !('status' in err)) return false
  if ((err as { status?: unknown }).status !== 401) return false
  ElMessage.error('登录已过期，请重新登录')
  void router.replace({ path: '/admin/login', query: { redirect: '/admin/security' } })
  return true
}

async function load(): Promise<void> {
  if (loading.value) return
  loading.value = true
  errorText.value = ''
  try {
    status.value = await authApi.twoFactorStatus()
  } catch (err) {
    errorText.value = errorMessage(err, '两步验证状态加载失败，请稍后再试')
    redirectOn401(err)
  } finally {
    loading.value = false
  }
}

async function generateSecret(): Promise<void> {
  if (busy.value) return
  busy.value = true
  errorText.value = ''
  notice.value = ''
  backupCodes.value = []
  try {
    setup.value = await authApi.setupTwoFactor()
    enableCode.value = ''
    notice.value = '密钥已生成，请在身份验证器中添加后输入 6 位动态验证码完成启用。'
  } catch (err) {
    if (redirectOn401(err)) return
    errorText.value = errorMessage(err, '生成密钥失败，请稍后再试')
  } finally {
    busy.value = false
  }
}

async function enable(): Promise<void> {
  if (busy.value) return
  errorText.value = ''
  notice.value = ''
  const code = enableCode.value.trim()
  if (!/^\d{6}$/.test(code)) {
    errorText.value = '请输入身份验证器中显示的 6 位动态验证码'
    return
  }
  if (!setup.value) {
    errorText.value = '请先生成密钥'
    return
  }
  busy.value = true
  try {
    const result = await authApi.enableTwoFactor(code)
    backupCodes.value = result.backupCodes
    setup.value = null
    enableCode.value = ''
    status.value = { enabled: true, pending: false }
    ElMessage.success('两步验证已启用，请立即保存备用码')
  } catch (err) {
    if (redirectOn401(err)) return
    errorText.value = errorMessage(err, '启用失败，请检查验证码后重试')
  } finally {
    busy.value = false
  }
}

async function disable(): Promise<void> {
  if (busy.value) return
  errorText.value = ''
  notice.value = ''
  const password = disableForm.value.password
  const code = disableForm.value.code.trim()
  if (!password) {
    errorText.value = '请输入当前登录密码'
    return
  }
  if (!code) {
    errorText.value = '请输入 6 位动态验证码或一个备用码'
    return
  }
  try {
    await ElMessageBox.confirm('停用后，管理员登录将只校验密码。确定要停用两步验证吗？', '停用两步验证', {
      type: 'warning',
      confirmButtonText: '确认停用',
      cancelButtonText: '取消',
      confirmButtonClass: 'el-button--danger',
    })
  } catch {
    return
  }
  busy.value = true
  try {
    await authApi.disableTwoFactor({ password, code })
    disableForm.value = { password: '', code: '' }
    status.value = { enabled: false, pending: false }
    setup.value = null
    backupCodes.value = []
    ElMessage.success('两步验证已停用')
  } catch (err) {
    if (redirectOn401(err)) return
    errorText.value = errorMessage(err, '停用失败，请检查当前密码和验证码')
  } finally {
    busy.value = false
  }
}

async function copyText(text: string, label: string): Promise<void> {
  if (!text) return
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
    } else {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const copied = document.execCommand('copy')
      document.body.removeChild(area)
      if (!copied) throw new Error('copy failed')
    }
    ElMessage.success(label + '已复制')
  } catch {
    ElMessage.error('复制失败，请手动选择并复制')
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="admin-security">
    <div class="security-head">
      <div>
        <h1>登录安全</h1>
        <p>
          管理员 TOTP 两步验证：启用后，管理员使用密码登录时还需输入 6
          位动态验证码或一个备用码。普通用户与编辑账号不受影响。
        </p>
      </div>
      <ElButton :loading="loading" @click="load">刷新状态</ElButton>
    </div>

    <ElAlert
      v-if="errorText"
      :title="errorText"
      type="error"
      :closable="false"
      show-icon
      class="security-alert"
    />
    <ElAlert v-if="notice" :title="notice" type="info" :closable="false" show-icon class="security-alert" />

    <div v-loading="loading" class="security-card">
      <div class="security-status">
        <div>
          <h2>两步验证状态</h2>
          <p v-if="!status">正在读取两步验证状态…</p>
          <p v-else-if="enabled">已启用。管理员密码登录后，还需要输入动态验证码或备用码才能进入后台。</p>
          <p v-else>未启用。管理员目前只使用密码登录，建议开启两步验证。</p>
        </div>
        <ElTag v-if="status" :type="enabled ? 'success' : 'info'" effect="plain" size="large">
          {{ enabled ? '已启用' : '未启用' }}
        </ElTag>
      </div>

      <!-- 备用码：仅在启用成功后的本次页面中显示 -->
      <section v-if="backupCodes.length" class="backup-panel" aria-labelledby="backup-title">
        <div class="backup-head">
          <div>
            <h3 id="backup-title">请立即保存备用码</h3>
            <p>
              以下备用码只显示这一次，关闭或刷新页面后无法再次查看。每个备用码只能使用一次；当手机丢失或验证器不可用时，可用它完成登录或停用两步验证。
            </p>
          </div>
          <ElButton type="primary" plain @click="copyText(backupCodes.join('\n'), '全部备用码')">
            复制全部备用码
          </ElButton>
        </div>
        <ul class="backup-grid">
          <li v-for="code in backupCodes" :key="code">
            <code>{{ code }}</code>
          </li>
        </ul>
      </section>

      <!-- 未启用：生成密钥 → 扫码/手动添加 → 输入 6 位码启用 -->
      <section v-if="status && !enabled" class="security-section">
        <h3>启用步骤</h3>
        <ol class="security-steps">
          <li>在手机上安装 Google Authenticator、Microsoft Authenticator 或其他支持 TOTP 的身份验证器。</li>
          <li>点击「生成密钥」，在验证器中扫码或手动输入下方密钥（账号：xycg.online，基于时间）。</li>
          <li>输入验证器中显示的 6 位动态验证码并提交；启用成功后会一次性展示 10 个备用码。</li>
        </ol>
        <ElAlert
          v-if="status.pending && !setup"
          type="warning"
          :closable="false"
          show-icon
          title="已存在待验证的密钥，但出于安全考虑不会再次显示。如需获取新密钥，请重新生成。"
          class="security-alert"
        />
        <div class="security-actions">
          <ElButton type="primary" :loading="busy" :disabled="loading" @click="generateSecret">
            {{ setup ? '重新生成密钥' : '生成密钥' }}
          </ElButton>
        </div>

        <div v-if="setup" class="setup-panel">
          <ElAlert
            type="warning"
            :closable="false"
            show-icon
            title="密钥只显示在本次页面中，请勿泄露"
            description="重新生成密钥会使之前的待验证密钥失效；请尽快在验证器中添加并完成启用。"
          />
          <div class="secret-row">
            <span class="secret-label">手动输入密钥</span>
            <code class="secret-value">{{ setup.secret }}</code>
            <ElButton size="small" @click="copyText(setup.secret, '密钥')">复制密钥</ElButton>
          </div>
          <div class="secret-row">
            <span class="secret-label">otpauth URI</span>
            <code class="uri-value">{{ setup.otpauthUrl }}</code>
            <ElButton size="small" @click="copyText(setup.otpauthUrl, 'otpauth URI')">复制 URI</ElButton>
          </div>
          <p class="setup-hint">
            在身份验证器中选择「手动输入密钥」，账号可填
            <b>{{ setup.account || 'xycg.online' }}</b>，密钥类型选择「基于时间」。支持 URI
            导入的验证器可直接导入上面的 otpauth 链接。
          </p>
          <div class="enable-row">
            <ElInput
              v-model.trim="enableCode"
              maxlength="6"
              inputmode="numeric"
              autocomplete="one-time-code"
              placeholder="6 位动态验证码"
              class="enable-input"
              @keyup.enter="enable"
            />
            <ElButton type="primary" :loading="busy" @click="enable">启用两步验证</ElButton>
          </div>
        </div>
      </section>

      <!-- 已启用：停用表单（当前密码 + 动态码/备用码） -->
      <section v-if="status && enabled" class="security-section">
        <h3>停用两步验证</h3>
        <p class="security-tip">
          停用前需要验证当前登录密码，以及一个当前有效的 6
          位动态验证码或尚未使用的备用码。停用后立即生效，管理员登录将只校验密码。
        </p>
        <div class="disable-form">
          <label class="field">
            <span>当前密码</span>
            <ElInput
              v-model="disableForm.password"
              type="password"
              show-password
              autocomplete="current-password"
              placeholder="请输入当前登录密码"
            />
          </label>
          <label class="field">
            <span>动态验证码 / 备用码</span>
            <ElInput
              v-model.trim="disableForm.code"
              autocomplete="one-time-code"
              maxlength="14"
              placeholder="6 位动态验证码或 10 位备用码"
              @keyup.enter="disable"
            />
          </label>
          <div class="disable-actions">
            <ElButton type="danger" :loading="busy" @click="disable">停用两步验证</ElButton>
          </div>
        </div>
        <p class="security-footnote">
          如果身份验证器与备用码都无法使用，请联系其他管理员在服务器侧处理；停用操作需要同时通过密码与动态码校验。
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.admin-security {
  display: grid;
  gap: 18px;
}

.security-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
}

.security-head h1 {
  margin: 0 0 6px;
  color: #17263c;
  font-size: 24px;
  letter-spacing: -0.3px;
}

.security-head p {
  max-width: 720px;
  margin: 0;
  color: #7a8ba3;
  font-size: 13px;
  line-height: 1.7;
}

.security-alert {
  margin: 0;
}

.security-card {
  display: grid;
  gap: 20px;
  min-height: 140px;
  padding: 22px 24px 24px;
  background: #fff;
  border: 1px solid #e6edf6;
  border-radius: 14px;
  box-shadow: 0 12px 34px -24px rgba(23, 48, 79, 0.28);
}

.security-status {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.security-status h2 {
  margin: 0 0 6px;
  color: #17263c;
  font-size: 17px;
}

.security-status p {
  margin: 0;
  color: #5f728b;
  font-size: 13px;
  line-height: 1.75;
}

.security-section {
  display: grid;
  gap: 12px;
  padding-top: 20px;
  border-top: 1px dashed #e3eaf3;
}

.security-section h3 {
  margin: 0;
  color: #17263c;
  font-size: 15px;
}

.security-steps {
  margin: 0;
  padding-left: 20px;
  color: #5f728b;
  font-size: 13px;
  line-height: 1.9;
}

.security-tip,
.security-footnote {
  margin: 0;
  color: #7a8ba3;
  font-size: 12.5px;
  line-height: 1.8;
}

.security-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.setup-panel {
  display: grid;
  gap: 12px;
  padding: 16px;
  border: 1px solid #e6edf6;
  border-radius: 12px;
  background: #f8fbff;
}

.secret-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.secret-label {
  flex: 0 0 96px;
  color: #5f728b;
  font-size: 12px;
  font-weight: 600;
}

.secret-value,
.uri-value {
  flex: 1 1 240px;
  padding: 8px 10px;
  border: 1px solid #dbe5f0;
  border-radius: 8px;
  background: #fff;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  word-break: break-all;
}

.secret-value {
  color: #17263c;
  font-size: 13px;
  letter-spacing: 0.6px;
}

.uri-value {
  color: #40536b;
  font-size: 12px;
  line-height: 1.6;
}

.setup-hint {
  margin: 0;
  color: #7a8ba3;
  font-size: 12px;
  line-height: 1.75;
}

.enable-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.enable-input {
  width: 220px;
}

.disable-form {
  display: grid;
  gap: 12px;
  max-width: 460px;
}

.field {
  display: grid;
  gap: 6px;
  color: #40536b;
  font-size: 12px;
  font-weight: 600;
}

.disable-actions {
  padding-top: 2px;
}

.backup-panel {
  display: grid;
  gap: 12px;
  padding: 16px;
  border: 1px solid #f0d9b5;
  border-radius: 12px;
  background: #fffaf0;
}

.backup-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}

.backup-head h3 {
  margin: 0 0 4px;
  color: #8a5a14;
  font-size: 15px;
}

.backup-head p {
  margin: 0;
  max-width: 700px;
  color: #7c6a4f;
  font-size: 12.5px;
  line-height: 1.75;
}

.backup-grid {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 8px;
}

.backup-grid li {
  padding: 8px 10px;
  border: 1px solid #f0d9b5;
  border-radius: 8px;
  background: #fff;
  text-align: center;
}

.backup-grid code {
  color: #17263c;
  font-size: 13px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  letter-spacing: 1px;
}

@media (max-width: 720px) {
  .security-card {
    padding: 18px 16px 20px;
  }

  .secret-label {
    flex-basis: 100%;
  }

  .security-status {
    flex-direction: column;
  }
}
</style>
