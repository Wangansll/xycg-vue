import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { USE_MOCK } from '../api/client'
import { userDataApi, UserDataRequestError } from '../api/user-data'
import type {
  GpaRow,
  UserCloudData,
  UserDataFavorites,
  UserDataGetResult,
  UserDataPutResult,
  UserDataTimetable,
} from '../api/user-data'
import type { SavedItem, SavedType } from '../types/site'
import { GPA_STORAGE_KEY } from './gpa'
import { normalizeTimetableState } from './timetable'
import type { Course } from './timetable'
import { useAuthStore } from '../stores/auth'
import { useGuideProgressStore } from '../stores/guideProgress'
import { useUserStore } from '../stores/user'
import { readScopedItem, removeScopedItem, scopedStorageKey, writeScopedItem } from './personalScope'

/**
 * 个人数据云同步引擎（登录态）：
 *
 * 1. 登录（含恢复会话）后 GET 云端：
 *    - 云端有数据 → 整体回灌到本地 store 并写回原 localStorage key，记录 revision；
 *    - 云端为空且本机有任何个人数据 → 以 baseRevision=0 PUT 上传本机快照；
 *    - 云端为空且本机也为空 → 状态「云端为空」。
 * 2. 初始同步完成后开始监听本机个人数据变化（user store 的 profile/timetable/favorites/history、
 *    guideProgress store、GPA 的 localStorage），防抖 1000ms 后带 baseRevision 自动 PUT。
 * 3. 409 冲突 → 采用服务端最新快照回灌本地并更新 revision，记录「已采用云端最新数据」，不重试。
 * 4. 网络/5xx 失败 → 退避 1.5s 重试一次；仍失败则进入「同步失败」，同一份数据不会反复重试，
 *    直到用户再次改动本地数据或手动操作。本机数据始终保留。
 * 5. 退出登录 / 会话失效 → 停止定时器与自动上传、清空同步状态和 revision，不动本机数据。
 *
 * 说明：GPA 由 GpaView 直接读写普通 localStorage（不在本任务的改动范围内），没有响应式 store，
 * 所以这里用 1s 轮询 + storage 事件感知 GPA 变化；其余数据通过 Vue 响应式监听。
 */

export type CloudSyncState = 'idle' | 'syncing' | 'synced' | 'empty' | 'error'

export const CLOUD_SYNC_LABELS: Record<CloudSyncState, string> = {
  idle: '未同步',
  syncing: '同步中…',
  synced: '已同步',
  empty: '云端为空',
  error: '同步失败',
}

export type PullFromCloudResult = 'restored' | 'empty' | 'failed' | 'skipped'

/** 本地改动后等待多久自动保存。 */
export const AUTO_SYNC_DEBOUNCE_MS = 1000

/** 网络类失败只短暂退避重试一次，不无限重试。 */
const SYNC_RETRY_DELAY_MS = 1500

/** GPA 没有响应式 store，靠轮询感知变化。 */
const GPA_POLL_MS = 1000

const MAX_GPA_ROWS = 500

/** 与 server/user-data.cjs 的校验上限保持一致：快照必须先裁剪成后端能接受的形状。 */
const MAX_CLOUD_BYTES = 512 * 1024
const MAX_COURSES = 200
const MAX_FAVORITES_PER_TYPE = 200
const MAX_HISTORY = 100
const MAX_WEEKS = 30

const SAVED_TYPES: SavedType[] = ['kb', 'dish', 'opp']
const CLOUD_PAUSED_KEY = 'xycg_cloud_sync_paused'

function isSyncPaused(): boolean {
  return readScopedItem(CLOUD_PAUSED_KEY) === '1'
}

