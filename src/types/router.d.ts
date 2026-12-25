import 'vue-router'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    nav?: string
    bodyClass?: string
    layout?: 'admin' | 'auth'
    requiresAuth?: boolean
  }
}

export {}
