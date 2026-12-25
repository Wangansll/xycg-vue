<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { useRoute } from 'vue-router'
import DetailLayer from './components/detail/DetailLayer.vue'
import ToastHost from './components/ToastHost.vue'

const route = useRoute()

const bodyClass = computed(() => {
  if (route.matched.some((record) => record.meta.layout === 'admin')) return 'admin-page'
  return String(route.meta.bodyClass || '')
})

watch(
  [() => route.fullPath, bodyClass],
  () => {
    document.title = String(route.meta.title || '数科云栖校园')
    document.body.classList.toggle('xq-page', bodyClass.value === 'xq-page')
    document.body.classList.toggle('home-page', bodyClass.value === 'home-page')
    document.body.classList.toggle('admin-page', bodyClass.value === 'admin-page')
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  document.body.classList.remove('xq-page', 'home-page', 'admin-page')
})
</script>

<template>
  <RouterView />
  <DetailLayer />
  <ToastHost />
</template>
