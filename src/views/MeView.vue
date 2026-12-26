<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { http } from '../api/client'
import { useAuthStore } from '../stores/auth'
import { useSiteStore } from '../stores/site'
import { useUserStore } from '../stores/user'
import { useDetailStore } from '../stores/detail'
import { useUiStore } from '../stores/ui'
import { useGuideProgressStore } from '../stores/guideProgress'
import { useCloudSyncStore } from '../lib/cloudSync'
import { SAVED_TYPE_NAMES } from '../lib/presentation'
import { GPA_STORAGE_KEY } from '../lib/gpa'
import { removeScopedItem } from '../lib/personalScope'
import { errorMessage } from '../lib/errors'
import type { SavedItem, SavedType } from '../types/site'
import PageHead from '../components/PageHead.vue'

const site = useSiteStore()
const user = useUserStore()
const auth = useAuthStore()
const detail = useDetailStore()
const ui = useUiStore()
const guideProgress = useGuideProgressStore()
const cloud = useCloudSyncStore()
const router = useRouter()

const name = ref(user.profile.name || '')
const klass = ref(user.profile.klass || '')
const timetableCount = computed(() => user.timetableCount)

// 云端回灌 / 导入 / 从云端恢复会直接改 user.profile；输入框没被手动改过时跟着更新。
// 用「当前值仍等于旧值」判断未编辑，避免把用户正在输入的内容覆盖掉。
watch(
  () => user.profile.name,
  (next, prev) => {
    if (name.value === (prev ?? '')) name.value = next ?? ''
  },
)
watch(
  () => user.profile.klass,
  (next, prev) => {
    if (klass.value === (prev ?? '')) klass.value = next ?? ''
  },
)

// ---------- 云同步 ----------
const cloudTone = computed(() => {
  switch (cloud.state) {
    case 'syncing':
      return 'busy'
    case 'synced':
      return 'ok'
    case 'empty':
      return 'empty'
    case 'error':
      return 'error'
    default:
      return 'idle'
  }
})

/** 服务端返回 UTC 的 'YYYY-MM-DD HH:MM:SS'；转成本机时区显示。 */
function formatCloudTime(value: string | number | null): string {
  if (value === null || value === '') return ''
  if (typeof value === 'number') {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    const pad = (n: number) => (n < 10 ? '0' : '') + n
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  }
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!match) return value
  const utc = new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
    ),
  )
  if (Number.isNaN(utc.getTime())) return value
  return formatCloudTime(utc.getTime())
}

const cloudMetaText = computed(() => {
  const parts: string[] = []
  if (cloud.revision > 0) parts.push(`云端版本 v${cloud.revision}`)
  if (cloud.updatedAt) parts.push(`云端更新于 ${formatCloudTime(cloud.updatedAt)}`)
  else if (cloud.lastSyncedAt) parts.push(`本机同步于 ${formatCloudTime(cloud.lastSyncedAt)}`)
  return parts.join(' · ')
})

async function syncNow(): Promise<void> {
  if (cloud.busy) return
  const ok = await cloud.syncNow()
  if (ok) ui.showToast('已用本机数据同步到云端')
  else ui.showToast(cloud.message || '同步失败，请稍后重试')
}

async function restoreFromCloud(): Promise<void> {
  if (cloud.busy) return
  const result = await cloud.pullFromCloud()
  if (result === 'restored') {
    name.value = user.profile.name
    klass.value = user.profile.klass
    ui.showToast('已从云端恢复并覆盖本机数据')
  } else if (result === 'empty') {
    ui.showToast('云端暂无数据，本机数据未改动')
  } else if (result === 'failed') {
    ui.showToast(cloud.message || '从云端恢复失败，请稍后重试')
  }
}

const cloudDeleteArmed = ref(false)
let cloudDeleteTimer: number | undefined

