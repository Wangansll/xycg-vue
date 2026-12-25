import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Ref, WatchSource } from 'vue'

export interface PagedListOptions {
  /** 执行一次查询并返回结果总条数；页码越界时内部自动回退重查。 */
  load: () => Promise<number>
  pageSize: number
  /** 筛选条件（ref 或 getter）：变化后回到第 1 页并防抖重查。 */
  filters: WatchSource[]
  /** 首轮查询前的前置加载（如分类列表），完成后再开放筛选与首轮查询。 */
  beforeReady?: () => Promise<unknown>
}

/**
 * 列表页共用的「筛选防抖 + 翻页重查 + 越界页码回退」状态机：
 * - 筛选变化：先回到第 1 页；原本就在第 1 页时按 250ms 防抖重查，否则交给 page watcher。
 * - 页码越界：只改页码，让 page watcher 发起一次新请求，避免递归多打一次。
 */
export function usePagedList({ load, pageSize, filters, beforeReady }: PagedListOptions) {
  const page: Ref<number> = ref(1)
  const ready = ref(false)
  let timer: number | undefined

  async function loadNews(): Promise<void> {
    const total = await load()
    const lastPage = Math.max(1, Math.ceil(total / pageSize))
    if (page.value > lastPage) {
      page.value = lastPage
    }
  }

  function scheduleLoad(): void {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void loadNews(), 250)
  }

  onMounted(async () => {
    if (beforeReady) await beforeReady()
    ready.value = true
    await loadNews()
  })

  watch(filters, () => {
    if (!ready.value) return
    const wasFirstPage = page.value === 1
    page.value = 1
    if (wasFirstPage) scheduleLoad()
  })

  watch(page, () => {
    if (ready.value) void loadNews()
  })

  onBeforeUnmount(() => {
    window.clearTimeout(timer)
  })

  return { page, ready, loadNews }
}
