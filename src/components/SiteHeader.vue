<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { primaryNav } from '../config/navigation'
import { useAuthStore } from '../stores/auth'
import NotificationBell from './NotificationBell.vue'
import SearchIcon from './SearchIcon.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const query = ref('')

const activeNav = computed(() => String(route.meta.nav || ''))

onMounted(() => {
  void auth.restore()
})

function goSearch(): void {
  const value = query.value.trim()
  if (!value) return
  void router.push({ path: '/search', query: { q: value } })
}
</script>

<template>
  <header class="hdr">
    <div class="container hdr-in">
      <RouterLink class="brand" to="/home">
        <span class="mark"><img src="/img/brand-mark.png" alt="" /></span>
        <span><b>数科云栖</b><em>校园信息站 · 非官方</em></span>
      </RouterLink>

      <nav id="nav" class="nav" aria-label="主导航">
        <RouterLink
          v-for="item in primaryNav"
          :key="item.key"
          :to="item.to"
          :data-nav="item.key"
          :class="{ on: activeNav === item.key }"
        >
          {{ item.label }}
        </RouterLink>
      </nav>

      <div class="hdr-r">
        <label class="hsearch">
          <SearchIcon />
          <input
            id="hq"
            v-model="query"
            type="search"
            aria-label="搜索办事、资料或菜名"
            autocomplete="off"
            placeholder="搜办事 / 资料 / 菜名"
            @keydown.enter="goSearch"
          />
        </label>
        <RouterLink class="btn sm" to="/campus?tab=guide">查办事</RouterLink>
        <NotificationBell v-if="auth.isAuthenticated" />
        <RouterLink
          v-if="auth.user"
          class="hdr-account"
          :to="auth.user.role === 'user' ? '/me' : '/admin/dashboard'"
          :title="`已登录：${auth.user.name || auth.user.username}`"
        >
          <span class="hdr-avatar">{{ (auth.user.name || auth.user.username || '我').slice(0, 1) }}</span>
          <span class="hdr-account-name">{{ auth.user.name || auth.user.username }}</span>
        </RouterLink>
        <RouterLink
          v-else
          class="hdr-account"
          :to="{
            path: '/login',
            query: route.path === '/login' || route.path === '/register' ? {} : { redirect: route.fullPath },
          }"
        >
          登录 / 注册
        </RouterLink>
      </div>
    </div>
  </header>
</template>

<style scoped>
.hdr-account {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 11px;
  border: 1px solid rgba(23, 63, 122, 0.16);
  border-radius: 999px;
  background: #fffdf8;
  color: var(--blue);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.hdr-account:hover {
  border-color: rgba(23, 63, 122, 0.38);
  background: #fff;
}

.hdr-avatar {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--blue);
  color: #fff;
  font-size: 11px;
  line-height: 1;
}

.hdr-account-name {
  max-width: 78px;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (max-width: 1220px) {
  .hdr-account {
    padding: 0 8px;
    font-size: 11px;
  }

  .hdr-account-name {
    max-width: 48px;
  }
}

@media (max-width: 980px) {
  .hdr-account {
    display: none;
  }
}

/* 小屏（≤380px）给已登录铃铛留出位置，避免头部操作区横向溢出。 */
@media (max-width: 380px) {
  .hdr-r {
    gap: 6px;
  }

  .hdr-r .hsearch {
    width: 140px;
    padding: 0 9px;
  }
}
</style>