function disarmCloudDelete(): void {
  if (cloudDeleteTimer !== undefined) {
    window.clearTimeout(cloudDeleteTimer)
    cloudDeleteTimer = undefined
  }
  cloudDeleteArmed.value = false
}

async function deleteCloudData(): Promise<void> {
  if (cloud.busy) return
  if (!cloudDeleteArmed.value) {
    cloudDeleteArmed.value = true
    if (cloudDeleteTimer !== undefined) window.clearTimeout(cloudDeleteTimer)
    cloudDeleteTimer = window.setTimeout(() => {
      cloudDeleteArmed.value = false
      cloudDeleteTimer = undefined
    }, 5000)
    return
  }
  disarmCloudDelete()
  const ok = await cloud.removeCloudData()
  ui.showToast(ok ? '云端数据已删除，本机数据保留' : cloud.message || '删除云端数据失败，请稍后重试')
}

onMounted(() => {
  // main.ts 启动时已经 start 过；这里再调用一次作为兜底（重复调用无副作用），
  // 确保页面在 auth.user 变为已登录时无需刷新就能开始自动同步。
  cloud.start()
  void auth.restore()
})

async function logout(): Promise<void> {
  try {
    await auth.logout()
    ui.showToast('已退出登录')
  } catch {
    ui.showToast('已退出登录')
  }
}

// ---------- 账号数据导出与自助注销 ----------
interface AccountExportPayload {
  ok: boolean
  exportedAt: string
  account: { id: string; username: string; name: string; role: string; email: string | null }
  cloudData: unknown
  cloudRevision: number
  feedbackCount: number
}

const exportBusy = ref(false)
const exportError = ref('')

