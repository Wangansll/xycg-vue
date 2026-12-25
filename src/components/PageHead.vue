<script setup lang="ts">
withDefaults(
  defineProps<{
    crumb: string
    title: string
    sub?: string
    variant?: 'plain' | 'grid'
  }>(),
  { sub: '', variant: 'plain' },
)
</script>

<template>
  <section class="phead" :class="{ 'phead--grid': variant === 'grid' }">
    <div class="container">
      <div class="row">
        <div>
          <div class="crumb"><RouterLink to="/home">首页</RouterLink> / {{ crumb }}</div>
          <h1>{{ title }}</h1>
          <div v-if="sub" class="sub">{{ sub }}</div>
        </div>
        <div v-if="$slots.meta" class="meta">
          <slot name="meta" />
        </div>
      </div>
    </div>
  </section>
</template>
