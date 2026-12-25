import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useSiteStore } from './site'
import { useUserStore } from './user'
import type { Dish, KbItem, Opportunity, SavedType, Shop } from '../types/site'

export type DetailState =
  | { kind: 'kb'; item: KbItem }
  | { kind: 'opportunity'; item: Opportunity }
  | { kind: 'dish'; item: Dish }
  | { kind: 'shopReviews'; shop: Shop }
  | { kind: 'about' }

export const useDetailStore = defineStore('detail', () => {
  const state = ref<DetailState | null>(null)
  const isOpen = computed(() => state.value !== null)

  function openKb(id: string | number): void {
    const site = useSiteStore()
    const user = useUserStore()
    const item = site.findKb(id)
    if (!item) return
    user.pushHistory({ type: 'kb', id: item.id, name: item.t })
    state.value = { kind: 'kb', item }
  }

  function openOpportunity(item: Opportunity | string | number): void {
    const site = useSiteStore()
    const user = useUserStore()
    const target = typeof item === 'object' ? item : site.findOpportunity(item)
    if (!target) return
    user.pushHistory({ type: 'opp', id: target.id, name: target.title })
    state.value = { kind: 'opportunity', item: target }
  }

  function openDish(dishId: number): void {
    const site = useSiteStore()
    const user = useUserStore()
    const item = site.dishes.find((dish) => dish.i === dishId)
    if (!item) return
    user.pushHistory({ type: 'dish', id: item.i, name: item.n })
    state.value = { kind: 'dish', item }
  }

  function openShopReviews(shop: Shop): void {
    if (!shop) return
    state.value = { kind: 'shopReviews', shop }
  }

  function openAbout(): void {
    state.value = { kind: 'about' }
  }

  function openSaved(type: SavedType, id: string | number): void {
    if (type === 'kb') {
      openKb(id)
      return
    }
    if (type === 'dish') {
      openDish(Number(id))
      return
    }
    openOpportunity(id)
  }

  function close(): void {
    state.value = null
  }

  return { state, isOpen, openKb, openOpportunity, openDish, openShopReviews, openAbout, openSaved, close }
})