/** 本机日期 YYYY-MM-DD，用于下载文件名。 */
function localDateStamp(): string {
  const d = new Date()
  const pad = (n: number) => (n < 10 ? '0' : '') + n
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 导出当前账号的云端数据（GET /api/account/export），下载为 JSON；不读取也不改动本机数据。 */
async function exportAccountData(): Promise<void> {
  if (exportBusy.value) return
  if (!cloud.enabled) {
    exportError.value = '当前为本地演示模式，未启用云端账号服务'
    ui.showToast(exportError.value)
    return
  }
  exportBusy.value = true
  exportError.value = ''
  try {
    const { data } = await http.get<AccountExportPayload>('/account/export')
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `xycg-account-export-${localDateStamp()}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1500)
    ui.showToast('已导出账号数据')
  } catch (err) {
    const message = errorMessage(err, '账号数据导出失败，请稍后再试')
    exportError.value = message
    ui.showToast(message)
  } finally {
    exportBusy.value = false
  }
}

const showDeleteAccount = ref(false)
const deletePwd = ref('')
const deleteConfirm = ref('')
const deleteError = ref('')
const deleteBusy = ref(false)

function toggleDeleteAccount(): void {
  if (deleteBusy.value) return
  showDeleteAccount.value = !showDeleteAccount.value
  deleteError.value = ''
  if (!showDeleteAccount.value) {
    deletePwd.value = ''
    deleteConfirm.value = ''
  }
}

function cancelDeleteAccount(): void {
  if (deleteBusy.value) return
  showDeleteAccount.value = false
  deletePwd.value = ''
  deleteConfirm.value = ''
  deleteError.value = ''
}

async function deleteAccount(): Promise<void> {
  if (deleteBusy.value) return
  deleteError.value = ''
  if (!cloud.enabled) {
    deleteError.value = '当前为本地演示模式，未启用账号注销服务'
    ui.showToast(deleteError.value)
    return
  }
  if (auth.user?.role !== 'user') {
    deleteError.value = '管理员/编辑账号不支持自助注销，请联系管理员'
    return
  }
  if (!deletePwd.value) {
    deleteError.value = '请输入当前密码'
    return
  }
  if (deleteConfirm.value !== 'DELETE') {
    deleteError.value = '请输入 DELETE 以确认注销账号'
    return
  }
  deleteBusy.value = true
  try {
    await http.post('/account/delete', { password: deletePwd.value, confirm: 'DELETE' })
  } catch (err) {
    const message = errorMessage(err, '账号注销失败，请稍后再试')
    deleteError.value = message
    ui.showToast(message)
    deleteBusy.value = false
    return
  }
  // 注销成功：先暂停自动同步并作废在途请求，再清空本地数据与登录态，避免把空快照再次上传。
  try {
    cloud.pauseForLocalClear()
    user.clearAll()
    guideProgress.clearAll()
    try {
      removeScopedItem(GPA_STORAGE_KEY)
    } catch {
      /* 存储不可用时忽略 */
    }
    name.value = ''
    klass.value = ''
    deletePwd.value = ''
    deleteConfirm.value = ''
    showDeleteAccount.value = false
    auth.clear()
    ui.showToast('账号已注销')
  } finally {
    deleteBusy.value = false
  }
  void router.push('/').catch(() => {})
}

const showPasswordForm = ref(false)
const pwd = ref({ currentPassword: '', newPassword: '', confirmPassword: '' })
const pwdError = ref('')
const pwdBusy = ref(false)

function togglePasswordForm(): void {
  showPasswordForm.value = !showPasswordForm.value
  pwdError.value = ''
}

async function changePassword(): Promise<void> {
  if (pwdBusy.value) return
  pwdError.value = ''
  const value = pwd.value
  if (!value.currentPassword || !value.newPassword) {
    pwdError.value = '请输入当前密码和新密码'
    return
  }
  if (value.newPassword.length < 8 || value.newPassword.length > 72) {
    pwdError.value = '新密码长度需为 8-72 位'
    return
  }
  if (!/[A-Za-z]/.test(value.newPassword) || !/[0-9]/.test(value.newPassword)) {
    pwdError.value = '新密码至少包含字母和数字'
    return
  }
  if (value.newPassword !== value.confirmPassword) {
    pwdError.value = '两次输入的新密码不一致'
    return
  }
  if (value.currentPassword === value.newPassword) {
    pwdError.value = '新密码不能与当前密码相同'
    return
  }
  pwdBusy.value = true
  try {
    await auth.changePassword({
      currentPassword: value.currentPassword,
      newPassword: value.newPassword,
    })
    pwd.value = { currentPassword: '', newPassword: '', confirmPassword: '' }
    showPasswordForm.value = false
    ui.showToast('密码已修改，其他设备已退出登录')
  } catch (err) {
    pwdError.value = errorMessage(err, '密码修改失败，请稍后再试')
  } finally {
    pwdBusy.value = false
  }
}

const LIST_PREVIEW = 6
const favSearch = ref('')
const histSearch = ref('')
const favExpanded = ref(false)
const histExpanded = ref(false)

const filteredFavorites = computed(() => {
  const q = favSearch.value.trim().toLowerCase()
  const all = user.allFavorites
  return q ? all.filter((item) => item.name.toLowerCase().includes(q)) : all
})
const visibleFavorites = computed(() =>
  favExpanded.value ? filteredFavorites.value : filteredFavorites.value.slice(0, LIST_PREVIEW),
)

const filteredHistory = computed(() => {
  const q = histSearch.value.trim().toLowerCase()
  const all = user.history
  return q ? all.filter((item) => item.name.toLowerCase().includes(q)) : all
})
const visibleHistory = computed(() =>
  histExpanded.value ? filteredHistory.value : filteredHistory.value.slice(0, LIST_PREVIEW),
)

function save(): void {
  user.saveProfile({ name: name.value, klass: klass.value })
  name.value = user.profile.name
  klass.value = user.profile.klass
  ui.showToast('已保存')
}

let clearTimer: number | undefined
const clearArmed = ref(false)

function clear(): void {
  if (!clearArmed.value) {
    clearArmed.value = true
    clearTimer = window.setTimeout(() => {
      clearArmed.value = false
      clearTimer = undefined
    }, 3000)
    return
  }
  if (clearTimer !== undefined) {
    window.clearTimeout(clearTimer)
    clearTimer = undefined
  }
  clearArmed.value = false
  // 已登录时先暂停自动同步：清空本机不等于清空云端，不能把空快照自动 PUT 上去。
  if (auth.isAuthenticated) cloud.pauseForLocalClear()
  user.clearAll()
  guideProgress.clearAll()
  removeScopedItem(GPA_STORAGE_KEY)
  name.value = ''
  klass.value = ''
  ui.showToast(auth.isAuthenticated ? '已清空本机数据，云端数据保留' : '已清空')
}

function openItem(type: SavedType, id: string): void {
  detail.openSaved(type, id)
}

function removeFavorite(item: SavedItem): void {
  user.toggleFavorite(item.type, item.id, item.name)
  ui.showToast('已移除收藏')
}

function removeHistoryItem(item: SavedItem): void {
  user.removeHistory(item)
  ui.showToast('已移除足迹')
}

const importInput = ref<HTMLInputElement | null>(null)

function exportData(): void {
  const blob = new Blob([user.exportAllData()], { type: 'application/json;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  const d = new Date()
  const pad = (n: number) => (n < 10 ? '0' : '') + n
  a.download = `xycg-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1500)
  ui.showToast('已导出本机数据')
}

function pickImport(): void {
  importInput.value?.click()
}

function onImportFile(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files && input.files[0]
  input.value = ''
  if (!file) return
  if (file.size > 2 * 1024 * 1024) {
    ui.showToast('文件过大，请检查是否为正确的备份文件')
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    if (user.importAllData(String(reader.result || ''))) {
      name.value = user.profile.name
      klass.value = user.profile.klass
      ui.showToast('已导入')
    } else {
      ui.showToast('备份结构不对，已跳过导入')
    }
  }
  reader.onerror = () => ui.showToast('文件读取失败，请重试')
  reader.readAsText(file)
}

onBeforeUnmount(() => {
  if (clearTimer !== undefined) window.clearTimeout(clearTimer)
  disarmCloudDelete()
})
</script>

<template>
  <PageHead
    crumb="我的"
    title="我的"
    sub="登录后，姓名、班级、课表、收藏、足迹、GPA 与指南进度会随账号自动同步到云端；未登录时只保存在这台设备的浏览器里。"
  />

  <div class="container">
    <div class="panels">
      <div class="panel full">
        <div class="panel-h">
          <h3>账号</h3>
          <span class="tiny">{{ auth.user ? '已登录' : '未登录' }}</span>
        </div>
        <div class="bd">
          <template v-if="auth.user">
            <div class="set-row">
              <div>
                <div style="font-weight: 600">{{ auth.user.name || auth.user.username }}</div>
                <div class="tiny">
                  @{{ auth.user.username }} ·
                  {{
                    auth.user.role === 'user' ? '普通用户' : auth.user.role === 'admin' ? '管理员' : '编辑'
                  }}
                </div>
              </div>
              <div class="actions" style="margin-top: 0">
                <RouterLink v-if="auth.user.role !== 'user'" class="btn ghost" to="/admin/dashboard">
                  进入后台
                </RouterLink>
                <button class="btn ghost" type="button" @click="logout">退出登录</button>
              </div>
            </div>
            <div class="actions" style="margin-top: 12px">
              <button class="btn ghost" type="button" @click="togglePasswordForm">
                {{ showPasswordForm ? '收起修改密码' : '修改密码' }}
              </button>
            </div>
            <div v-if="showPasswordForm" class="pwd-box">
              <div class="field">
                <label>当前密码</label>
                <input
                  v-model="pwd.currentPassword"
                  class="inp"
                  type="password"
                  autocomplete="current-password"
                  placeholder="请输入当前密码"
                />
              </div>
              <div class="field">
                <label>新密码</label>
                <input
                  v-model="pwd.newPassword"
                  class="inp"
                  type="password"
                  autocomplete="new-password"
                  placeholder="8-72 位，需包含字母和数字"
                />
              </div>
              <div class="field">
                <label>确认新密码</label>
                <input
                  v-model="pwd.confirmPassword"
                  class="inp"
                  type="password"
                  autocomplete="new-password"
                  placeholder="再输入一次新密码"
                />
              </div>
              <p v-if="pwdError" class="tiny" style="color: #b43c28; margin: 8px 0 0">{{ pwdError }}</p>
              <div class="actions" style="margin-top: 10px">
                <button class="btn" type="button" :disabled="pwdBusy" @click="changePassword">
                  {{ pwdBusy ? '提交中…' : '确认修改密码' }}
                </button>
              </div>
            </div>
          </template>
          <template v-else>
            <p class="tiny" style="margin: 0 0 12px; line-height: 1.8">
              登录后可保持登录状态；管理员还能进入内容后台。登录后，课表、收藏、足迹、GPA
              与指南进度会随账号自动同步到云端，换设备登录也能取回。
            </p>
            <div class="actions" style="margin-top: 0">
              <RouterLink class="btn" to="/login">登录</RouterLink>
              <RouterLink class="btn ghost" to="/register">注册账号</RouterLink>
            </div>
          </template>
        </div>
      </div>

      <div v-if="auth.user" class="panel full cloud-panel">
        <div class="panel-h">
          <h3>云端同步</h3>
          <span class="cloud-badge" :class="'is-' + cloudTone">
            <i aria-hidden="true"></i>{{ cloud.stateLabel }}
          </span>
        </div>
        <div class="bd">
          <p class="cloud-lead">
            登录后，姓名、班级、课表、收藏、足迹、GPA 与指南进度会在这台设备与云端之间自动同步：改动后约 1
            秒自动保存，换设备登录会自动载入云端数据。
          </p>
          <p v-if="cloud.message" class="cloud-msg" :class="{ 'is-error': cloud.state === 'error' }">
            {{ cloud.message }}
          </p>
          <p v-if="cloudMetaText" class="cloud-meta tiny">{{ cloudMetaText }}</p>
          <div class="actions cloud-actions">
            <button class="btn" type="button" :disabled="!cloud.enabled || cloud.busy" @click="syncNow">
              {{ cloud.busy ? '同步中…' : '立即同步' }}
            </button>
            <button
              class="btn ghost"
              type="button"
              :disabled="!cloud.enabled || cloud.busy"
              @click="restoreFromCloud"
            >
              从云端恢复
            </button>
            <button
              class="btn ghost"
              :class="{ danger: cloudDeleteArmed }"
              type="button"
              :disabled="!cloud.enabled || cloud.busy"
              @click="deleteCloudData"
            >
              {{ cloudDeleteArmed ? '再点一次确认删除云端数据' : '删除云端数据' }}
            </button>
          </div>
          <p class="cloud-hint tiny">
            “立即同步”会用本机当前数据覆盖云端；“从云端恢复”会用云端数据覆盖本机；“删除云端数据”只删除云端记录，不会清空本机。
          </p>
        </div>
      </div>

      <div v-if="auth.user" class="panel full account-self">
        <div class="panel-h">
          <h3>数据导出与账号注销</h3>
          <span class="tiny">仅账号本人可操作</span>
        </div>
        <div class="bd">
          <p v-if="!cloud.enabled" class="self-hint tiny">
            当前为本地演示模式，未启用云端账号服务；“导出账号数据”和“注销账号”仅在登录真实后端账号后可用。
          </p>
          <div class="self-block">
            <div class="self-title">导出账号数据</div>
            <p class="self-lead">
              导出当前登录账号保存在云端的账号数据：账号信息（用户名、昵称、角色、绑定邮箱）、云端同步数据、云端版本号与个人反馈数量，保存为
              xycg-account-export-日期.json。文件不包含密码、登录令牌或验证码，也不会读取或改动本机数据。
            </p>
            <div class="actions self-actions">
              <button
                class="btn ghost"
                type="button"
                :disabled="exportBusy || !cloud.enabled"
                @click="exportAccountData"
              >
                {{ exportBusy ? '导出中…' : '导出账号数据' }}
              </button>
            </div>
            <p v-if="exportError" class="self-error">{{ exportError }}</p>
            <p class="self-hint tiny">
              与“导出本机数据”的区别：本机数据在下方“个人资料”区域导出，只包含这台设备浏览器里的内容；此处导出的是云端账号数据，两者互不替代。
            </p>
          </div>

          <div class="self-divider" aria-hidden="true"></div>

          <div class="self-block">
            <div class="self-title self-danger-title">注销账号</div>
            <template v-if="auth.user.role === 'user'">
              <p class="self-lead">
                注销账号<strong>不可恢复</strong>：将删除账号信息、邮箱绑定、云端同步数据、第三方登录绑定和个人反馈，并退出当前登录。本机尚未同步的数据不会随账号注销被删除，请先自行导出备份或清空本机数据；如需再次使用，需要重新注册。
              </p>
              <div class="actions self-actions">
                <button
                  class="btn ghost"
                  :class="{ danger: showDeleteAccount }"
                  type="button"
                  :disabled="deleteBusy || !cloud.enabled"
                  @click="toggleDeleteAccount"
                >
                  {{ showDeleteAccount ? '收起注销确认' : '注销账号' }}
                </button>
              </div>
              <div v-if="showDeleteAccount" class="pwd-box delete-box">
                <p class="self-warning">
                  此操作不可恢复。请输入当前密码，并输入 <strong>DELETE</strong> 后点击“确认注销账号”。
                </p>
                <div class="field">
                  <label for="account-delete-password">当前密码</label>
                  <input
                    id="account-delete-password"
                    v-model="deletePwd"
                    class="inp"
                    type="password"
                    autocomplete="current-password"
                    placeholder="请输入当前密码"
                    :disabled="deleteBusy"
                  />
                </div>
                <div class="field">
                  <label for="account-delete-confirm">确认输入 DELETE</label>
                  <input
                    id="account-delete-confirm"
                    v-model="deleteConfirm"
                    class="inp"
                    type="text"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="请输入 DELETE"
                    :disabled="deleteBusy"
                  />
                </div>
                <p v-if="deleteError" class="self-error">{{ deleteError }}</p>
                <div class="actions">
                  <button
                    class="btn danger"
                    type="button"
                    :disabled="deleteBusy || !cloud.enabled || !deletePwd || deleteConfirm !== 'DELETE'"
                    @click="deleteAccount"
                  >
                    {{ deleteBusy ? '注销中…' : '确认注销账号' }}
                  </button>
                  <button class="btn ghost" type="button" :disabled="deleteBusy" @click="cancelDeleteAccount">
                    取消
                  </button>
                </div>
              </div>
            </template>
            <template v-else>
              <p class="self-lead">
                当前账号为{{
                  auth.user.role === 'admin' ? '管理员' : '编辑'
                }}，不支持自助注销。如需注销，请联系管理员或通过后台管理处理，也可发送邮件至
                wangansll@qq.com。
              </p>
            </template>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-h">
          <h3>个人资料</h3>
          <span class="tiny">{{ auth.user ? '已登录 · 自动云同步' : '未登录 · 仅本机保存' }}</span>
        </div>
        <div class="bd">
          <div class="field">
            <label>姓名 / 昵称</label>
            <input v-model="name" class="inp" maxlength="100" placeholder="不填也能用" />
          </div>
          <div class="field" style="margin-top: 12px">
            <label>班级</label>
            <input v-model="klass" class="inp" maxlength="100" placeholder="如 2023级4班" />
          </div>
          <div class="actions">
            <button class="btn" @click="save">保存</button>
            <button class="btn ghost" @click="exportData">导出本机数据</button>
            <button class="btn ghost" @click="pickImport">导入备份</button>
            <input
              ref="importInput"
              type="file"
              accept="application/json,.json"
              style="display: none"
              @change="onImportFile"
            />
            <button class="btn ghost" :class="{ danger: clearArmed }" @click="clear">
              {{ clearArmed ? '再点一次确认清空' : '清空本机数据' }}
            </button>
          </div>
          <p class="tiny" style="margin: 12px 0 0; line-height: 1.8">
            {{
              auth.user
                ? '“清空本机数据”只清除这台设备上的缓存，不会删除云端数据；如需删除云端，请在上方“云端同步”里操作。'
                : '未登录时，以上资料只保存在这台设备的浏览器里。'
            }}
          </p>
        </div>
      </div>

      <div class="panel">
        <div class="panel-h"><h3>我的数据</h3></div>
        <div class="bd">
          <div class="set-row">
            <div>
              <div style="font-weight: 600">课表</div>
              <div class="tiny">已存 {{ timetableCount }} 门课</div>
            </div>
            <RouterLink class="r" to="/timetable">去管理 →</RouterLink>
          </div>
          <div class="set-row">
            <div>
              <div style="font-weight: 600">收藏</div>
              <div class="tiny">{{ user.allFavorites.length }} 条（资料 / 菜品 / 岗位）</div>
            </div>
            <RouterLink class="r" to="/me">本页查看 →</RouterLink>
          </div>
          <div class="set-row">
            <div>
              <div style="font-weight: 600">美食数据</div>
              <div class="tiny">
                {{ site.dishCount ?? '—' }} 条菜单 · {{ site.shopCount ?? '—' }} 家店 · 快照
                {{ site.snapshotDate || '日期未知' }}
              </div>
            </div>
            <RouterLink class="r" to="/food">去看看 →</RouterLink>
          </div>
          <div class="set-row">
            <div>
              <div style="font-weight: 600">校园资料</div>
              <div class="tiny">{{ site.kbCount ?? '—' }} 条，全部带出处</div>
            </div>
            <RouterLink class="r" to="/campus">去查 →</RouterLink>
          </div>
          <div class="set-row">
            <div>
              <div style="font-weight: 600">关于本站</div>
              <div class="tiny">数据来源、免责与隐私说明</div>
            </div>
            <button class="r link-button" type="button" @click="detail.openAbout()">查看 →</button>
          </div>
        </div>
      </div>

      <div class="panel full">
        <div class="panel-h">
          <h3>收藏与足迹</h3>
          <span class="tiny">{{ auth.user ? '已登录 · 自动云同步' : '未登录 · 仅本机保存' }}</span>
        </div>
        <div class="bd two-col">
          <div>
            <div class="mini-h">收藏 {{ filteredFavorites.length }}</div>
            <input v-model="favSearch" class="inp list-search" placeholder="按名称搜索收藏" />
            <div
              v-for="item in visibleFavorites"
              :key="item.type + ':' + item.id"
              class="set-row"
              @click="openItem(item.type, String(item.id))"
            >
              <div>
                <div style="font-weight: 600">{{ item.name }}</div>
                <div class="tiny">{{ SAVED_TYPE_NAMES[item.type] }}</div>
              </div>
              <div class="row-actions">
                <button class="mini-btn" type="button" @click.stop="removeFavorite(item)">移除</button>
                <span class="r">打开 →</span>
              </div>
            </div>
            <div v-if="!filteredFavorites.length" class="tiny" style="padding: 10px 0">
              还没有收藏。菜品、资料、岗位的详情里都有收藏按钮。
            </div>
            <button
              v-if="filteredFavorites.length > LIST_PREVIEW"
              class="toggle-btn"
              type="button"
              @click="favExpanded = !favExpanded"
            >
              {{ favExpanded ? '收起' : `展开全部（${filteredFavorites.length} 条）` }}
            </button>
          </div>
          <div>
            <div class="mini-h">最近看过 {{ filteredHistory.length }}</div>
            <input v-model="histSearch" class="inp list-search" placeholder="按名称搜索足迹" />
            <div
              v-for="item in visibleHistory"
              :key="item.type + ':' + item.id"
              class="set-row"
              @click="openItem(item.type, String(item.id))"
            >
              <div>
                <div style="font-weight: 600">{{ item.name }}</div>
                <div class="tiny">{{ SAVED_TYPE_NAMES[item.type] || '' }}</div>
              </div>
              <div class="row-actions">
                <button class="mini-btn" type="button" @click.stop="removeHistoryItem(item)">移除</button>
                <span class="r">打开 →</span>
              </div>
            </div>
            <div v-if="!filteredHistory.length" class="tiny" style="padding: 10px 0">
              还没有足迹。打开任意详情后会记在这里。
            </div>
            <button
              v-if="filteredHistory.length > LIST_PREVIEW"
              class="toggle-btn"
              type="button"
              @click="histExpanded = !histExpanded"
            >
              {{ histExpanded ? '收起' : `展开全部（${filteredHistory.length} 条）` }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.link-button {
  border: 0;
  background: none;
  color: var(--mute);
  font: inherit;
  cursor: pointer;
}

.list-search {
  margin: 8px 0 4px;
  font-size: 13px;
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.mini-btn {
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--mute);
  font: inherit;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 6px;
  cursor: pointer;
}

.mini-btn:hover {
  color: #c0392b;
  border-color: #c0392b;
}

.toggle-btn {
  margin-top: 6px;
  border: 0;
  background: none;
  color: var(--blue);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  padding: 4px 0;
}

.btn.danger {
  color: #c0392b;
  border-color: #c0392b;
}

.pwd-box {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px dashed rgba(186, 165, 122, 0.5);
  display: grid;
  gap: 10px;
  max-width: 420px;
}

.cloud-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.6;
  white-space: nowrap;
  background: #f3f6fb;
  color: var(--sub);
}

.cloud-badge i {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.cloud-badge.is-busy {
  background: #eef4ff;
  color: var(--blue);
}

.cloud-badge.is-busy i {
  animation: cloud-pulse 1s ease-in-out infinite;
}

.cloud-badge.is-ok {
  background: #eef8f1;
  color: #23824a;
}

.cloud-badge.is-empty {
  background: #fbf5e9;
  color: #966a22;
}

.cloud-badge.is-error {
  background: #fdf0ee;
  color: #b43c28;
}

@keyframes cloud-pulse {
  50% {
    opacity: 0.25;
  }
}

.cloud-lead {
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--sub);
}

.cloud-msg {
  margin: 0 0 8px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--sub);
}

.cloud-msg.is-error {
  color: #b43c28;
}

.cloud-meta {
  margin: 0 0 4px;
  line-height: 1.7;
}

.cloud-actions {
  flex-wrap: wrap;
  margin-top: 12px;
}

.cloud-actions .btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.cloud-hint {
  margin: 12px 0 0;
  line-height: 1.8;
}

.account-self .self-title {
  font-weight: 600;
  font-size: 14px;
}

.account-self .self-danger-title {
  color: #c0392b;
}

.account-self .self-lead {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.8;
  color: var(--sub);
}

.account-self .self-hint {
  margin: 10px 0 0;
  line-height: 1.8;
}

.account-self .self-actions {
  flex-wrap: wrap;
  margin-top: 10px;
}

.account-self .self-divider {
  margin: 18px 0;
  border-top: 1px dashed rgba(186, 165, 122, 0.5);
}

.account-self .self-error {
  margin: 8px 0 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: #b43c28;
}

.account-self .self-warning {
  margin: 0;
  font-size: 13px;
  line-height: 1.8;
  color: #b43c28;
}

.account-self .delete-box {
  max-width: 460px;
}

.account-self .btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
