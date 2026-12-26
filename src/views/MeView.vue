<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { http } from '../api/client'
import { markSignedOut, useAuthStore } from '../stores/auth'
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
const route = useRoute()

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
  const ticket = validStepupTicket()
  if (!ticket) {
    await openStepUp('cloud-delete')
    return
  }
  await performCloudDelete(ticket)
}

async function performCloudDelete(ticket: string): Promise<void> {
  const ok = await cloud.removeCloudData(ticket)
  if (ok) resetStepupTicket()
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
  } catch {
    /* 即使请求失败，本地登录态也已清空 */
  }
  ui.showToast('已退出登录')
  // 跳到登录页：明确告知本站凭证已清、第三方登录态仍在，第三方登录前要先过确认。
  void router.replace({ path: '/login', query: { logged_out: '1' } }).catch(() => {})
}

// ---------- 账号数据导出与自助注销（敏感操作：必须先完成本人验证） ----------
interface AccountExportPayload {
  ok: boolean
  exportedAt: string
  account: { id: string; username: string; name: string; role: string; email: string | null }
  cloudData: unknown
  cloudRevision: number
  feedbackCount: number
}

type StepUpAction = 'export' | 'delete' | 'cloud-delete'
type StepUpMethod = 'password' | 'email' | 'alipay'

// 本人验证票据只放内存：服务端 5 分钟有效、用一次作废，不写 localStorage / sessionStorage。
let stepupTicket = ''
let stepupTicketUntil = 0

const stepupOpen = ref(false)
const stepupAction = ref<StepUpAction>('export')
const stepupMethods = ref<{ password: boolean; email: string; alipay: boolean } | null>(null)
const stepupMethodsLoading = ref(false)
const stepupMethod = ref<StepUpMethod>('password')
const stepupPassword = ref('')
const stepupCode = ref('')
const stepupCodeSent = ref(false)
const stepupCooldown = ref(0)
const stepupBusy = ref(false)
const stepupError = ref('')

function selectStepupMethod(method: StepUpMethod): void {
  stepupMethod.value = method
  stepupError.value = ''
}
// 支付宝授权跳回后的“确认页”状态：支付宝网页授权在已登录的浏览器里是静默放行的，
// 不能让它一跳回来就自动导出，必须由用户看完说明后再亲手点一次确认。
const alipayBackOpen = ref(false)
const alipayBackAction = ref<StepUpAction>('export')
let stepupCooldownTimer: number | undefined

function clearStepupCooldown(): void {
  if (stepupCooldownTimer !== undefined) {
    window.clearInterval(stepupCooldownTimer)
    stepupCooldownTimer = undefined
  }
  stepupCooldown.value = 0
}

function startStepupCooldown(seconds = 60): void {
  clearStepupCooldown()
  stepupCooldown.value = seconds
  stepupCooldownTimer = window.setInterval(() => {
    stepupCooldown.value -= 1
    if (stepupCooldown.value <= 0) clearStepupCooldown()
  }, 1000)
}

function validStepupTicket(): string {
  if (stepupTicket && Date.now() < stepupTicketUntil) return stepupTicket
  stepupTicket = ''
  return ''
}

function resetStepupTicket(): void {
  stepupTicket = ''
  stepupTicketUntil = 0
}

/** 打开“验证本人身份”弹层；验证通过后会自动接着完成刚才被拦下的操作（导出 / 注销）。 */
async function openStepUp(action: StepUpAction, presetError = ''): Promise<void> {
  stepupAction.value = action
  stepupOpen.value = true
  stepupError.value = presetError
  stepupPassword.value = ''
  stepupCode.value = ''
  stepupCodeSent.value = false
  stepupMethods.value = null
  stepupMethodsLoading.value = true
  clearStepupCooldown()
  try {
    const { data } = await http.get<{ ok: boolean; password: boolean; email: string; alipay: boolean }>(
      '/account/stepup/methods',
    )
    const methods = {
      password: Boolean(data?.password),
      email: typeof data?.email === 'string' ? data.email : '',
      alipay: Boolean(data?.alipay),
    }
    stepupMethods.value = methods
    if (methods.password) stepupMethod.value = 'password'
    else if (methods.email) stepupMethod.value = 'email'
    else if (methods.alipay) stepupMethod.value = 'alipay'
  } catch (err) {
    stepupError.value = errorMessage(err, '无法获取可用的验证方式，请稍后再试')
  } finally {
    stepupMethodsLoading.value = false
  }
}

