<script setup lang="ts">
import { computed } from 'vue'
import { TOOL_ICON_SRC } from '../lib/presentation'

const props = defineProps<{ name: string }>()
const src = computed(() => TOOL_ICON_SRC[props.name] || '')
</script>

<template>
  <img v-if="src" class="tool-img" :src="src" alt="" loading="lazy" />
  <svg
    v-else
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'calendar'">
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </template>
    <template v-else-if="name === 'file'">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </template>
    <template v-else-if="name === 'book'">
      <path d="M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2z" />
      <path d="M8 7h8M8 11h6" />
    </template>
    <template v-else-if="name === 'food'">
      <path d="M6 3v8a3 3 0 0 0 6 0V3M9 11v10" />
      <path d="M17 3c2 2 2 5 0 7v11" />
    </template>
    <template v-else-if="name === 'map'">
      <path d="M9 3 3 5v16l6-2 6 2 6-2V3l-6 2z" />
      <path d="M9 3v16M15 5v16" />
    </template>
    <template v-else-if="name === 'case'">
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18" />
    </template>
    <template v-else-if="name === 'search'">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </template>
    <template v-else-if="name === 'info'">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 8h.01" />
    </template>
    <template v-else-if="name === 'globe'">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </template>
    <template v-else-if="name === 'phone'">
      <path d="M5 3h3l2 5-2 1a12 12 0 0 0 6 6l1-2 5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z" />
    </template>
    <template v-else-if="name === 'xiaoqi'">
      <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H7l-4 3v-6.5A8.5 8.5 0 1 1 21 11.5z" />
      <path d="M8 11h.01M12 11h.01M16 11h.01" />
    </template>
    <template v-else-if="name === 'gpa'">
      <rect x="4" y="2" width="16" height="20" rx="3" />
      <path d="M8 6h8M8 11h2M12 11h2M16 11h.01M8 15h2M12 15h2M16 15h.01M8 19h6" />
    </template>
    <template v-else-if="name === 'web'">
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M3 9h18M6.5 6.6h.01M9 6.6h.01M11.5 6.6h.01" />
    </template>
  </svg>
</template>
