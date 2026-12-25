<script setup lang="ts">
import { footerColumns } from '../config/navigation'
import { useSiteStore } from '../stores/site'

const site = useSiteStore()
const year = new Date().getFullYear()
</script>

<template>
  <footer class="ftr">
    <div class="container">
      <div class="ftr-in">
        <div>
          <RouterLink class="brand" to="/home">
            <span class="mark"><img src="/img/brand-mark.png" alt="" /></span>
            <span><b>数科云栖</b><em>校园信息站</em></span>
          </RouterLink>
          <p class="about">
            校园信息与工具站。菜单与口碑来自外卖平台公开快照，校园资料来自公开文件与校内通知，每条都标出处。
          </p>
        </div>
        <div v-for="column in footerColumns" :key="column.title">
          <h4>{{ column.title }}</h4>
          <ul>
            <li v-for="link in column.links" :key="link.label">
              <RouterLink :to="link.to">{{ link.label }}</RouterLink>
            </li>
          </ul>
        </div>
      </div>
      <div class="ftr-btm">
        <span>© {{ year }} 数科云栖校园 · 个人整理，非官方站点</span>
        <span class="ftr-legal">
          <RouterLink to="/privacy">隐私政策</RouterLink>
          <span class="ftr-sep" aria-hidden="true">·</span>
          <RouterLink to="/terms">用户协议</RouterLink>
          <span class="ftr-sep" aria-hidden="true">·</span>
          <RouterLink to="/newsletter">邮件订阅</RouterLink>
          <span class="ftr-sep" aria-hidden="true">·</span>
          <RouterLink to="/feedback">意见反馈</RouterLink>
        </span>
        <span>校园信息与工具 · 桌面端</span>
        <span class="snapshot" :title="site.errors.length ? site.errors.join('\n') : undefined">
          {{ site.snapshotDate ? `数据快照 ${site.snapshotDate}` : '数据快照暂不可用' }}
          <template v-if="site.errors.length"> · 部分数据异常（{{ site.errors.length }}）</template>
        </span>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.ftr-btm {
  flex-wrap: wrap;
  row-gap: 6px;
}

.ftr-legal {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  row-gap: 2px;
}

.ftr-legal a {
  color: var(--sub);
  font-weight: 600;
  transition: color 0.15s ease;
}

.ftr-legal a:hover {
  color: var(--blue);
  text-decoration: underline;
}

.ftr-legal a:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
  border-radius: 4px;
}

.ftr-sep {
  color: var(--line);
}
</style>