function closeStepUp(): void {
  if (stepupBusy.value) return
  stepupOpen.value = false
  stepupError.value = ''
  stepupPassword.value = ''
  stepupCode.value = ''
}

/** 本人验证通过：记下票据（仅内存），并自动继续刚才被拦下的操作。 */
async function onStepUpGranted(ticket: string, expiresIn: number): Promise<void> {
  if (!ticket) {
    stepupError.value = '验证响应异常，请重试'
    return
  }
  // 服务端票据 5 分钟有效；这里留 15 秒余量，避免踩点过期。
  const ttl = Math.max(30, (Number(expiresIn) || 300) - 15)
  stepupTicket = ticket
  stepupTicketUntil = Date.now() + ttl * 1000
  const action = stepupAction.value
  stepupOpen.value = false
  stepupError.value = ''
  stepupPassword.value = ''
  stepupCode.value = ''
  ui.showToast('本人验证通过')
  if (action === 'export') {
    await exportAccountData()
  } else if (action === 'delete') {
    showDeleteAccount.value = true
    deleteConfirm.value = ''
    deleteError.value = ''
  } else {
    const cloudTicket = validStepupTicket()
    if (cloudTicket) await performCloudDelete(cloudTicket)
  }
}

async function submitStepUpPassword(): Promise<void> {
  if (stepupBusy.value) return
  if (!stepupPassword.value) {
    stepupError.value = '请输入当前登录密码'
    return
  }
  stepupBusy.value = true
  stepupError.value = ''
  try {
    const { data } = await http.post<{ ok: boolean; ticket: string; expiresIn: number }>(
      '/account/stepup/password',
      { password: stepupPassword.value },
    )
    await onStepUpGranted(String(data?.ticket || ''), Number(data?.expiresIn) || 300)
  } catch (err) {
    stepupError.value = errorMessage(err, '身份验证失败，请重试')
  } finally {
    stepupBusy.value = false
  }
}

async function sendStepupCode(): Promise<void> {
  if (stepupBusy.value || stepupCooldown.value > 0) return
  stepupBusy.value = true
  stepupError.value = ''
  try {
    await http.post('/account/stepup/email/send', {})
    stepupCodeSent.value = true
    startStepupCooldown(60)
    ui.showToast('验证码已发送至绑定邮箱')
  } catch (err) {
    stepupError.value = errorMessage(err, '验证码发送失败，请稍后再试')
  } finally {
    stepupBusy.value = false
  }
}

async function submitStepUpCode(): Promise<void> {
  if (stepupBusy.value) return
  const code = stepupCode.value.trim()
  if (!/^\d{6}$/.test(code)) {
    stepupError.value = '请输入 6 位邮箱验证码'
    return
  }
  stepupBusy.value = true
  stepupError.value = ''
  try {
    const { data } = await http.post<{ ok: boolean; ticket: string; expiresIn: number }>(
      '/account/stepup/email/verify',
      { code },
    )
    await onStepUpGranted(String(data?.ticket || ''), Number(data?.expiresIn) || 300)
  } catch (err) {
    stepupError.value = errorMessage(err, '验证码验证失败，请重试')
  } finally {
    stepupBusy.value = false
  }
}

/** 支付宝重新授权：整页跳转，回调后带一次性票据回到 /me，但绝不自动执行，先停在确认页。 */
function startAlipayStepUp(): void {
  if (stepupBusy.value) return
  stepupBusy.value = true
  window.location.href = `/api/account/stepup/alipay/start?action=${stepupAction.value}`
}

/** 支付宝返回后用户在确认页亲手点了“确认导出 / 继续注销”才真正执行。 */
function confirmAlipayBack(): void {
  if (!validStepupTicket()) {
    alipayBackOpen.value = false
    ui.showToast('验证已过期，请重新验证')
    return
  }
  alipayBackOpen.value = false
  const action = alipayBackAction.value
  stepupAction.value = action
  if (action === 'export') {
    void exportAccountData()
  } else if (action === 'cloud-delete') {
    const ticket = validStepupTicket()
    if (ticket) void performCloudDelete(ticket)
  } else if (auth.user?.role === 'user') {
    deleteConfirm.value = ''
    deleteError.value = ''
    showDeleteAccount.value = true
  } else {
    resetStepupTicket()
    ui.showToast('当前账号不支持自助注销')
  }
}

