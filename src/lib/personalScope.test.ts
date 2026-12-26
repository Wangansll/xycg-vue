import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { beginPersonalScopeResolution, setPersonalScope, scopedStorageKey } from './personalScope'
import { useGuideProgressStore, GUIDE_PROGRESS_STORAGE_KEY } from '../stores/guideProgress'
import { useUserStore } from '../stores/user'

function localStorageMock(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key)
    },
    setItem: (key, value) => {
      data.set(key, String(value))
    },
  }
}

describe('personal scope isolation', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', localStorageMock())
    setPersonalScope(null)
    setActivePinia(createPinia())
  })

  it('keeps guest keys and namespaces account keys', () => {
    expect(scopedStorageKey('xycg_profile')).toBe('xycg_profile')
    setPersonalScope('u-a')
    expect(scopedStorageKey('xycg_profile')).toBe('xycg_u_u-a__xycg_profile')
    setPersonalScope('u-b')
    expect(scopedStorageKey('xycg_profile')).toBe('xycg_u_u-b__xycg_profile')
    setPersonalScope(null)
    expect(scopedStorageKey('xycg_profile')).toBe('xycg_profile')
  })

  it('does not copy or leak user data across guest/account switches', () => {
    const user = useUserStore()
    user.saveProfile({ name: '访客', klass: '访客班' })
    user.toggleFavorite('kb', 'guest-1', '访客资料')
    user.loadFromScope()

    setPersonalScope('u-a')
    user.loadFromScope()
    expect(user.profile).toEqual({ name: '', klass: '' })
    expect(user.favoriteCount).toBe(0)
    user.saveProfile({ name: '甲', klass: '甲班' })
    user.toggleFavorite('kb', 'a-1', '甲的收藏')

    setPersonalScope('u-b')
    user.loadFromScope()
    expect(user.profile.name).toBe('')
    expect(user.favoriteCount).toBe(0)
    user.saveProfile({ name: '乙', klass: '乙班' })

    setPersonalScope('u-a')
    user.loadFromScope()
    expect(user.profile).toEqual({ name: '甲', klass: '甲班' })
    expect(user.isFavorite('kb', 'a-1')).toBe(true)
    expect(user.isFavorite('kb', 'guest-1')).toBe(false)

    setPersonalScope(null)
    user.loadFromScope()
    expect(user.profile).toEqual({ name: '访客', klass: '访客班' })
    expect(user.isFavorite('kb', 'guest-1')).toBe(true)
    expect(user.isFavorite('kb', 'a-1')).toBe(false)
  })

  it('does not show guest data before the session scope is resolved', () => {
    localStorage.setItem('xycg_profile', JSON.stringify({ name: '访客', klass: '访客班' }))
    beginPersonalScopeResolution()
    expect(scopedStorageKey('xycg_profile')).toBe('xycg_pending__xycg_profile')
    const user = useUserStore()
    expect(user.profile).toEqual({ name: '', klass: '' })
    setPersonalScope(null)
    user.loadFromScope()
    expect(user.profile).toEqual({ name: '访客', klass: '访客班' })
  })

  it('isolates guide progress and clears the previous in-memory view on switch', () => {
    const guide = useGuideProgressStore()
    guide.toggleFavorite('flow-guest')
    expect(localStorage.getItem(GUIDE_PROGRESS_STORAGE_KEY)).toContain('flow-guest')

    setPersonalScope('u-a')
    guide.loadFromScope()
    expect(guide.isFavorite('flow-guest')).toBe(false)
    guide.toggleFavorite('flow-a')
    expect(localStorage.getItem(GUIDE_PROGRESS_STORAGE_KEY)).toContain('flow-guest')
    expect(localStorage.getItem(GUIDE_PROGRESS_STORAGE_KEY)).not.toContain('flow-a')
    expect(localStorage.getItem(scopedStorageKey(GUIDE_PROGRESS_STORAGE_KEY))).toContain('flow-a')
    expect(localStorage.getItem(scopedStorageKey(GUIDE_PROGRESS_STORAGE_KEY))).not.toContain('flow-guest')

    setPersonalScope(null)
    guide.loadFromScope()
    expect(guide.isFavorite('flow-guest')).toBe(true)
    expect(guide.isFavorite('flow-a')).toBe(false)
  })
})
