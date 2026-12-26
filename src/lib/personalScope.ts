import { ref } from 'vue'

/**
 * 本机个人数据的账号作用域。
 *
 * - 访客（未登录）使用原来的 key，保证已有本机数据不丢失；
 * - 登录用户使用 `xycg_u_<userId>__<原 key>`，不同账号互不可见；
 * - 切换账号 / 退出登录只切换作用域并重载内存，不拷贝、不合并访客数据；
 *   访客数据如需进入账号，必须由用户在「立即同步」等明确动作中确认。
 */
export const PENDING_SCOPE = '__pending__'
export const personalScopeId = ref<string | null>(null)

/**
 * 应用启动时先进入「登录态核验中」的占位作用域：个人数据读写落到独立的 pending key，
 * 不会在 session 核验完成前展示访客或其他账号的数据。核验结果出来后再切到访客或账号作用域。
 */
export function beginPersonalScopeResolution(): void {
  personalScopeId.value = PENDING_SCOPE
}

export function setPersonalScope(userId?: string | null): boolean {
  const next = userId === PENDING_SCOPE ? PENDING_SCOPE : userId ? String(userId) : null
  if (next === personalScopeId.value) return false
  personalScopeId.value = next
  return true
}

export function scopedStorageKey(baseKey: string): string {
  const id = personalScopeId.value
  if (id === PENDING_SCOPE) return `xycg_pending__${baseKey}`
  return id ? `xycg_u_${encodeURIComponent(id)}__${baseKey}` : baseKey
}

export function readScopedItem(baseKey: string): string | null {
  if (typeof localStorage === 'undefined') return null
  try {
    return localStorage.getItem(scopedStorageKey(baseKey))
  } catch {
    return null
  }
}

export function writeScopedItem(baseKey: string, value: string): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    localStorage.setItem(scopedStorageKey(baseKey), value)
    return true
  } catch {
    return false
  }
}

export function removeScopedItem(baseKey: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(scopedStorageKey(baseKey))
  } catch {
    /* 存储禁用时忽略 */
  }
}