/** 取消支付宝返回后的确认：票据立即作废，什么都不执行。 */
function cancelAlipayBack(): void {
  alipayBackOpen.value = false
  resetStepupTicket()
  ui.showToast('已取消本次验证')
}

function stepupErrorText(code: string): string {
  if (code === 'state') return '支付宝验证请求已过期，请重新发起验证。'
  if (code === 'denied') return '你取消了支付宝授权验证。'
  if (code === 'session') return '登录状态已变化，请重新验证或重新登录。'
  if (code === 'identity') return '支付宝返回的账号与当前登录账号不一致，验证未通过。'
  return '支付宝验证失败，请稍后再试。'
}

const exportBusy = ref(false)
const exportError = ref('')

/** 本机日期 YYYY-MM-DD，用于下载文件名。 */
function localDateStamp(): string {
  const d = new Date()
  const pad = (n: number) => (n < 10 ? '0' : '') + n
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 导出当前账号的云端数据（GET /api/account/export，必须带本人验证票据），下载为 JSON；不读取也不改动本机数据。 */
async function exportAccountData(): Promise<void> {
  if (exportBusy.value) return
  if (!cloud.enabled) {
    exportError.value = '当前为本地演示模式，未启用云端账号服务'
    ui.showToast(exportError.value)
    return
  }
  const ticket = validStepupTicket()
  if (!ticket) {
    // 没验证过（或票据已过期）：先弹本人验证，验证通过后会自动接着导出。
    await openStepUp('export')
    return
  }
  exportBusy.value = true
  exportError.value = ''
  try {
    const { data } = await http.get<AccountExportPayload>('/account/export', {
      headers: { 'x-stepup-ticket': ticket },
    })
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `xycg-account-export-${localDateStamp()}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1500)
    // 票据已在服务端一次性消耗，本地同步作废，避免下一个操作误以为“已验证”。
    resetStepupTicket()
    ui.showToast('已导出账号数据')
  } catch (err) {
    const message = errorMessage(err, '账号数据导出失败，请稍后再试')
    const status = (err as { status?: number }).status
    if (status === 403) {
      resetStepupTicket()
      await openStepUp('export', message)
      return
    }
    exportError.value = message
    ui.showToast(message)
  } finally {
    exportBusy.value = false
  }
}

const showDeleteAccount = ref(false)
const deleteConfirm = ref('')
const deleteError = ref('')
const deleteBusy = ref(false)

function cancelDeleteAccount(): void {
  if (deleteBusy.value) return
  showDeleteAccount.value = false
  deleteConfirm.value = ''
  deleteError.value = ''
}

/** 点“注销账号”：已通过本人验证则展开 DELETE 确认框，否则先弹身份验证。 */
async function startDeleteAccount(): Promise<void> {
  if (deleteBusy.value) return
  if (showDeleteAccount.value) {
    cancelDeleteAccount()
    return
  }
  deleteError.value = ''
  if (!validStepupTicket()) {
    await openStepUp('delete')
    return
  }
  deleteConfirm.value = ''
  showDeleteAccount.value = true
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
  if (deleteConfirm.value !== 'DELETE') {
    deleteError.value = '请输入 DELETE 以确认注销账号'
    return
  }
  const ticket = validStepupTicket()
  if (!ticket) {
    showDeleteAccount.value = false
    deleteConfirm.value = ''
    await openStepUp('delete', '本次验证已过期，请重新验证')
    return
  }
  deleteBusy.value = true
  try {
    await http.post('/account/delete', { confirm: 'DELETE', ticket })
  } catch (err) {
    const message = errorMessage(err, '账号注销失败，请稍后再试')
    const status = (err as { status?: number }).status
    deleteBusy.value = false
    if (status === 403) {
      // 票据过期 / 无效：收起确认框，重新走一遍本人验证
      resetStepupTicket()
      showDeleteAccount.value = false
      deleteConfirm.value = ''
      deleteError.value = ''
      await openStepUp('delete', message)
      return
    }
    deleteError.value = message
    ui.showToast(message)
    return
  }
  resetStepupTicket()
  // 注销成功：先暂停自动同步并作废在途请求，再清空本地数据与登录态，避免把空快照再次上传。
  try {
    cloud.pauseForLocalClear()
    user.clearAll()
    guideProgress.clearAll()
    removeScopedItem(GPA_STORAGE_KEY)
    name.value = ''
    klass.value = ''
    deleteConfirm.value = ''
    showDeleteAccount.value = false
    auth.clear()
    markSignedOut()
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

onMounted(async () => {
  // 支付宝重新授权验证回调：URL 上带一次性票据（或错误码），读完立刻从地址栏抹掉，避免刷新后重复使用。
  const q = route.query
  const ticketQ = typeof q.stepup_ticket === 'string' ? q.stepup_ticket : ''
  const errQ = typeof q.stepup_error === 'string' ? q.stepup_error : ''
  if (!ticketQ && !errQ) return
  const actionQ: StepUpAction =
    q.stepup_action === 'delete' ? 'delete' : q.stepup_action === 'cloud-delete' ? 'cloud-delete' : 'export'
  const rest: Record<string, string> = {}
  Object.keys(q).forEach((key) => {
    if (
      key === 'stepup_ticket' ||
      key === 'stepup_action' ||
      key === 'stepup_method' ||
      key === 'stepup_error'
    )
      return
    const value = q[key]
    if (typeof value === 'string') rest[key] = value
  })
  void router.replace({ path: route.path, query: rest })
  if (ticketQ) {
    await auth.restore()
    stepupTicket = ticketQ
    // 票据服务端 5 分钟有效，这里按 4 分钟算，给页面加载留余量
    stepupTicketUntil = Date.now() + 4 * 60 * 1000
    stepupAction.value = actionQ
    alipayBackAction.value = actionQ
    // 不自动导出、也不自动展开注销确认：先让用户看到“支付宝是静默放行的”这条事实，再亲手确认。
    alipayBackOpen.value = true
  } else {
    ui.showToast(stepupErrorText(errQ))
  }
})

onBeforeUnmount(() => {
  if (clearTimer !== undefined) window.clearTimeout(clearTimer)
  disarmCloudDelete()
  clearStepupCooldown()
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
              导出属于敏感操作：点击后需先完成本人验证（登录密码 / 绑定邮箱验证码 /
              支付宝重新授权，任选其一），验证通过后 5
              分钟内有效、用一次即作废。注意：支付宝重新授权在已登录支付宝的浏览器里会静默跳回、不会再次要求输密码或扫码（支付宝官方机制，无法强制弹窗），跳回后还必须在本页再点一次“确认导出”才会执行。与“导出本机数据”的区别：本机数据在下方“个人资料”区域导出，只包含这台设备浏览器里的内容；此处导出的是云端账号数据，两者互不替代。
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
                  @click="startDeleteAccount"
                >
                  {{ showDeleteAccount ? '收起注销确认' : '注销账号' }}
                </button>
              </div>
              <div v-if="showDeleteAccount" class="pwd-box delete-box">
                <p class="self-warning">
                  已通过本人验证。此操作不可恢复，请输入 <strong>DELETE</strong> 后点击“确认注销账号”。
                </p>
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
                    :disabled="deleteBusy || !cloud.enabled || deleteConfirm !== 'DELETE'"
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

      <!-- 敏感操作（导出账号数据 / 注销账号）前的本人验证弹层 -->
      <Teleport to="body">
        <div
          v-if="stepupOpen"
          class="stepup-mask"
          role="dialog"
          aria-modal="true"
          aria-labelledby="stepup-title"
        >
          <div class="stepup-modal">
            <div class="stepup-head">
              <h3 id="stepup-title">验证本人身份</h3>
              <button
                class="stepup-close"
                type="button"
                aria-label="关闭"
                :disabled="stepupBusy"
                @click="closeStepUp"
              >
                ×
              </button>
            </div>
            <p class="stepup-lead">
              为保护账号安全，{{
                stepupAction === 'delete'
                  ? '注销账号'
                  : stepupAction === 'cloud-delete'
                    ? '删除云端数据'
                    : '导出账号数据'
              }}前需要先确认是你本人在操作。
            </p>
            <p v-if="stepupMethodsLoading" class="stepup-hint">正在获取可用的验证方式…</p>
            <template v-else-if="stepupMethods">
              <div
                v-if="stepupMethods.password || stepupMethods.email || stepupMethods.alipay"
                class="stepup-tabs"
                role="tablist"
              >
                <button
                  v-if="stepupMethods.password"
                  type="button"
                  role="tab"
                  class="stepup-tab"
                  :class="{ active: stepupMethod === 'password' }"
                  :aria-selected="stepupMethod === 'password'"
                  :disabled="stepupBusy"
                  @click="selectStepupMethod('password')"
                >
                  登录密码
                </button>
                <button
                  v-if="stepupMethods.email"
                  type="button"
                  role="tab"
                  class="stepup-tab"
                  :class="{ active: stepupMethod === 'email' }"
                  :aria-selected="stepupMethod === 'email'"
                  :disabled="stepupBusy"
                  @click="selectStepupMethod('email')"
                >
                  邮箱验证码
                </button>
                <button
                  v-if="stepupMethods.alipay"
                  type="button"
                  role="tab"
                  class="stepup-tab"
                  :class="{ active: stepupMethod === 'alipay' }"
                  :aria-selected="stepupMethod === 'alipay'"
                  :disabled="stepupBusy"
                  @click="selectStepupMethod('alipay')"
                >
                  支付宝验证
                </button>
              </div>

              <template v-if="stepupMethod === 'password' && stepupMethods.password">
                <div class="field">
                  <label for="stepup-password">当前登录密码</label>
                  <input
                    id="stepup-password"
                    v-model="stepupPassword"
                    class="inp stepup-input"
                    type="password"
                    autocomplete="current-password"
                    placeholder="请输入当前登录密码"
                    :disabled="stepupBusy"
                    @keyup.enter="submitStepUpPassword"
                  />
                </div>
                <div class="stepup-actions">
                  <button
                    class="btn stepup-submit"
                    type="button"
                    :disabled="stepupBusy || !stepupPassword"
                    @click="submitStepUpPassword"
                  >
                    {{ stepupBusy ? '验证中…' : '验证并继续' }}
                  </button>
                  <button class="btn ghost" type="button" :disabled="stepupBusy" @click="closeStepUp">
                    取消
                  </button>
                </div>
              </template>

              <template v-else-if="stepupMethod === 'email' && stepupMethods.email">
                <p class="stepup-hint">验证码会发送到绑定邮箱 {{ stepupMethods.email }}。</p>
                <div class="stepup-code-row">
                  <input
                    id="stepup-code"
                    v-model="stepupCode"
                    class="inp stepup-input"
                    type="text"
                    inputmode="numeric"
                    maxlength="6"
                    autocomplete="one-time-code"
                    placeholder="请输入 6 位验证码"
                    :disabled="stepupBusy"
                    @keyup.enter="submitStepUpCode"
                  />
                  <button
                    class="btn ghost stepup-send"
                    type="button"
                    :disabled="stepupBusy || stepupCooldown > 0"
                    @click="sendStepupCode"
                  >
                    {{
                      stepupCooldown > 0
                        ? `${stepupCooldown}s 后重发`
                        : stepupCodeSent
                          ? '重新发送'
                          : '发送验证码'
                    }}
                  </button>
                </div>
                <div class="stepup-actions">
                  <button
                    class="btn stepup-submit"
                    type="button"
                    :disabled="stepupBusy || stepupCode.trim().length !== 6"
                    @click="submitStepUpCode"
                  >
                    {{ stepupBusy ? '验证中…' : '验证并继续' }}
                  </button>
                  <button class="btn ghost" type="button" :disabled="stepupBusy" @click="closeStepUp">
                    取消
                  </button>
                </div>
              </template>

              <template v-else-if="stepupMethod === 'alipay' && stepupMethods.alipay">
                <p class="stepup-hint">
                  将跳转到支付宝。注意：这台浏览器已经登录支付宝时，支付宝会直接静默放行跳回，不会让你再输密码、扫码或点同意（支付宝网页授权无法强制二次确认）。跳回本站后还需要你亲手再点一次确认，才会{{
                    stepupAction === 'delete'
                      ? '进入注销确认'
                      : stepupAction === 'cloud-delete'
                        ? '确认删除云端数据'
                        : '导出账号数据'
                  }}。
                </p>
                <div class="stepup-actions">
                  <button
                    class="btn stepup-submit"
                    type="button"
                    :disabled="stepupBusy"
                    @click="startAlipayStepUp"
                  >
                    {{ stepupBusy ? '跳转中…' : '去支付宝验证' }}
                  </button>
                  <button class="btn ghost" type="button" :disabled="stepupBusy" @click="closeStepUp">
                    取消
                  </button>
                </div>
              </template>

              <p v-else class="stepup-hint stepup-error">
                当前账号没有可用的验证方式（未设置登录密码、未绑定邮箱、未绑定支付宝），暂时无法执行该操作。
              </p>
            </template>
            <p v-if="stepupError" class="stepup-error">{{ stepupError }}</p>
          </div>
        </div>

        <!-- 支付宝授权跳回后的确认页：不自动导出、不自动进入注销，必须用户亲手确认 -->
        <div
          v-if="alipayBackOpen"
          class="stepup-mask"
          role="dialog"
          aria-modal="true"
          aria-labelledby="alipay-back-title"
        >
          <div class="stepup-modal">
            <div class="stepup-head">
              <h3 id="alipay-back-title">支付宝已静默返回</h3>
              <button class="stepup-close" type="button" aria-label="关闭" @click="cancelAlipayBack">
                ×
              </button>
            </div>
            <p class="stepup-lead">
              刚才跳到支付宝又立刻跳了回来，全程没有让你输密码、扫码或点同意——因为这台浏览器已经登录着支付宝，支付宝对已授权的应用会直接静默放行。这是支付宝网页授权的固定行为，站点没有任何参数能强制它二次确认。
            </p>
            <p class="stepup-hint">
              所以这一跳只能核对“浏览器里的支付宝账号”和当前账号
              {{ auth.user ? '@' + auth.user.username : '' }}
              绑定的那个是否一致，不能证明此刻操作的是你本人。要继续{{
                alipayBackAction === 'delete'
                  ? '注销账号'
                  : alipayBackAction === 'cloud-delete'
                    ? '删除云端数据'
                    : '导出账号数据'
              }}，请在这里亲手点一次确认；不确认则票据作废。想要真正的当次验证，请改用登录密码或绑定邮箱验证码。
            </p>
            <div class="stepup-actions">
              <button class="btn stepup-submit" type="button" @click="confirmAlipayBack">
                {{
                  alipayBackAction === 'delete'
                    ? '继续注销'
                    : alipayBackAction === 'cloud-delete'
                      ? '确认删除'
                      : '确认导出'
                }}
              </button>
              <button class="btn ghost" type="button" @click="cancelAlipayBack">取消本次验证</button>
            </div>
          </div>
        </div>
      </Teleport>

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

/* ---------- 本人验证弹层（导出 / 注销前的 step-up） ---------- */
.stepup-mask {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 25, 45, 0.48);
}

.stepup-modal {
  width: min(420px, 100%);
  max-height: calc(100vh - 40px);
  overflow-y: auto;
  padding: 20px 22px 22px;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 18px 48px rgba(15, 25, 45, 0.28);
}

.stepup-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.stepup-head h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: #1c2b3a;
}

.stepup-close {
  border: none;
  background: transparent;
  font-size: 22px;
  line-height: 1;
  padding: 2px 8px;
  color: #7d8a99;
  cursor: pointer;
  border-radius: 6px;
}

.stepup-close:hover {
  background: #f1f4f8;
  color: #1c2b3a;
}

.stepup-lead {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.8;
  color: var(--sub);
}

.stepup-hint {
  margin: 10px 0 0;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--sub);
}

.stepup-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}

.stepup-tab {
  border: 1px solid #d7dde6;
  background: #fff;
  color: #42536a;
  border-radius: 999px;
  padding: 5px 14px;
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.stepup-tab.active {
  border-color: var(--blue);
  background: #eef4ff;
  color: var(--blue);
  font-weight: 600;
}

.stepup-modal .field {
  margin-top: 12px;
}

.stepup-input {
  width: 100%;
}

.stepup-code-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.stepup-code-row .stepup-input {
  flex: 1 1 auto;
  min-width: 0;
}

.stepup-send {
  flex: 0 0 auto;
  white-space: nowrap;
}

.stepup-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 16px;
}

.stepup-error {
  margin: 12px 0 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: #b43c28;
}

.stepup-modal .btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
