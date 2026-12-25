<script setup lang="ts">
import { computed } from 'vue'
import { useUserStore } from '../../stores/user'
import { useUiStore } from '../../stores/ui'
import type { SavedType } from '../../types/site'

const props = defineProps<{
  type: SavedType
  id: string | number
  name: string
}>()

const user = useUserStore()
const ui = useUiStore()
const active = computed(() => user.isFavorite(props.type, props.id))

function toggle(): void {
  const on = user.toggleFavorite(props.type, props.id, props.name)
  ui.showToast(on ? '已收藏，可在「我的」查看' : '已取消收藏')
}
</script>

<template>
  <button type="button" class="btn ghost sm" :class="{ on: active }" @click="toggle">
    {{ active ? '已收藏' : '收藏' }}
  </button>
</template>
