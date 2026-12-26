import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import type { Profile, SavedItem, SavedType, TimetableState } from '../types/site'
import type { UserCloudData } from '../api/user-data'
import { normalizeTimetableState, currentTeachingWeek } from '../lib/timetable'
import { scopedStorageKey } from '../lib/personalScope'

const PREFIX = 'xycg_'

function readStorage<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback
  try {
    const raw = localStorage.getItem(scopedStorageKey(PREFIX + key))
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as T | null
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

function writeStorage(key: string, value: unknown): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(scopedStorageKey(PREFIX + key), JSON.stringify(value))
  } catch {
    /* localStorage 可能已满或被禁用，页面继续可用 */
  }
}

function removeStorage(key: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(scopedStorageKey(PREFIX + key))
  } catch {
    /* ignore */
  }
}

function readFavorites(type: SavedType): SavedItem[] {
  const list = readStorage<SavedItem[]>('fav_' + type, [])
  return Array.isArray(list) ? list : []
}

export const useUserStore = defineStore('user', () => {
  const profile = ref<Profile>(readStorage<Profile>('profile', { name: '', klass: '' }))
  const savedTimetable = normalizeTimetableState(
    readStorage<TimetableState>('timetable2', { list: [], week: 1 }),
  )
  // 刷新时默认回到校历当前周，不沿用上次翻到的周次。
  const timetable = ref<TimetableState>({ ...savedTimetable, week: currentTeachingWeek() })
  const favorites = reactive<Record<SavedType, SavedItem[]>>({
    kb: readFavorites('kb'),
    dish: readFavorites('dish'),
    opp: readFavorites('opp'),
  })
  const history = ref<SavedItem[]>(readStorage<SavedItem[]>('hist', []))

  /** 账号切换时从当前作用域重新装载；不写入旧账号，也不读取其他作用域。 */
  function loadFromScope(): void {
    profile.value = readStorage<Profile>('profile', { name: '', klass: '' })
    const saved = normalizeTimetableState(readStorage<TimetableState>('timetable2', { list: [], week: 1 }))
    timetable.value = { ...saved, week: currentTeachingWeek() }
    favorites.kb = readFavorites('kb')
    favorites.dish = readFavorites('dish')
    favorites.opp = readFavorites('opp')
    history.value = readStorage<SavedItem[]>('hist', [])
  }

  const allFavorites = computed(() =>
    [...favorites.kb, ...favorites.dish, ...favorites.opp].sort((a, b) => (b.ts || 0) - (a.ts || 0)),
  )
  const favoriteCount = computed(() => allFavorites.value.length)
  const historyCount = computed(() => history.value.length)
  const timetableCount = computed(() => timetable.value.list?.length || 0)

  function saveProfile(next: Profile): void {
    profile.value = { name: next.name.trim(), klass: next.klass.trim() }
    writeStorage('profile', profile.value)
  }

  function setTimetable(next: TimetableState): void {
    timetable.value = normalizeTimetableState(next)
    writeStorage('timetable2', timetable.value)
  }

  function isFavorite(type: SavedType, id: string | number): boolean {
    return favorites[type].some((item) => String(item.id) === String(id))
  }

  function toggleFavorite(type: SavedType, id: string | number, name: string): boolean {
    const list = favorites[type]
    const index = list.findIndex((item) => String(item.id) === String(id))
    if (index >= 0) {
      list.splice(index, 1)
    } else {
      list.unshift({ type, id, name, ts: Date.now() })
      if (list.length > 200) list.splice(200)
    }
    writeStorage('fav_' + type, list)
    return index < 0
  }

  function pushHistory(item: Omit<SavedItem, 'ts'>): void {
    const next = history.value.filter(
      (entry) => !(entry.type === item.type && String(entry.id) === String(item.id)),
    )
    next.unshift({ ...item, ts: Date.now() })
    history.value = next.slice(0, 30)
    writeStorage('hist', history.value)
  }

  function removeHistory(item: SavedItem): void {
    history.value = history.value.filter(
      (entry) => !(entry.type === item.type && String(entry.id) === String(item.id)),
    )
    writeStorage('hist', history.value)
  }

  /** 聚合全部本机数据为 JSON 字符串，供「导出本机数据」下载备份。 */
  function exportAllData(): string {
    return JSON.stringify({
      app: 'xycg',
      version: 1,
      exportedAt: new Date().toISOString(),
      profile: { name: profile.value.name, klass: profile.value.klass },
      timetable: { list: timetable.value.list || [], week: timetable.value.week || 1 },
      favorites: { kb: [...favorites.kb], dish: [...favorites.dish], opp: [...favorites.opp] },
      history: [...history.value],
    })
  }

  const SAVED_TYPES: SavedType[] = ['kb', 'dish', 'opp']

  function isSavedItem(value: unknown): value is SavedItem {
    if (!value || typeof value !== 'object') return false
    const item = value as Record<string, unknown>
    return (
      (item.type === 'kb' || item.type === 'dish' || item.type === 'opp') &&
      (typeof item.id === 'string' || typeof item.id === 'number') &&
      typeof item.name === 'string'
    )
  }

  /**
   * 从备份 JSON 逐项导入，profile/timetable/favorites/history 各自容错：
   * 坏结构的一节跳过不报错，至少成功导入一节返回 true，全部无效返回 false。
   */
  function importAllData(raw: string): boolean {
    let data: Record<string, unknown>
    try {
      data = JSON.parse(String(raw || '')) as Record<string, unknown>
      if (!data || typeof data !== 'object' || Array.isArray(data)) return false
    } catch {
      return false
    }
    let imported = 0
    const prof = data.profile as Partial<Profile> | undefined
    if (prof && typeof prof === 'object' && typeof prof.name === 'string' && typeof prof.klass === 'string') {
      saveProfile({ name: prof.name, klass: prof.klass })
      imported++
    }
    const tt = data.timetable as Partial<TimetableState> | undefined
    if (tt && typeof tt === 'object' && Array.isArray(tt.list)) {
      setTimetable(normalizeTimetableState(tt))
      imported++
    }
    const fav = data.favorites as Record<string, unknown> | undefined
    if (fav && typeof fav === 'object') {
      SAVED_TYPES.forEach((type) => {
        const list = fav[type]
        if (!Array.isArray(list)) return
        const valid = list.filter(isSavedItem).slice(0, 200)
        favorites[type] = valid
        writeStorage('fav_' + type, valid)
        imported++
      })
    }
    if (Array.isArray(data.history)) {
      const valid = data.history.filter(isSavedItem).slice(0, 30)
      history.value = valid
      writeStorage('hist', valid)
      imported++
    }
    return imported > 0
  }

  function clearAll(): void {
    profile.value = { name: '', klass: '' }
    timetable.value = { list: [], week: 1 }
    favorites.kb = []
    favorites.dish = []
    favorites.opp = []
    history.value = []
    ;['profile', 'timetable2', 'fav_kb', 'fav_dish', 'fav_opp', 'hist'].forEach(removeStorage)
  }

  type UserStoreCloudPart = Pick<UserCloudData, 'profile' | 'timetable' | 'favorites' | 'history'>

  /** 打包云同步快照中的用户数据部分（纯 JSON、深拷贝，不改变本机状态）。 */
  function snapshotForCloud(): UserStoreCloudPart {
    return {
      profile: { name: profile.value.name, klass: profile.value.klass },
      timetable: {
        list: (timetable.value.list || []).map((course) => ({ ...course, w: [...(course.w || [])] })),
        week: timetable.value.week || 1,
      },
      favorites: {
        kb: favorites.kb.map((item) => ({ ...item })),
        dish: favorites.dish.map((item) => ({ ...item })),
        opp: favorites.opp.map((item) => ({ ...item })),
      },
      history: history.value.map((item) => ({ ...item })),
    }
  }

  /**
   * 用云端快照整体覆盖本机的用户数据，并写回原来的 localStorage key
   * （profile / timetable2 / fav_kb / fav_dish / fav_opp / hist）。
   * 缺失或损坏的分区按「空」处理而不是保留旧值：这次同步以云端为唯一来源，
   * 否则其他设备上删掉的条目会在本机“复活”，下一次自动保存又把它们写回云端。
   */
  function applyCloudData(raw: unknown): void {
    const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}

    const rawProfile =
      data.profile && typeof data.profile === 'object' && !Array.isArray(data.profile)
        ? (data.profile as Record<string, unknown>)
        : {}
    const nextProfile: Profile = {
      name: typeof rawProfile.name === 'string' ? rawProfile.name.trim().slice(0, 100) : '',
      klass: typeof rawProfile.klass === 'string' ? rawProfile.klass.trim().slice(0, 100) : '',
    }
    profile.value = nextProfile
    writeStorage('profile', nextProfile)

    const nextTimetable = normalizeTimetableState(data.timetable)
    timetable.value = nextTimetable
    writeStorage('timetable2', nextTimetable)

    const rawFavorites =
      data.favorites && typeof data.favorites === 'object' && !Array.isArray(data.favorites)
        ? (data.favorites as Record<string, unknown>)
        : {}
    SAVED_TYPES.forEach((type) => {
      const list = rawFavorites[type]
      const valid = Array.isArray(list) ? list.filter(isSavedItem).slice(0, 200) : []
      favorites[type] = valid
      writeStorage('fav_' + type, valid)
    })

    const nextHistory = Array.isArray(data.history) ? data.history.filter(isSavedItem).slice(0, 100) : []
    history.value = nextHistory
    writeStorage('hist', nextHistory)
  }

  return {
    profile,
    timetable,
    favorites,
    history,
    allFavorites,
    favoriteCount,
    historyCount,
    timetableCount,
    saveProfile,
    loadFromScope,
    setTimetable,
    isFavorite,
    toggleFavorite,
    pushHistory,
    removeHistory,
    exportAllData,
    importAllData,
    clearAll,
    snapshotForCloud,
    applyCloudData,
  }
})
