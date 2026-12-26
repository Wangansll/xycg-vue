import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { scopedStorageKey } from '../lib/personalScope'

/** 办事指南进度：收藏、材料勾选。未登录时只存浏览器；登录后随账号云同步（见 src/lib/cloudSync.ts）。 */
export const GUIDE_PROGRESS_STORAGE_KEY = 'xycg_guide_progress_v1'

const STORAGE_VERSION = 1
const MAX_MATERIALS = 200
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])

export interface GuideFlowProgress {
  favorite: boolean
  /** 已勾选材料的索引，按 flow.id 分份保存，避免原文改动后文字匹配失效。 */
  materials: number[]
}

export type GuideProgressMap = Record<string, GuideFlowProgress>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanMaterials(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const unique = new Set<number>()
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 0) continue
    unique.add(item)
    if (unique.size >= MAX_MATERIALS) break
  }
  return [...unique].sort((a, b) => a - b)
}

function cleanEntry(value: unknown): GuideFlowProgress | null {
  if (!isRecord(value)) return null
  const favorite = value.favorite === true
  const materials = cleanMaterials(value.materials)
  if (!favorite && !materials.length) return null
  return { favorite, materials }
}

function normalizeProgress(raw: unknown): GuideProgressMap {
  const output: GuideProgressMap = {}
  if (!isRecord(raw)) return output
  const source = isRecord(raw.flows) ? raw.flows : raw
  for (const [rawId, value] of Object.entries(source)) {
    const id = rawId.trim()
    if (!id || id === 'version' || id === 'flows' || RESERVED_IDS.has(id)) continue
    const entry = cleanEntry(value)
    if (entry) output[id] = entry
  }
  return output
}

function safeTotal(total: number): number {
  return Number.isInteger(total) && total > 0 ? Math.min(total, MAX_MATERIALS) : 0
}

function normalizeId(flowId: string): string {
  const id = typeof flowId === 'string' ? flowId.trim() : ''
  return RESERVED_IDS.has(id) ? '' : id
}

function readProgress(): GuideProgressMap {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(scopedStorageKey(GUIDE_PROGRESS_STORAGE_KEY))
    return raw ? normalizeProgress(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

function persistProgress(flows: GuideProgressMap): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(
      scopedStorageKey(GUIDE_PROGRESS_STORAGE_KEY),
      JSON.stringify({ version: STORAGE_VERSION, flows }),
    )
  } catch {
    // 存储被禁用或已满时，本次页内状态仍可继续使用。
  }
}

export const useGuideProgressStore = defineStore('guideProgress', () => {
  const flows = ref<GuideProgressMap>(readProgress())

  const favoriteCount = computed(() => Object.values(flows.value).filter((entry) => entry.favorite).length)

  function setEntry(id: string, entry: GuideFlowProgress): void {
    if (!entry.favorite && !entry.materials.length) delete flows.value[id]
    else flows.value[id] = entry
    persistProgress(flows.value)
  }

  /** 账号切换时从当前作用域重载；调用方负责在作用域变化后触发。 */
  function loadFromScope(): void {
    flows.value = readProgress()
  }

  function toggleFavorite(flowId: string): boolean {
    const id = normalizeId(flowId)
    if (!id) return false
    const current = flows.value[id] || { favorite: false, materials: [] }
    const favorite = !current.favorite
    setEntry(id, { favorite, materials: current.materials })
    return favorite
  }

  function isFavorite(flowId: string): boolean {
    const id = normalizeId(flowId)
    return Boolean(id && flows.value[id]?.favorite)
  }

  function toggleMaterial(flowId: string, index: number, total: number): void {
    const id = normalizeId(flowId)
    const materialTotal = safeTotal(total)
    if (!id || !Number.isInteger(index) || index < 0 || index >= materialTotal) return
    const current = flows.value[id] || { favorite: false, materials: [] }
    const checked = new Set(current.materials.filter((item) => item < materialTotal))
    if (checked.has(index)) checked.delete(index)
    else checked.add(index)
    const materials = [...checked].sort((a, b) => a - b)
    setEntry(id, { favorite: current.favorite, materials })
  }

  function isMaterialDone(flowId: string, index: number, total: number): boolean {
    const id = normalizeId(flowId)
    const materialTotal = safeTotal(total)
    if (!id || !Number.isInteger(index) || index < 0 || index >= materialTotal) return false
    return Boolean(flows.value[id]?.materials.includes(index))
  }

  function checkedIndexes(flowId: string, total: number): number[] {
    const id = normalizeId(flowId)
    const materialTotal = safeTotal(total)
    if (!id || !materialTotal) return []
    return (flows.value[id]?.materials || []).filter((index) => index < materialTotal)
  }

  function progressFor(flowId: string, total: number): { done: number; total: number; complete: boolean } {
    const materialTotal = safeTotal(total)
    const done = checkedIndexes(flowId, materialTotal).length
    return { done, total: materialTotal, complete: materialTotal > 0 && done === materialTotal }
  }

  function clearAll(): void {
    flows.value = {}
    if (typeof localStorage === 'undefined') return
    try {
      localStorage.removeItem(scopedStorageKey(GUIDE_PROGRESS_STORAGE_KEY))
    } catch {
      // 存储不可用时，内存状态已经清空。
    }
  }

  /** 打包云同步快照中的指南进度（纯 JSON、深拷贝，不改变本机状态）。 */
  function exportForCloud(): GuideProgressMap {
    const output: GuideProgressMap = {}
    for (const [id, entry] of Object.entries(flows.value)) {
      if (RESERVED_IDS.has(id)) continue
      output[id] = { favorite: entry.favorite === true, materials: [...entry.materials] }
    }
    return output
  }

  /**
   * 用云端快照整体覆盖本机进度并写回原 localStorage key。
   * 兼容纯 flows 映射与 { version, flows } 包装；坏字段按 readProgress 的同一套规则清洗。
   */
  function applyCloudData(raw: unknown): void {
    const next = normalizeProgress(raw)
    flows.value = next
    persistProgress(next)
  }

  return {
    flows,
    loadFromScope,
    favoriteCount,
    toggleFavorite,
    isFavorite,
    toggleMaterial,
    isMaterialDone,
    checkedIndexes,
    progressFor,
    clearAll,
    exportForCloud,
    applyCloudData,
  }
})
