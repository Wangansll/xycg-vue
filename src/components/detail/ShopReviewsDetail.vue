<script setup lang="ts">
import { reviewTagClass } from '../../lib/presentation'
import type { Shop } from '../../types/site'

defineProps<{ shop: Shop }>()
</script>

<template>
  <div>
    <div class="muted">
      {{ shop.zone }} · {{ shop.kind }} · 评分 {{ shop.score || '—' }} · {{ shop.revN || 0 }} 条评价
    </div>
    <div v-for="(review, index) in shop.reviews" :key="index" class="rev-c" style="margin-top: 12px">
      <div class="r" style="border-top: 0; margin-top: 0; padding-top: 0">
        <span class="u">{{ review.u || '匿名' }} · {{ review.d || '' }}</span>
        <span v-if="review.t" class="tg" :class="reviewTagClass(review.t)">{{ review.t }}</span>
        <br />
        {{ review.x || '' }}
        <span v-if="review.rec" class="tiny"> · 推荐：{{ review.rec }}</span>
      </div>
    </div>
  </div>
</template>
