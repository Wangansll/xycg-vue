<script setup lang="ts">
import { computed, getCurrentInstance } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ElAside,
  ElBreadcrumb,
  ElBreadcrumbItem,
  ElButton,
  ElConfigProvider,
  ElContainer,
  ElHeader,
  ElIcon,
  ElLoading,
  ElMain,
  ElMenu,
  ElMenuItem,
  ElMessage,
  ElTag,
} from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import {
  ChatDotRound,
  ChatLineSquare,
  DataBoard,
  Document,
  FolderOpened,
  House,
  Lock,
  Message,
  Plus,
  Tickets,
  TrendCharts,
  User,
} from '@element-plus/icons-vue'
import 'element-plus/dist/index.css'
import { DATA_SOURCE_LABEL, USE_MOCK } from '../../api/client'
import { errorMessage } from '../../lib/errors'
import { useAuthStore } from '../../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const app = getCurrentInstance()?.appContext.app
if (app && !app.directive('loading')) app.directive('loading', ElLoading.directive)

const activeMenu = computed(() => {
  if (route.path.startsWith('/admin/stats')) return '/admin/stats'
  if (route.path.startsWith('/admin/emails')) return '/admin/emails'
  if (route.path.startsWith('/admin/news')) return '/admin/news'
  if (route.path.startsWith('/admin/categories')) return '/admin/categories'
  if (route.path.startsWith('/admin/comments')) return '/admin/comments'
  if (route.path.startsWith('/admin/feedback')) return '/admin/feedback'
  if (route.path.startsWith('/admin/audit')) return '/admin/audit'
  if (route.path.startsWith('/admin/security')) return '/admin/security'
  if (route.path.startsWith('/admin/users')) return '/admin/users'
  return '/admin/dashboard'
})
const pageTitle = computed(() => String(route.meta.title || '新闻后台'))

async function logout(): Promise<void> {
  try {
    await auth.logout()
  } catch (err) {
    ElMessage.error(errorMessage(err, '退出请求失败，已清除本地会话'))
  } finally {
    await router.replace('/admin/login')
  }
}
</script>

<template>
  <ElConfigProvider :locale="zhCn">
    <ElContainer class="admin-shell">
      <ElAside width="232px" class="admin-aside">
        <RouterLink class="admin-brand" to="/home">
          <img src="/img/brand-mark.png" alt="" />
          <span><b>数科云栖</b><em>新闻内容后台</em></span>
        </RouterLink>

        <ElMenu :default-active="activeMenu" router class="admin-menu">
          <ElMenuItem index="/admin/dashboard">
            <ElIcon><DataBoard /></ElIcon>
            <span>后台概览</span>
          </ElMenuItem>
          <ElMenuItem v-if="auth.user?.role === 'admin'" index="/admin/stats">
            <ElIcon><TrendCharts /></ElIcon>
            <span>统计看板</span>
          </ElMenuItem>
          <ElMenuItem v-if="auth.user?.role === 'admin'" index="/admin/emails">
            <ElIcon><Message /></ElIcon>
            <span>邮件队列</span>
          </ElMenuItem>
          <ElMenuItem index="/admin/news">
            <ElIcon><Document /></ElIcon>
            <span>新闻管理</span>
          </ElMenuItem>
          <ElMenuItem index="/admin/categories">
            <ElIcon><FolderOpened /></ElIcon>
            <span>分类管理</span>
          </ElMenuItem>
          <ElMenuItem v-if="auth.user?.role === 'admin'" index="/admin/comments">
            <ElIcon><ChatDotRound /></ElIcon>
            <span>评论审核</span>
          </ElMenuItem>
          <ElMenuItem v-if="auth.user?.role === 'admin'" index="/admin/feedback">
            <ElIcon><ChatLineSquare /></ElIcon>
            <span>意见反馈</span>
          </ElMenuItem>
          <ElMenuItem v-if="auth.user?.role === 'admin'" index="/admin/audit">
            <ElIcon><Tickets /></ElIcon>
            <span>操作审计</span>
          </ElMenuItem>
          <ElMenuItem v-if="auth.user?.role === 'admin'" index="/admin/security">
            <ElIcon><Lock /></ElIcon>
            <span>登录安全</span>
          </ElMenuItem>
          <ElMenuItem v-if="auth.user?.role === 'admin'" index="/admin/users">
            <ElIcon><User /></ElIcon>
            <span>用户管理</span>
          </ElMenuItem>
          <ElMenuItem index="/home">
            <ElIcon><House /></ElIcon>
            <span>返回前台</span>
          </ElMenuItem>
        </ElMenu>

        <div class="admin-aside-foot">
          <span>{{ USE_MOCK ? 'LOCAL DEMO' : 'PRODUCTION' }}</span>
          <p>
            {{
              USE_MOCK
                ? '当前为本地 Mock 数据，接 MySQL 后替换 API 实现即可。'
                : '数据来自服务端接口，所有写操作需要后台会话。'
            }}
          </p>
        </div>
      </ElAside>

      <ElContainer>
        <ElHeader class="admin-header">
          <div class="admin-breadcrumb">
            <ElBreadcrumb separator="/">
              <ElBreadcrumbItem>新闻后台</ElBreadcrumbItem>
              <ElBreadcrumbItem>{{ pageTitle }}</ElBreadcrumbItem>
            </ElBreadcrumb>
            <ElTag size="small" :type="USE_MOCK ? 'warning' : 'success'" effect="plain">
              {{ DATA_SOURCE_LABEL }}
            </ElTag>
          </div>
          <div class="admin-header-actions">
            <span class="admin-user">{{ auth.user?.name || '管理员' }}</span>
            <ElButton :icon="Plus" type="primary" @click="router.push('/admin/news/new')">
              新建新闻
            </ElButton>
            <ElButton text @click="router.push('/home')">查看前台</ElButton>
            <ElButton text @click="router.push('/me')">修改密码</ElButton>
            <ElButton text type="danger" @click="logout">退出</ElButton>
          </div>
        </ElHeader>

        <ElMain class="admin-main">
          <RouterView />
        </ElMain>
      </ElContainer>
    </ElContainer>
  </ElConfigProvider>
