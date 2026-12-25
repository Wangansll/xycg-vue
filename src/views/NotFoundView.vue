<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const query = ref('')

const shortcuts = [
  { title: '回到首页', desc: '工具、通知与最新内容', to: '/home' },
  { title: '校园百科', desc: '校园导览、校内资料与办事流程', to: '/campus?tab=wiki' },
  { title: '东盟专区', desc: '汇率、时差、十国速查', to: '/asean' },
  { title: '吉利专区', desc: '集团概况、校招与动态', to: '/geely' },
]

function goSearch(): void {
  const value = query.value.trim()
  if (!value) return
  router.push({ path: '/search', query: { q: value } })
}
</script>

<template>
  <div class="container">
    <div class="nf">
      <span class="nf-code">404</span>
      <h1>页面走丢了</h1>
      <p class="nf-lead">地址可能输错或页面已下线，从下面任意入口继续逛吧。</p>

      <div class="hsearch big nf-search">
        <input v-model="query" placeholder="全站搜索：办事流程、百科条目、菜名…" @keydown.enter="goSearch" />
        <button class="go" @click="goSearch">搜索</button>
      </div>

      <div class="nf-grid">
        <RouterLink v-for="item in shortcuts" :key="item.to" class="nf-card" :to="item.to">
          <h3>{{ item.title }}</h3>
          <p>{{ item.desc }}</p>
          <div class="arrow">打开 →</div>
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<style scoped>
.nf {
  max-width: 720px;
  margin: 0 auto;
  padding: 88px 24px 96px;
  text-align: center;
}
.nf-code {
  display: inline-block;
  font-size: 13px;
  letter-spacing: 2px;
  font-weight: 700;
  color: var(--blue);
  background: var(--blue-soft);
  border-radius: 999px;
  padding: 5px 14px;
}
.nf h1 {
  margin: 16px 0 8px;
  font-size: 34px;
  line-height: 1.2;
}
.nf-lead {
  margin: 0 auto 26px;
  max-width: 460px;
  color: var(--mute);
  font-size: 15px;
  line-height: 1.7;
}
.nf-search {
  max-width: 520px;
  margin: 0 auto 30px;
  text-align: left;
}
.nf-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  text-align: left;
}
.nf-card {
  display: block;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 16px;
  text-decoration: none;
  color: inherit;
  transition:
    transform 0.15s,
    box-shadow 0.15s,
    border-color 0.15s;
}
.nf-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--sh-lift);
  border-color: var(--blue);
}
.nf-card h3 {
  margin: 0 0 6px;
  font-size: 15.5px;
  color: var(--ink);
}
.nf-card p {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--mute);
  line-height: 1.6;
}
.nf-card .arrow {
  font-size: 13px;
  color: var(--blue);
  font-weight: 600;
}
@media (max-width: 760px) {
  .nf-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
