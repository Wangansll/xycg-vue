<script setup lang="ts">
import type { Opportunity } from '../../types/site'
import FavButton from './FavButton.vue'

defineProps<{ item: Opportunity }>()
</script>

<template>
  <div class="detail">
    <h2>{{ item.title }}</h2>
    <div class="muted">{{ [item.org, item.d, item.kindName].filter(Boolean).join(' · ') }}</div>
    <div v-if="item.sum" class="body" style="margin-top: 12px">{{ item.sum }}</div>
    <div v-if="item.dirs?.length" class="tags">
      <span v-for="dir in item.dirs" :key="dir" class="tgx">{{ dir }}</span>
    </div>
    <template v-if="item.flow?.length">
      <div class="detail-subtitle">流程</div>
      <ol class="detail-flow">
        <li v-for="(step, index) in item.flow" :key="index">{{ step }}</li>
      </ol>
    </template>
    <div class="actions">
      <FavButton type="opp" :id="item.id" :name="item.title" />
    </div>
    <div v-if="item.url" class="src">
      原文：<a :href="item.url" target="_blank" rel="noopener">学校就业页面</a>
    </div>
  </div>
</template>

<style scoped>
.detail-subtitle {
  margin-top: 18px;
  font-size: 13px;
  font-weight: 700;
}
.detail-flow {
  margin: 6px 0 0;
  padding-left: 20px;
  color: #2d3a52;
  font-size: 14px;
  line-height: 1.9;
}
</style>
