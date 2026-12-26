import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import PublicLayout from './layouts/PublicLayout.vue'
import { useAuthStore } from './stores/auth'

const HomeView = () => import('./views/HomeView.vue')
const NewsDetailView = () => import('./views/NewsDetailView.vue')
const XiaoQiView = () => import('./views/XiaoQiView.vue')
const FoodView = () => import('./views/FoodView.vue')
const CampusWikiView = () => import('./views/CampusWikiView.vue')
const AseanView = () => import('./views/AseanView.vue')
const CareerView = () => import('./views/CareerView.vue')
const CareerCoachView = () => import('./views/CareerCoachView.vue')
const TimetableView = () => import('./views/TimetableView.vue')
const GpaView = () => import('./views/GpaView.vue')
const ServiceView = () => import('./views/ServiceView.vue')
const WebEmbedView = () => import('./views/WebEmbedView.vue')
const MeView = () => import('./views/MeView.vue')
const AuthView = () => import('./views/AuthView.vue')
const BindEmailView = () => import('./views/BindEmailView.vue')
const LegalView = () => import('./views/LegalView.vue')
const FeedbackView = () => import('./views/FeedbackView.vue')
const NotificationsView = () => import('./views/NotificationsView.vue')
const UnsubscribeView = () => import('./views/UnsubscribeView.vue')
const NewsletterView = () => import('./views/NewsletterView.vue')
const NewsletterConfirmView = () => import('./views/NewsletterConfirmView.vue')
const NewsletterUnsubscribeView = () => import('./views/NewsletterUnsubscribeView.vue')
const SearchView = () => import('./views/SearchView.vue')
const NotFoundView = () => import('./views/NotFoundView.vue')

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: PublicLayout,
    children: [
      { path: '', redirect: '/home' },
      {
        path: 'home',
        component: HomeView,
        meta: { title: '数科云栖校园 · 校园信息与工具站', nav: 'home', bodyClass: 'home-page' },
      },
      {
        path: 'news',
        redirect: (to) => ({ path: '/campus', query: { ...to.query, tab: 'news' } }),
      },
      {
        path: 'news/:id',
        component: NewsDetailView,
        meta: { title: '新闻详情 · 数科云栖校园', nav: 'campus' },
      },
      {
        path: 'xiaoqi/:param?',
        component: XiaoQiView,
        meta: { title: '小栖 · 校园办事', nav: 'xiaoqi', bodyClass: 'xq-page' },
      },
      { path: 'food', component: FoodView, meta: { title: '美食鉴赏 · 数科云栖校园', nav: 'service' } },
      {
        path: 'campus',
        component: CampusWikiView,
        meta: { title: '校园资讯 · 数科云栖校园', nav: 'campus' },
      },
      {
        path: 'wiki',
        redirect: (to) => ({ path: '/campus', query: to.query }),
      },
      {
        path: 'asean',
        component: AseanView,
        meta: { title: '东盟专区 · 数科云栖校园', nav: 'asean' },
      },
      {
        path: 'geely',
        component: CareerView,
        meta: { title: '吉利专区 · 数科云栖校园', nav: 'geely' },
      },
      {
        path: 'guide',
        redirect: (to) => ({ path: '/campus', query: { ...to.query, tab: 'guide' } }),
      },
      { path: 'career', redirect: '/geely' },
      {
        path: 'career/coach',
        component: CareerCoachView,
        meta: { title: '求职助手 · 数科云栖校园', nav: 'geely' },
      },
      {
        path: 'timetable',
        component: TimetableView,
        meta: { title: '课表 · 数科云栖校园', nav: 'timetable' },
      },
      { path: 'gpa', component: GpaView, meta: { title: 'GPA 计算器 · 数科云栖校园', nav: 'service' } },
      { path: 'eat', redirect: '/food' },
      { path: 'service', component: ServiceView, meta: { title: '校园工具 · 数科云栖校园', nav: 'service' } },
      { path: 'web', component: WebEmbedView, meta: { title: '常用网站 · 数科云栖校园', nav: 'service' } },
      { path: 'me', component: MeView, meta: { title: '我的 · 数科云栖校园', nav: 'me' } },
      {
        path: 'login',
        component: AuthView,
        meta: { title: '登录 · 数科云栖校园', nav: 'me' },
      },
      {
        path: 'register',
        component: AuthView,
        meta: { title: '注册 · 数科云栖校园', nav: 'me' },
      },
      {
        path: 'forgot-password',
        component: AuthView,
        meta: { title: '找回密码 · 数科云栖校园', nav: 'me' },
      },
      {
        path: 'bind-email',
        component: BindEmailView,
        meta: { title: '绑定邮箱 · 数科云栖校园', nav: 'me' },
      },
      {
        path: 'privacy',
        name: 'privacy',
        component: LegalView,
        meta: { title: '隐私政策 · 数科云栖校园' },
      },
      {
        path: 'terms',
        name: 'terms',
        component: LegalView,
        meta: { title: '用户协议 · 数科云栖校园' },
      },
      {
        path: 'feedback',
        component: FeedbackView,
        meta: { title: '意见反馈 · 数科云栖校园', nav: 'me' },
      },
      {
        path: 'notifications',
        component: NotificationsView,
        meta: { title: '通知中心 · 数科云栖校园', nav: 'me' },
      },
      {
        path: 'unsubscribe',
        component: UnsubscribeView,
        meta: { title: '退订邮件通知 · 数科云栖校园' },
      },
      {
        path: 'newsletter',
        component: NewsletterView,
        meta: { title: '邮件订阅 · 数科云栖校园', nav: 'me' },
      },
      {
        path: 'newsletter/confirm',
        component: NewsletterConfirmView,
        meta: { title: '确认邮件订阅 · 数科云栖校园' },
      },
      {
        path: 'newsletter/unsubscribe',
        component: NewsletterUnsubscribeView,
        meta: { title: '退订邮件订阅 · 数科云栖校园' },
      },
      { path: 'search', component: SearchView, meta: { title: '搜索 · 数科云栖校园', nav: 'search' } },
      {
        path: 'notfound',
        component: NotFoundView,
        meta: { title: '页面不存在 · 数科云栖校园' },
      },
      {
        path: ':pathMatch(.*)*',
        component: NotFoundView,
        meta: { title: '页面不存在 · 数科云栖校园' },
      },
    ],
  },
  {
    path: '/admin/login',
    component: () => import('./views/admin/AdminLogin.vue'),
    meta: { title: '登录后台 · 数科云栖校园', layout: 'auth', bodyClass: 'admin-page' },
  },
  {
    path: '/admin',
    component: () => import('./views/admin/AdminLayout.vue'),
    meta: {
      title: '新闻后台 · 数科云栖校园',
      nav: 'admin',
      layout: 'admin',
      requiresAuth: true,
    },
    children: [
      { path: '', redirect: '/admin/dashboard' },
      {
        path: 'dashboard',
        component: () => import('./views/admin/AdminDashboard.vue'),
        meta: { title: '后台概览 · 数科云栖校园', nav: 'admin', layout: 'admin', requiresAuth: true },
      },
      {
        path: 'stats',
        component: () => import('./views/admin/AdminStats.vue'),
        meta: {
          title: '统计看板 · 数科云栖校园',
          nav: 'admin',
          layout: 'admin',
          requiresAuth: true,
          requiresAdmin: true,
        },
      },
      {
        path: 'emails',
        component: () => import('./views/admin/AdminEmails.vue'),
        meta: {
          title: '邮件队列 · 数科云栖校园',
          nav: 'admin',
          layout: 'admin',
          requiresAuth: true,
          requiresAdmin: true,
        },
      },
      {
        path: 'news',
        component: () => import('./views/admin/AdminNewsList.vue'),
        meta: { title: '新闻管理 · 数科云栖校园', nav: 'admin', layout: 'admin', requiresAuth: true },
      },
      {
        path: 'news/new',
        component: () => import('./views/admin/AdminNewsEdit.vue'),
        meta: { title: '新建新闻 · 数科云栖校园', nav: 'admin', layout: 'admin', requiresAuth: true },
      },
      {
        path: 'news/:id/edit',
        component: () => import('./views/admin/AdminNewsEdit.vue'),
        meta: { title: '编辑新闻 · 数科云栖校园', nav: 'admin', layout: 'admin', requiresAuth: true },
      },
      {
        path: 'categories',
        component: () => import('./views/admin/AdminCategories.vue'),
        meta: { title: '分类管理 · 数科云栖校园', nav: 'admin', layout: 'admin', requiresAuth: true },
      },
      {
        path: 'comments',
        component: () => import('./views/admin/AdminComments.vue'),
        meta: {
          title: '评论审核 · 数科云栖校园',
          nav: 'admin',
          layout: 'admin',
          requiresAuth: true,
          requiresAdmin: true,
        },
      },
      {
        path: 'feedback',
        component: () => import('./views/admin/AdminFeedback.vue'),
        meta: {
          title: '意见反馈 · 数科云栖校园',
          nav: 'admin',
          layout: 'admin',
          requiresAuth: true,
          requiresAdmin: true,
        },
      },
      {
        path: 'audit',
        component: () => import('./views/admin/AdminAudit.vue'),
        meta: {
          title: '操作审计 · 数科云栖校园',
          nav: 'admin',
          layout: 'admin',
          requiresAuth: true,
          requiresAdmin: true,
        },
      },
      {
        path: 'security',
        component: () => import('./views/admin/AdminSecurity.vue'),
        meta: {
          title: '登录安全 · 数科云栖校园',
          nav: 'admin',
          layout: 'admin',
          requiresAuth: true,
          requiresAdmin: true,
        },
      },
      {
        path: 'users',
        component: () => import('./views/admin/AdminUsers.vue'),
        meta: {
          title: '用户管理 · 数科云栖校园',
          nav: 'admin',
          layout: 'admin',
          requiresAuth: true,
          requiresAdmin: true,
        },
      },
    ],
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior() {
    return { top: 0 }
  },
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()

  if (to.meta.requiresAuth) {
    const authenticated = await auth.restore()
    if (!authenticated) {
      return { path: '/admin/login', query: { redirect: to.fullPath } }
    }
    if (!auth.user || (auth.user.role !== 'admin' && auth.user.role !== 'editor')) {
      // 普通注册用户不能进入内容后台；让后台独立登录页重新切换账号。
      return { path: '/admin/login', query: { redirect: to.fullPath } }
    }
    if (to.meta.requiresAdmin && auth.user.role !== 'admin') {
      return { path: '/admin/dashboard' }
    }
  }

  if (to.path === '/admin/login') {
    const authenticated = await auth.restore()
    if (authenticated && auth.user && (auth.user.role === 'admin' || auth.user.role === 'editor')) {
      const redirect =
        typeof to.query.redirect === 'string' &&
        to.query.redirect.startsWith('/admin') &&
        !to.query.redirect.startsWith('/admin/login')
          ? to.query.redirect
          : '/admin/dashboard'
      return redirect
    }
  }

  // 强制绑定邮箱：普通账号未绑定已验证邮箱时，除 /bind-email 外的所有前台页面一律先跳到绑定页；
  // 已绑定账号访问 /bind-email 则送回正常页面。后台（/admin*）与管理员/编辑账号不受影响。
  if (!to.path.startsWith('/admin')) {
    if (to.path === '/bind-email') {
      const authenticated = await auth.restore()
      const needsBind =
        authenticated &&
        Boolean(auth.user) &&
        auth.user!.role === 'user' &&
        auth.user!.emailVerified === false
      const redirectQuery =
        typeof to.query.redirect === 'string' &&
        to.query.redirect.startsWith('/') &&
        !to.query.redirect.startsWith('/bind-email') &&
        !to.query.redirect.startsWith('/login')
          ? to.query.redirect
          : ''
      if (!authenticated) {
        return { path: '/login', query: { redirect: '/bind-email' } }
      }
      if (!needsBind) {
        return redirectQuery && redirectQuery !== '/bind-email' ? redirectQuery : '/me'
      }
      return true
    }
    // 公共页与法律页先渲染，不等账号服务；恢复会话完成后再由 main.ts 守卫处理强制绑定邮箱。
    if (!auth.initialized) {
      void auth.restore()
      return true
    }
    const needsBind = Boolean(auth.user) && auth.user!.role === 'user' && auth.user!.emailVerified === false
    if (needsBind && !['/privacy', '/terms', '/service'].includes(to.path)) {
      const target = to.fullPath && to.fullPath !== '/' && to.fullPath !== '/bind-email' ? to.fullPath : ''
      return {
        path: '/bind-email',
        query: target && !target.startsWith('/login') ? { redirect: target } : undefined,
      }
    }
  }

  return true
})

export default router