function setSyncPaused(paused: boolean): void {
  if (paused) writeScopedItem(CLOUD_PAUSED_KEY, '1')
  else removeScopedItem(CLOUD_PAUSED_KEY)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.round(num)))
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length
  return text.length * 3
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 后端 SavedItem 要求 type/id/name/ts 都存在且类型正确，本机旧数据可能缺少 ts。 */
function cleanSavedItem(value: unknown): SavedItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Record<string, unknown>
  const type = item.type
  if (type !== 'kb' && type !== 'dish' && type !== 'opp') return null
  let id: string | number
  if (typeof item.id === 'string') {
    const text = item.id.slice(0, 128)
    if (!text) return null
    id = text
  } else if (isFiniteNumber(item.id)) {
    id = item.id
  } else {
    return null
  }
  const name = (typeof item.name === 'string' ? item.name : '').slice(0, 200)
  const ts = isFiniteNumber(item.ts) ? item.ts : Number(item.ts)
  return { type, id, name, ts: Number.isFinite(ts) ? ts : 0 }
}

function cleanSavedList(value: unknown, limit: number): SavedItem[] {
  if (!Array.isArray(value)) return []
  const out: SavedItem[] = []
  for (const item of value) {
    if (out.length >= limit) break
    const clean = cleanSavedItem(item)
    if (clean) out.push(clean)
  }
  return out
}

function cleanFavoritesForCloud(value: UserDataFavorites | undefined): UserDataFavorites {
  const source = value && typeof value === 'object' ? value : ({} as Partial<UserDataFavorites>)
  const out = {} as UserDataFavorites
  SAVED_TYPES.forEach((type) => {
    out[type] = cleanSavedList(source[type], MAX_FAVORITES_PER_TYPE)
  })
  return out
}

/** 课程字段裁剪到后端白名单允许的长度/范围（先 normalize，再兜底裁剪）。 */
function cleanTimetableForCloud(value: unknown): UserDataTimetable {
  const normalized = normalizeTimetableState(value)
  const list: Course[] = []
  for (const course of normalized.list) {
    if (list.length >= MAX_COURSES) break
    const s = clampInt(course.s, 1, 5, 1)
    const span = clampInt(course.span, 1, 6 - s, 1)
    const id = String(course.id || '').slice(0, 64) || `c${list.length + 1}`
    const weeks = Array.from(
      new Set(
        (Array.isArray(course.w) ? course.w : []).filter(
          (week) => Number.isInteger(week) && week >= 1 && week <= 30,
        ),
      ),
    )
      .sort((a, b) => a - b)
      .slice(0, MAX_WEEKS)
    list.push({
      id,
      n: String(course.n || '').slice(0, 80),
      t: String(course.t || '').slice(0, 40),
      r: String(course.r || '').slice(0, 60),
      day: clampInt(course.day, 1, 7, 1),
      s,
      span,
      w: weeks,
      c: course.c,
    })
  }
  return { list, week: clampInt(normalized.week, 1, 30, 1) }
}

function readGpaRaw(): string {
  return readScopedItem(GPA_STORAGE_KEY) ?? ''
}

/**
 * GPA 行只保留 GpaView 认识的四个字符串字段；空行（GpaView 每次挂载都会生成一行空白输入）
 * 与损坏行丢弃，避免无意义的自动保存。
 */
function normalizeGpaRows(value: unknown): GpaRow[] {
  if (!Array.isArray(value)) return []
  const rows: GpaRow[] = []
  for (const item of value) {
    if (rows.length >= MAX_GPA_ROWS) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const raw = item as Record<string, unknown>
    const name =
      typeof raw.name === 'string' || typeof raw.name === 'number' ? String(raw.name).slice(0, 120) : ''
    const credit =
      typeof raw.credit === 'string' || typeof raw.credit === 'number' ? String(raw.credit).slice(0, 32) : ''
    const score =
      typeof raw.score === 'string' || typeof raw.score === 'number' ? String(raw.score).slice(0, 32) : ''
    if (!name.trim() && !credit.trim() && !score.trim()) continue
    const rawId =
      typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id).trim().slice(0, 64) : ''
    rows.push({ id: rawId || `g${rows.length + 1}`, name, credit, score })
  }
  return rows
}

function writeGpaRows(rows: GpaRow[]): void {
  // 配额满或被禁用时 writeScopedItem 返回 false：本机内存状态仍可用，下次保存再试。
  writeScopedItem(GPA_STORAGE_KEY, JSON.stringify(rows))
}

