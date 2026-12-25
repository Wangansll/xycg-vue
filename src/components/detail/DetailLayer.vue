<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useDetailStore } from '../../stores/detail'
import { useSiteStore } from '../../stores/site'
import { docForKb } from '../../lib/kbDocs'
import KbDetail from './KbDetail.vue'
import OpportunityDetail from './OpportunityDetail.vue'
import DishDetail from './DishDetail.vue'
import ShopReviewsDetail from './ShopReviewsDetail.vue'
import AboutDetail from './AboutDetail.vue'

const detail = useDetailStore()
const site = useSiteStore()
const route = useRoute()
const closeButton = ref<HTMLButtonElement | null>(null)
const modal = ref<HTMLElement | null>(null)
let previousFocus: HTMLElement | null = null

const kbState = computed(() => (detail.state?.kind === 'kb' ? detail.state : null))
const opportunityState = computed(() => (detail.state?.kind === 'opportunity' ? detail.state : null))
const dishState = computed(() => (detail.state?.kind === 'dish' ? detail.state : null))
const shopState = computed(() => (detail.state?.kind === 'shopReviews' ? detail.state : null))
const aboutOpen = computed(() => detail.state?.kind === 'about')
const dishShop = computed(() => {
  if (!dishState.value) return undefined
  return site.shops[dishState.value.item.shop]
})

const title = computed(() => {
  const state = detail.state
  if (!state) return ''
  if (state.kind === 'kb') {
    const doc = docForKb(state.item.id)?.doc
    const source = doc?.kind === 'digest' ? '站内整理' : doc?.kind === 'file' ? '校内文件' : '官网原文'
    return doc ? `校园百科 · ${source}` : '校园百科'
  }
  if (state.kind === 'opportunity') return '岗位详情'
  if (state.kind === 'dish') return '菜品详情'
  if (state.kind === 'shopReviews') return `${state.shop.name} · 全部评价`
  return '关于本站'
})

function onKeydown(event: KeyboardEvent): void {
  if (!detail.isOpen) return
  if (event.key === 'Escape') {
    event.preventDefault()
    detail.close()
    return
  }
  if (event.key !== 'Tab' || !modal.value) return
  const focusable = Array.from(
    modal.value.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  )
  if (!focusable.length) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

watch(
  () => route.fullPath,
  () => {
    if (detail.isOpen) detail.close()
  },
)

watch(
  () => detail.state,
  async (state) => {
    if (state) {
      if (!previousFocus) previousFocus = document.activeElement as HTMLElement | null
      document.body.style.overflow = 'hidden'
      await nextTick()
      modal.value?.scrollTo({ top: 0 })
      closeButton.value?.focus()
      if (state.kind === 'kb' && modal.value) {
        const headings = modal.value.querySelectorAll<HTMLElement>('.kb-doc h2')
        const focusHeading = modal.value.querySelector<HTMLElement>('.kb-doc h2.is-focus')
        if (focusHeading && headings[0] !== focusHeading) {
          requestAnimationFrame(() => focusHeading.scrollIntoView({ block: 'start' }))
        }
      }
    } else {
      document.body.style.overflow = ''
      previousFocus?.focus()
      previousFocus = null
    }
  },
)

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = ''
})
</script>

<template>
  <Teleport to="body">
    <div v-if="detail.state" class="detail-layer">
      <div class="mask on" @click="detail.close()"></div>
      <section
        ref="modal"
        class="modal on"
        :class="{ reader: kbState }"
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-title"
        tabindex="-1"
      >
        <div class="mh">
          <h3 id="detail-title">{{ title }}</h3>
          <button ref="closeButton" class="x" type="button" aria-label="关闭" @click="detail.close()">
            ×
          </button>
        </div>
        <div class="mb">
          <KbDetail v-if="kbState" :key="kbState.item.id" :item="kbState.item" />
          <OpportunityDetail v-else-if="opportunityState" :item="opportunityState.item" />
          <DishDetail v-else-if="dishState" :item="dishState.item" :shop="dishShop" />
          <ShopReviewsDetail v-else-if="shopState" :shop="shopState.shop" />
          <AboutDetail v-else-if="aboutOpen" />
        </div>
      </section>
    </div>
  </Teleport>
</template>
