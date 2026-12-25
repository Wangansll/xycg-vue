import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { GUIDE_PROGRESS_STORAGE_KEY, useGuideProgressStore } from './guideProgress'

const storage = new Map<string, string>()

function localStorageMock(options: { failWrites?: boolean } = {}): Storage {
  return {
    get length(): number {
      return storage.size
    },
    clear: () => storage.clear(),
    getItem: (key: string) => storage.get(key) ?? null,
    key: (index: number) => Array.from(storage.keys())[index] ?? null,
    removeItem: (key: string) => void storage.delete(key),
    setItem: (key: string, value: string) => {
      if (options.failWrites) throw new Error('quota')
      storage.set(key, value)
    },
  }
}

function readPersisted(): Record<string, { favorite: boolean; materials: number[] }> {
  const parsed = JSON.parse(String(localStorage.getItem(GUIDE_PROGRESS_STORAGE_KEY))) as {
    version: number
    flows: Record<string, { favorite: boolean; materials: number[] }>
  }
  return parsed.flows
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', localStorageMock())
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('guideProgress store · 进度与收藏', () => {
  it('按 flow 保存材料索引和收藏，重新创建 store 后仍能恢复', () => {
    const first = useGuideProgressStore()
    first.toggleFavorite('flow-leave')
    first.toggleMaterial('flow-leave', 2, 4)
    first.toggleMaterial('flow-leave', 0, 4)

    expect(first.checkedIndexes('flow-leave', 4)).toEqual([0, 2])
    expect(first.progressFor('flow-leave', 4)).toEqual({ done: 2, total: 4, complete: false })

    setActivePinia(createPinia())
    const restored = useGuideProgressStore()
    expect(restored.isFavorite('flow-leave')).toBe(true)
    expect(restored.checkedIndexes('flow-leave', 4)).toEqual([0, 2])
  })

  it('取消勾选和收藏后移除空记录', () => {
    const store = useGuideProgressStore()
    store.toggleMaterial('flow-a', 1, 2)
    store.toggleMaterial('flow-a', 1, 2)

    expect(store.flows['flow-a']).toBeUndefined()
    expect(readPersisted()['flow-a']).toBeUndefined()

    store.toggleFavorite('flow-b')
    expect(store.favoriteCount).toBe(1)
    store.toggleFavorite('flow-b')
    expect(store.favoriteCount).toBe(0)
    expect(store.flows['flow-b']).toBeUndefined()
  })

  it('忽略越界索引和非法索引，并在下一次合法写入时清理越界持久化数据', () => {
    localStorage.setItem(
      GUIDE_PROGRESS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        flows: {
          'flow-a': { favorite: true, materials: [0, 2, 99] },
        },
      }),
    )
    const store = useGuideProgressStore()
    expect(store.checkedIndexes('flow-a', 3)).toEqual([0, 2])
    expect(store.progressFor('flow-a', 3)).toEqual({ done: 2, total: 3, complete: false })

    store.toggleMaterial('flow-a', -1, 3)
    store.toggleMaterial('flow-a', 3, 3)
    store.toggleMaterial('flow-a', 1.5, 3)
    expect(store.checkedIndexes('flow-a', 3)).toEqual([0, 2])

    store.toggleMaterial('flow-a', 1, 3)
    expect(store.checkedIndexes('flow-a', 3)).toEqual([0, 1, 2])
    expect(readPersisted()['flow-a'].materials).toEqual([0, 1, 2])
  })

  it('坏 JSON、坏结构和坏字段都不抛错', () => {
    localStorage.setItem(GUIDE_PROGRESS_STORAGE_KEY, '{bad json')
    expect(useGuideProgressStore().favoriteCount).toBe(0)

    setActivePinia(createPinia())
    localStorage.setItem(GUIDE_PROGRESS_STORAGE_KEY, '[]')
    expect(useGuideProgressStore().flows).toEqual({})

    setActivePinia(createPinia())
    localStorage.setItem(
      GUIDE_PROGRESS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        flows: {
          'flow-a': {
            favorite: 'yes',
            materials: ['1', 0, 0, -2, 1.5, null, 2],
          },
          broken: 'oops',
          '   ': { favorite: true, materials: [0] },
        },
      }),
    )
    const store = useGuideProgressStore()
    expect(store.favoriteCount).toBe(0)
    expect(store.checkedIndexes('flow-a', 3)).toEqual([0, 2])
    expect(store.flows.broken).toBeUndefined()

    setActivePinia(createPinia())
    localStorage.setItem(
      GUIDE_PROGRESS_STORAGE_KEY,
      '{"version":1,"flows":{"__proto__":{"favorite":true,"materials":[0]}}}',
    )
    expect(useGuideProgressStore().favoriteCount).toBe(0)
  })

  it('存储写入失败时页内状态仍生效', () => {
    vi.stubGlobal('localStorage', localStorageMock({ failWrites: true }))
    const store = useGuideProgressStore()
    store.toggleFavorite('flow-a')
    store.toggleMaterial('flow-a', 1, 2)

    expect(store.isFavorite('flow-a')).toBe(true)
    expect(store.checkedIndexes('flow-a', 2)).toEqual([1])
  })

  it('clearAll 清空内存并删除本地存储', () => {
    const store = useGuideProgressStore()
    store.toggleFavorite('flow-a')
    store.toggleMaterial('flow-a', 0, 2)
    store.clearAll()

    expect(store.favoriteCount).toBe(0)
    expect(store.flows).toEqual({})
    expect(localStorage.getItem(GUIDE_PROGRESS_STORAGE_KEY)).toBeNull()
  })
})
