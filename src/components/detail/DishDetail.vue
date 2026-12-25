<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { placeholder } from '../../lib/presentation'
import type { Dish, Shop } from '../../types/site'
import FavButton from './FavButton.vue'

const props = defineProps<{
  item: Dish
  shop?: Shop
}>()

const art = computed(() => placeholder(props.item.n))
const broken = ref(false)
const showImage = computed(() => Boolean(props.item.img) && !broken.value)

watch(
  () => props.item.img,
  () => {
    broken.value = false
  },
)
</script>

<template>
  <div class="detail">
    <div class="dish-detail-cover" :style="{ background: `linear-gradient(150deg,${art.c1},${art.c2})` }">
      <img v-if="showImage" :src="item.img" :alt="item.n" @error="broken = true" />
      <span v-else class="dish-detail-char">{{ art.ch }}</span>
    </div>
    <h2 class="dish-detail-name">{{ item.n }}</h2>
    <div class="muted">
      {{ item.shopName }} · {{ item.zone }} · {{ item.cat }}
      <span v-if="item.sold" class="dish-detail-sold">· {{ item.sold }}</span>
      <span v-else-if="item.sv" class="dish-detail-sold">· 平台热度 {{ item.sv }}</span>
      <b v-if="item.sig" class="dish-detail-sig">招牌</b>
      <b v-if="item.ai" class="dish-detail-ai">AI 生成示意图</b>
    </div>
    <div v-if="item.desc" class="body" style="margin-top: 12px">{{ item.desc }}</div>
    <div v-if="shop?.name" class="dish-shop">
      <div class="dish-shop-name">{{ shop.name }}</div>
      <div class="muted" style="margin-top: 4px">
        评分 {{ shop.score || '—' }} · {{ shop.dist || '—' }} · {{ shop.kind || '' }}
      </div>
    </div>
    <div class="actions">
      <FavButton type="dish" :id="item.i" :name="item.n" />
    </div>
    <div class="src">菜品信息与图片来自平台快照，AI 图仅作示意。</div>
  </div>
</template>

<style scoped>
.dish-detail-cover {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 14px;
}
.dish-detail-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.dish-detail-char {
  color: rgba(18, 60, 134, 0.28);
  font-size: 48px;
  font-weight: 800;
}
.dish-detail-name {
  margin-top: 16px;
}
.dish-detail-sold {
  margin-left: 8px;
  font-size: 12px;
  font-weight: 400;
  color: var(--mute);
}
.dish-detail-sig,
.dish-detail-ai {
  margin-left: 8px;
  font-size: 12px;
}
.dish-detail-sig {
  color: #e8760c;
}
.dish-detail-ai {
  color: #69748a;
}
.dish-shop {
  margin-top: 16px;
  padding: 14px;
  border: 1px solid #e8effa;
  border-radius: 12px;
  background: #f7faff;
}
.dish-shop-name {
  font-size: 13.5px;
  font-weight: 700;
}
</style>
