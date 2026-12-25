<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import XiaoQiPet from '../components/XiaoQiPet.vue'
import { normalizeExternalUrl } from '../lib/webEmbed'

const route = useRoute()
const router = useRouter()
const showPet = computed(() => route.path !== '/asean' && route.path !== '/geely' && route.path !== '/campus')

function onDocumentClick(event: MouseEvent): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return
  }
  const target = event.target as Element | null
  const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null
  if (!anchor || anchor.hasAttribute('download') || anchor.dataset.embed === 'off') return
  const href = anchor.getAttribute('href')
  if (!href) return
  const url = normalizeExternalUrl(href, window.location.href)
  if (!url) return
  if (new URL(url).origin === window.location.origin) return
  // 文档、压缩包和图片交给浏览器直接打开/下载，不塞进 iframe。
  if (/\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|png|jpe?g|gif|webp|svg|csv|ics)$/i.test(new URL(url).pathname)) {
    return
  }
  event.preventDefault()
  const title = (anchor.textContent || '').trim().slice(0, 80)
  router.push({ path: '/web', query: { url, ...(title ? { title } : {}) } })
}

onMounted(() => document.addEventListener('click', onDocumentClick, true))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick, true))
</script>

<template>
  <a class="skip-link" href="#main-content">跳到主要内容</a>
  <SiteHeader />
  <main id="main-content" tabindex="-1">
    <RouterView />
  </main>
  <XiaoQiPet v-if="showPet" />
  <SiteFooter />
</template>
