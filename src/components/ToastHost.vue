<script setup lang="ts">
import { useUiStore } from '../stores/ui'

const ui = useUiStore()
</script>

<template>
  <div class="toast" :class="{ on: ui.visible }" aria-live="polite">{{ ui.message }}</div>
</template>
