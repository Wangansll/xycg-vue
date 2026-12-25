<script setup lang="ts">
import { computed, ref } from 'vue'
import { placeholder } from '../lib/presentation'
import type { Dish } from '../types/site'

const props = defineProps<{ dish: Dish; wished?: boolean }>()
const emit = defineEmits<{ open: [index: number]; toggle: [index: number] }>()

const art = computed(() => placeholder(props.dish.n))
const broken = ref(false)
const showImage = computed(() => Boolean(props.dish.img) && !broken.value)

function onWish(): void {
  emit('toggle', Number(props.dish.i))
}
</script>

<template>
  <div class="dish-c" @click="$emit('open', Number(dish.i))">
    <button
      type="button"
      class="wish-btn"
      :class="{ on: wished }"
      :title="wished ? '移出想吃清单' : '加进想吃清单'"
      @click.stop="onWish"
    >
      {{ wished ? '✓' : '+' }}
    </button>
    <div class="ph" :style="{ background: `linear-gradient(150deg,${art.c1},${art.c2})` }">
      <img v-if="showImage" :src="dish.img" :alt="dish.n" loading="lazy" @error="broken = true" />
      <span v-else class="ch">{{ art.ch }}</span>
      <span v-if="dish.ai" class="ai">AI 图</span>
      <span v-if="dish.sig" class="sig">招牌</span>
    </div>
    <div class="bd">
      <div class="n">{{ dish.n }}</div>
      <div class="s">{{ dish.shopName }} · {{ dish.cat }}</div>
    </div>
  </div>
</template>

<style scoped>
.dish-c {
  position: relative;
}

.wish-btn {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--blue);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  transition:
    transform 0.2s ease,
    background 0.2s ease,
    border-color 0.2s ease;
}

.wish-btn:hover {
  transform: scale(1.12);
  background: var(--orange);
  border-color: var(--orange);
  color: #fff;
}

.wish-btn.on {
  background: var(--orange);
  border-color: var(--orange);
  color: #fff;
}

.dish-c .ph {
  overflow: hidden;
}

.dish-c .ph img,
.dish-c .ph .ch {
  transition: transform 0.35s ease;
}

.dish-c:hover .ph img,
.dish-c:hover .ph .ch {
  transform: scale(1.04);
}
</style>