</template>

<style scoped>
.admin-shell {
  min-height: 100vh;
  background: #f4f7fb;
}

.admin-aside {
  display: flex;
  flex-direction: column;
  background: #12304f;
  color: #d9e6f5;
  overflow: hidden;
}

.admin-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 22px 20px 18px;
  color: #fff;
  text-decoration: none;
}

.admin-brand img {
  width: 36px;
  height: 36px;
  border-radius: 9px;
  background: #fff;
}

.admin-brand b {
  display: block;
  font-size: 15px;
  line-height: 1.2;
}

.admin-brand em {
  display: block;
  margin-top: 3px;
  color: #8fa9c5;
  font-size: 10px;
  font-style: normal;
  letter-spacing: 0.6px;
}

.admin-menu {
  border-right: 0;
  background: transparent;
  padding: 8px 10px;
}

.admin-menu :deep(.el-menu-item) {
  height: 44px;
  margin: 4px 0;
  border-radius: 9px;
  color: #b9cbe0;
  font-size: 13px;
}

.admin-menu :deep(.el-menu-item:hover) {
  background: #1a3e64;
  color: #fff;
}

.admin-menu :deep(.el-menu-item.is-active) {
  background: #245786;
  color: #fff;
  font-weight: 700;
}

.admin-aside-foot {
  margin-top: auto;
  padding: 18px 20px 22px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.admin-aside-foot span {
  color: #e5a66a;
  font-size: 9px;
  letter-spacing: 1.8px;
  font-weight: 700;
}

.admin-aside-foot p {
  margin: 8px 0 0;
  color: #8fa9c5;
  font-size: 11px;
  line-height: 1.7;
}

.admin-header {
  height: 66px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 0 26px;
  background: #fff;
  border-bottom: 1px solid #e7edf5;
}

.admin-breadcrumb {
  display: flex;
  align-items: center;
  gap: 10px;
}

.admin-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.admin-user {
  margin-right: 4px;
  color: #5f728b;
  font-size: 12px;
  font-weight: 600;
}

.admin-main {
  padding: 26px;
}

@media (max-width: 900px) {
  .admin-aside {
    width: 72px !important;
  }

  .admin-brand span,
  .admin-menu :deep(.el-menu-item span),
  .admin-aside-foot {
    display: none;
  }

  .admin-header {
    min-height: 56px;
    height: auto;
    padding: 8px 12px;
    gap: 8px;
    flex-wrap: wrap;
  }

  .admin-breadcrumb {
    display: none;
  }

  .admin-header-actions {
    width: 100%;
    justify-content: flex-end;
    gap: 2px;
  }

  .admin-user {
    display: none;
  }

  .admin-header-actions :deep(.el-button) {
    padding: 8px 8px;
    font-size: 12px;
  }

  .admin-main {
    padding: 16px;
  }

  .admin-brand {
    justify-content: center;
    padding: 18px 0;
  }

  .admin-menu {
    padding: 8px;
  }

  .admin-menu :deep(.el-menu-item) {
    justify-content: center;
    padding: 0 !important;
  }
}
</style>