function hasPersonalData(data: UserCloudData): boolean {
  if (data.profile.name || data.profile.klass) return true
  if (data.timetable.list.length) return true
  if (data.favorites.kb.length || data.favorites.dish.length || data.favorites.opp.length) return true
  if (data.history.length) return true
  if ((data.gpa?.length ?? 0) > 0) return true
  if (Object.keys(data.guideProgress ?? {}).length > 0) return true
  return false
}

interface Snapshot {
  data: UserCloudData
  /** 序列化后的快照，用来判断“本地是否有变化”与作为已同步基准。 */
  json: string
  /** 构建快照时读到的 GPA 原始字符串。 */
  gpaRaw: string
}

export const useCloudSyncStore = defineStore('cloudSync', () => {
  const auth = useAuthStore()
  const user = useUserStore()
  const guide = useGuideProgressStore()

  const state = ref<CloudSyncState>('idle')
  const revision = ref(0)
  const updatedAt = ref<string | null>(null)
  const message = ref('')
  const lastSyncedAt = ref<number | null>(null)

  // ---- 引擎内部状态（非响应式） ----
  let started = false
  /** 当前是否有已登录账号（激活中）。 */
  let authed = false
  /** 初始同步完成且自动上传已开启。 */
  let hydrated = false
  /** 是否有网络操作正在进行，避免并发 PUT 用同一个 baseRevision 互相打架。 */
  let running = false
  /** 会话代次：登录/退出/暂停时自增，用来丢弃过期的异步结果。 */
  let runSeq = 0
  /** 最近一次与云端对齐（或主动放弃上传）的快照；本地快照等于它时不会发请求。 */
  let baselineJson = ''
  /** 上一次上传失败（重试后仍失败）的快照；等于它时不自动重发，直到本地再次变化。 */
  let failedJson = ''
  let lastGpaRaw: string | null = null
  let autoTimer: ReturnType<typeof setTimeout> | undefined
  let pollTimer: ReturnType<typeof setInterval> | undefined
  let disposers: Array<() => void> = []

  const enabled = computed(() => !USE_MOCK)
  const busy = computed(() => state.value === 'syncing')
  const stateLabel = computed(() => CLOUD_SYNC_LABELS[state.value])

  function clearAutoTimer(): void {
    if (autoTimer !== undefined) {
      clearTimeout(autoTimer)
      autoTimer = undefined
    }
  }

  function stopPoll(): void {
    if (pollTimer !== undefined) {
      clearInterval(pollTimer)
      pollTimer = undefined
    }
  }

  /** 作废正在进行的异步操作与待触发的定时器（退出登录、暂停自动同步时调用）。 */
  function resetRuntime(): void {
    runSeq += 1
    clearAutoTimer()
    running = false
  }

  function buildSnapshot(): Snapshot {
    const gpaRaw = readGpaRaw()
    let gpaInput: unknown = []
    if (gpaRaw) {
      try {
        gpaInput = JSON.parse(gpaRaw)
      } catch {
        gpaInput = []
      }
    }
    const part = user.snapshotForCloud()
    const data: UserCloudData = {
      profile: {
        name: String(part.profile.name ?? '')
          .trim()
          .slice(0, 100),
        klass: String(part.profile.klass ?? '')
          .trim()
          .slice(0, 100),
      },
      timetable: cleanTimetableForCloud(part.timetable),
      favorites: cleanFavoritesForCloud(part.favorites),
      history: cleanSavedList(part.history, MAX_HISTORY),
      gpa: normalizeGpaRows(gpaInput),
      guideProgress: guide.exportForCloud(),
    }
    return { data, json: JSON.stringify(data), gpaRaw }
  }

  /** 把当前本机快照记为基准（之后本地快照等于它时不会触发自动上传）。 */
  function markBaseline(): void {
    const snap = buildSnapshot()
    baselineJson = snap.json
    lastGpaRaw = snap.gpaRaw
    failedJson = ''
  }

  /** 把云端快照整体回灌到本机 store 与原 localStorage key，不触发自动上传。 */
  function applyCloudData(raw: UserCloudData): void {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('云端数据格式异常')
    }
    user.applyCloudData(raw)
    guide.applyCloudData(raw.guideProgress)
    writeGpaRows(normalizeGpaRows(raw.gpa))
    lastGpaRaw = readGpaRaw()
  }

  /** 409：采用服务端最新数据并更新 revision，避免无限重试。 */
  function adoptConflict(error: UserDataRequestError): void {
    if (error.revision !== undefined) revision.value = error.revision
    updatedAt.value = error.updatedAt ?? null
    if (error.data) {
      try {
        applyCloudData(error.data)
      } catch {
        hydrated = false
        state.value = 'error'
        message.value = '云端数据已更新但格式异常，本机数据未改动；请稍后点“从云端恢复”重试'
        return
      }
      markBaseline()
      hydrated = true
      lastSyncedAt.value = Date.now()
      state.value = 'synced'
      message.value = '云端数据已在其他设备更新，已采用云端最新数据'
      return
    }
    // 理论上的兜底：冲突响应没有可用数据。本机数据保持不动，等下一次本地改动再用新版本号保存。
    markBaseline()
    hydrated = true
    state.value = 'empty'
    message.value = '云端数据已更新，但当前没有可恢复的数据；本机数据已保留'
  }

  function failMessage(error: unknown, fallback: string): string {
    if (error instanceof UserDataRequestError) return error.message
    if (error instanceof Error && error.message) return error.message
    return fallback
  }

  function currentUserId(): string {
    return String(auth.user?.id || '')
  }

  /** 旧账号/旧标签的在途响应：runSeq 已变化，或当前页面认定的账号已不是请求预期账号。 */
  function isStale(seq: number, expectedUserId: string): boolean {
    return seq !== runSeq || !authed || !expectedUserId || currentUserId() !== expectedUserId
  }

  async function getWithRetry(seq: number, expectedUserId: string): Promise<UserDataGetResult> {
    try {
      return await userDataApi.get(expectedUserId)
    } catch (error) {
      if (!(error instanceof UserDataRequestError) || !error.retryable || isStale(seq, expectedUserId)) {
        throw error
      }
      await wait(SYNC_RETRY_DELAY_MS)
      if (isStale(seq, expectedUserId)) throw error
      return await userDataApi.get(expectedUserId)
    }
  }

  /**
   * PUT 快照。baseRevision 为 undefined 时强制覆盖（最后写入生效）；
   * allowRetry 时仅对网络类/5xx 错误退避重试一次。
   */
  async function putWithRetry(
    snap: Snapshot,
    baseRevision: number | undefined,
    allowRetry: boolean,
    seq: number,
    expectedUserId: string,
  ): Promise<UserDataPutResult> {
    if (utf8ByteLength(snap.json) > MAX_CLOUD_BYTES) {
      throw new UserDataRequestError({
        code: 'too_large',
        message: '本机数据超过 512KB，无法同步到云端；本机数据不受影响',
        retryable: false,
      })
    }
    const send = (): Promise<UserDataPutResult> => userDataApi.put(snap.data, baseRevision, expectedUserId)
    try {
      return await send()
    } catch (error) {
      if (
        !allowRetry ||
        !(error instanceof UserDataRequestError) ||
        !error.retryable ||
        isStale(seq, expectedUserId)
      ) {
        throw error
      }
      await wait(SYNC_RETRY_DELAY_MS)
      if (isStale(seq, expectedUserId)) throw error
      return await send()
    }
  }

  function scheduleAuto(delayMs = AUTO_SYNC_DEBOUNCE_MS): void {
    if (!authed || !hydrated) return
    clearAutoTimer()
    autoTimer = setTimeout(() => {
      autoTimer = undefined
      void flushAuto()
    }, delayMs)
  }

  /** 每次操作结束后，如果本机快照又变了（且不在失败锁定中），继续排队自动保存。 */
  function afterOperation(): void {
    if (!authed || !hydrated || running) return
    const snap = buildSnapshot()
    lastGpaRaw = snap.gpaRaw
    if (snap.json === baselineJson || snap.json === failedJson) return
    scheduleAuto()
  }

  function handleLocalChange(): void {
    if (!authed || !hydrated || USE_MOCK) return
    const snap = buildSnapshot()
    lastGpaRaw = snap.gpaRaw
    if (snap.json === baselineJson || snap.json === failedJson) return
    scheduleAuto()
  }

  function onGpaMaybeChanged(): void {
    if (!authed || !hydrated || USE_MOCK) return
    if (readGpaRaw() === lastGpaRaw) return
    handleLocalChange()
  }

  function startPoll(): void {
    if (pollTimer !== undefined || USE_MOCK) return
    pollTimer = setInterval(() => onGpaMaybeChanged(), GPA_POLL_MS)
  }

  /** 初始同步：GET 云端 → 有数据回灌 / 无数据时按需上传本机快照。 */
  async function initialize(seq: number): Promise<void> {
    const expectedUserId = currentUserId()
    if (!authed || !expectedUserId || seq !== runSeq) return
    running = true
    state.value = 'syncing'
    message.value = ''
    try {
      const remote = await getWithRetry(seq, expectedUserId)
      if (isStale(seq, expectedUserId)) return
      if (remote.data) {
        applyCloudData(remote.data)
        revision.value = remote.revision
        updatedAt.value = remote.updatedAt
        markBaseline()
        hydrated = true
        lastSyncedAt.value = Date.now()
        state.value = 'synced'
        return
      }
      // 云端没有记录
      revision.value = remote.revision
      updatedAt.value = remote.updatedAt
      const snap = buildSnapshot()
      if (!hasPersonalData(snap.data)) {
        markBaseline()
        hydrated = true
        state.value = 'empty'
        return
      }
      // 云端为空、本机有数据：不自动上传。
      // 访客与账号作用域已隔离；账号作用域中残留的数据可能是之前保存的，
      // 是否作为第一版写入空云端必须由用户点「立即同步」明确确认。
      hydrated = false
      state.value = 'empty'
      message.value = '云端暂无数据；本机有未上传的数据，确认要上传时请点击“立即同步”'
    } catch (error) {
      if (isStale(seq, expectedUserId)) return
      if (error instanceof UserDataRequestError && error.isConflict && error.code !== 'identity_mismatch') {
        adoptConflict(error)
        return
      }
      // 初始同步没有完成：不开启自动上传，避免在不知道云端版本的情况下覆盖云端。
      hydrated = false
      state.value = 'error'
      message.value = failMessage(error, '云端同步失败，请稍后重试')
    } finally {
      if (!isStale(seq, expectedUserId)) {
        running = false
        afterOperation()
      }
    }
  }

  /** 防抖到点后的自动保存：带 baseRevision 的乐观锁 PUT。 */
  async function flushAuto(): Promise<void> {
    if (!authed || !hydrated || running || USE_MOCK) return
    const seq = runSeq
    const expectedUserId = currentUserId()
    if (!expectedUserId) return
    const snap = buildSnapshot()
    lastGpaRaw = snap.gpaRaw
    if (snap.json === baselineJson || snap.json === failedJson) return
    running = true
    state.value = 'syncing'
    message.value = ''
    try {
      const result = await putWithRetry(snap, revision.value, true, seq, expectedUserId)
      if (isStale(seq, expectedUserId)) return
      revision.value = result.revision
      updatedAt.value = result.updatedAt
      baselineJson = snap.json
      failedJson = ''
      lastSyncedAt.value = Date.now()
      state.value = 'synced'
    } catch (error) {
      if (isStale(seq, expectedUserId)) return
      if (error instanceof UserDataRequestError && error.isConflict && error.code !== 'identity_mismatch') {
        adoptConflict(error)
        return
      }
      // 同一份快照不再自动重试（failedJson）；用户再次改动或手动操作时会重新尝试。
      failedJson = snap.json
      state.value = 'error'
      message.value = failMessage(error, '自动同步失败，请稍后重试；本机数据未丢失')
    } finally {
      if (!isStale(seq, expectedUserId)) {
        running = false
        afterOperation()
      }
    }
  }

  function activate(): void {
    resetRuntime()
    authed = true
    hydrated = false
    baselineJson = ''
    failedJson = ''
    revision.value = 0
    updatedAt.value = null
    lastSyncedAt.value = null
    lastGpaRaw = readGpaRaw()
    if (USE_MOCK) {
      // 开发演示模式登录态只在浏览器里，没有服务端 cookie；不发请求，避免触发 401 被误登出。
      state.value = 'idle'
      message.value = '当前为本地演示模式，未启用云同步；使用真实后端登录后可自动同步'
      return
    }
    if (isSyncPaused()) {
      state.value = 'idle'
      message.value = '自动同步已暂停；本机数据保留，点击“立即同步”可重新上传，或点“从云端恢复”取回云端数据'
      return
    }
    startPoll()
    void initialize(runSeq)
  }

  function deactivate(): void {
    resetRuntime()
    authed = false
    hydrated = false
    baselineJson = ''
    failedJson = ''
    stopPoll()
    revision.value = 0
    updatedAt.value = null
    lastSyncedAt.value = null
    state.value = 'idle'
    message.value = ''
  }

  /**
   * 开始监听登录态与个人数据变化。由 main.ts 在应用启动时调用；
   * 页面（MeView）挂载时也会调用作为兜底。重复调用无副作用。
   */
  function start(): void {
    if (started) return
    started = true
    disposers.push(
      watch(
        () => auth.user?.id ?? '',
        (id) => {
          if (id) activate()
          else deactivate()
        },
        { immediate: true },
      ),
    )
    disposers.push(
      watch(
        () => [user.profile, user.timetable, user.favorites, user.history, guide.flows],
        () => handleLocalChange(),
        { deep: true },
      ),
    )
    if (typeof window !== 'undefined') {
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === scopedStorageKey(GPA_STORAGE_KEY)) onGpaMaybeChanged()
      }
      window.addEventListener('storage', onStorage)
      disposers.push(() => window.removeEventListener('storage', onStorage))
    }
    if (typeof document !== 'undefined') {
      const onVisibility = () => {
        if (document.visibilityState === 'visible') onGpaMaybeChanged()
      }
      document.addEventListener('visibilitychange', onVisibility)
      disposers.push(() => document.removeEventListener('visibilitychange', onVisibility))
    }
  }

  /** 停止监听并清空运行时状态（主要给测试/热更新兜底；正常业务不需要调用）。 */
  function stop(): void {
    disposers.forEach((dispose) => dispose())
    disposers = []
    resetRuntime()
    stopPoll()
    authed = false
    hydrated = false
    baselineJson = ''
    failedJson = ''
    state.value = 'idle'
    message.value = ''
    started = false
  }

  /**
   * 立即同步：强制 PUT 当前本机数据（不传 baseRevision → 服务端按最后写入覆盖），
   * 成功后用返回的 revision 更新基准并恢复自动同步。
   */
  async function syncNow(): Promise<boolean> {
    if (USE_MOCK) {
      message.value = '当前为本地演示模式，未启用云同步'
      return false
    }
    if (!authed || !auth.isAuthenticated) {
      message.value = '请先登录后再同步'
      return false
    }
    if (running) return false
    clearAutoTimer()
    const seq = runSeq
    const expectedUserId = currentUserId()
    if (!expectedUserId) return false
    const snap = buildSnapshot()
    lastGpaRaw = snap.gpaRaw
    running = true
    state.value = 'syncing'
    message.value = ''
    try {
      const result = await putWithRetry(snap, undefined, true, seq, expectedUserId)
      if (isStale(seq, expectedUserId)) return false
      revision.value = result.revision
      updatedAt.value = result.updatedAt
      baselineJson = snap.json
      failedJson = ''
      hydrated = true
      lastSyncedAt.value = Date.now()
      state.value = 'synced'
      message.value = '已用本机当前数据覆盖云端'
      setSyncPaused(false)
      return true
    } catch (error) {
      if (isStale(seq, expectedUserId)) return false
      if (error instanceof UserDataRequestError && error.isConflict && error.code !== 'identity_mismatch') {
        adoptConflict(error)
        return false
      }
      failedJson = snap.json
      state.value = 'error'
      message.value = failMessage(error, '同步失败，请稍后重试')
      return false
    } finally {
      if (!isStale(seq, expectedUserId)) {
        running = false
        afterOperation()
      }
    }
  }

  /**
   * 从云端恢复：GET 并用云端快照覆盖本机。云端没有数据时只提示「云端暂无数据」，
   * 不修改本机数据，也不改变当前的自动同步开关状态（不会偷偷上传本机数据）。
   */
  async function pullFromCloud(): Promise<PullFromCloudResult> {
    if (USE_MOCK) {
      message.value = '当前为本地演示模式，未启用云同步'
      return 'failed'
    }
    if (!authed || !auth.isAuthenticated) {
      message.value = '请先登录后再从云端恢复'
      return 'failed'
    }
    if (running) return 'skipped'
    clearAutoTimer()
    const seq = runSeq
    const expectedUserId = currentUserId()
    if (!expectedUserId) return 'failed'
    running = true
    state.value = 'syncing'
    message.value = ''
    try {
      const remote = await getWithRetry(seq, expectedUserId)
      if (isStale(seq, expectedUserId)) return 'skipped'
      revision.value = remote.revision
      updatedAt.value = remote.updatedAt
      if (!remote.data) {
        state.value = 'empty'
        message.value = '云端暂无数据，本机数据未改动'
        return 'empty'
      }
      applyCloudData(remote.data)
      markBaseline()
      hydrated = true
      lastSyncedAt.value = Date.now()
      state.value = 'synced'
      message.value = '已从云端恢复并覆盖本机数据'
      setSyncPaused(false)
      return 'restored'
    } catch (error) {
      if (isStale(seq, expectedUserId)) return 'skipped'
      state.value = 'error'
      message.value = failMessage(error, '从云端恢复失败，请稍后重试')
      return 'failed'
    } finally {
      if (!isStale(seq, expectedUserId)) {
        running = false
        afterOperation()
      }
    }
  }

  /**
   * 删除云端数据：只 DELETE 云端记录，本机数据原样保留，revision 归零。
   * 删除后暂停自动上传（hydrated=false），避免下一次本地改动又把数据悄悄传回云端；
   * 用户可点「立即同步」重新上传，或点「从云端恢复」重新读取。
   */
  async function removeCloudData(stepUpTicket: string): Promise<boolean> {
    if (USE_MOCK) {
      message.value = '当前为本地演示模式，未启用云同步'
      return false
    }
    if (!authed || !auth.isAuthenticated) {
      message.value = '请先登录后再删除云端数据'
      return false
    }
    if (!stepUpTicket) {
      message.value = '删除云端数据前需要先完成本人身份验证'
      return false
    }
    if (running) return false
    clearAutoTimer()
    const seq = runSeq
    const expectedUserId = currentUserId()
    if (!expectedUserId) return false
    running = true
    state.value = 'syncing'
    message.value = ''
    try {
      await userDataApi.delete(expectedUserId, stepUpTicket)
      if (isStale(seq, expectedUserId)) return false
      revision.value = 0
      updatedAt.value = null
      lastSyncedAt.value = null
      hydrated = false
      baselineJson = ''
      failedJson = ''
      state.value = 'empty'
      message.value = '云端数据已删除，本机数据保留；自动同步已暂停，点击“立即同步”可重新上传'
      setSyncPaused(true)
      return true
    } catch (error) {
      if (isStale(seq, expectedUserId)) return false
      state.value = 'error'
      message.value = failMessage(error, '删除云端数据失败，请稍后重试')
      return false
    } finally {
      if (!isStale(seq, expectedUserId)) {
        running = false
        afterOperation()
      }
    }
  }

  /**
   * 「清空本机数据」前调用：只停自动同步并作废进行中的请求，保留云端与 revision。
   * 这样清空本机不会被自动上传成空数据把云端覆盖掉。
   */
  function pauseForLocalClear(): void {
    if (!authed) return
    resetRuntime()
    hydrated = false
    baselineJson = ''
    failedJson = ''
    state.value = 'idle'
    setSyncPaused(true)
    message.value = USE_MOCK
      ? '本机数据已清空；当前为本地演示模式，未启用云同步'
      : '本机数据已清空，云端数据保留；自动同步已暂停，可从云端恢复或点“立即同步”重新上传'
  }

  return {
    state,
    revision,
    updatedAt,
    message,
    lastSyncedAt,
    enabled,
    busy,
    stateLabel,
    start,
    stop,
    syncNow,
    pullFromCloud,
    removeCloudData,
    pauseForLocalClear,
  }
})
