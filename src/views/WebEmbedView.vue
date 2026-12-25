<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHead from '../components/PageHead.vue'
import WebSiteTreeNode from '../components/WebSiteTreeNode.vue'
import {
  EMBED_SITES,
  EMBED_TREE,
  findSiteByKey,
  findSiteByUrl,
  normalizeExternalUrl,
  titleForUrl,
  type EmbedSite,
  type EmbedTreeNode,
} from '../lib/webEmbed'

const route = useRoute()
const router = useRouter()

const input = ref('')
const inputError = ref('')
const loading = ref(true)
const timedOut = ref(false)
const frameKey = ref(0)
// 外跳站点不改变主区域，只在侧栏保留选中态，避免用户点完像没反应。
const localActiveKey = ref<string | null>(null)
let loadTimer = 0
let loginPopup: Window | null = null
let loginPoll = 0

const requestedSite = computed(() => {
  if (typeof route.query.site === 'string') return findSiteByKey(route.query.site)
  if (typeof route.query.url === 'string') return findSiteByUrl(route.query.url)
  // 直接打开 /web 时，默认落到教务一体化系统。
  return EMBED_SITES[0] ?? null
})

const targetUrl = computed(() => {
  if (typeof route.query.site === 'string') {
    return findSiteByKey(route.query.site)?.url ?? EMBED_SITES[0]?.url ?? ''
  }
  if (typeof route.query.url === 'string') {
    return normalizeExternalUrl(route.query.url) ?? EMBED_SITES[0]?.url ?? ''
  }
  return EMBED_SITES[0]?.url ?? ''
})

const targetTitle = computed(() => {
  if (requestedSite.value) return requestedSite.value.name
  const rawTitle = typeof route.query.title === 'string' ? route.query.title.trim() : ''
  // 「原文 ↗」「来源」这类外链文字没有信息量，改用站点名/域名。
  if (rawTitle && !/^(原文|来源|打开|链接|查看|点击)/.test(rawTitle)) return rawTitle
  return titleForUrl(targetUrl.value)
})

const blocked = computed(() => Boolean(requestedSite.value && !requestedSite.value.embeddable))
const isKnownBlocked = computed(() => Boolean(requestedSite.value && !requestedSite.value.embeddable))
const loginSite = computed(() => Boolean(requestedSite.value?.login))
const externalOnlySite = computed(() => Boolean(requestedSite.value && !requestedSite.value.embeddable))
const externalLabel = computed(() => (loginSite.value ? '新窗口登录 ↗' : '新窗口打开 ↗'))
const frameSrc = computed(() => {
  const site = requestedSite.value
  if (site && site.embedUrl) return site.embedUrl
  if (site?.proxyPort) {
    return `${window.location.protocol}//${window.location.hostname}:${site.proxyPort}/`
  }
  return targetUrl.value
})
const externalUrl = computed(() => {
  const site = requestedSite.value
  if (site?.embedUrl) return new URL(site.embedUrl, window.location.href).href
  if (site?.proxyPort) {
    return `${window.location.protocol}//${window.location.hostname}:${site.proxyPort}/`
  }
  return targetUrl.value
})
const activeKey = computed(() => {
  if (localActiveKey.value) return localActiveKey.value
  if (requestedSite.value) return requestedSite.value.key
  if (typeof route.query.url === 'string' && normalizeExternalUrl(route.query.url)) return ''
  return EMBED_SITES[0]?.key ?? ''
})

function collectDefaultCollapsed(nodes: EmbedTreeNode[]): Record<string, boolean> {
  const result: Record<string, boolean> = {}
  const walk = (list: EmbedTreeNode[]): void => {
    for (const node of list) {
      if (node.defaultCollapsed) result[node.key] = true
      if (node.children) walk(node.children)
    }
  }
  walk(nodes)
  return result
}

function findAncestorKeys(nodes: EmbedTreeNode[], siteKey: string, trail: string[] = []): string[] | null {
  for (const node of nodes) {
    if (node.sites?.some((site) => site.key === siteKey)) return [...trail, node.key]
    if (node.children) {
      const found = findAncestorKeys(node.children, siteKey, [...trail, node.key])
      if (found) return found
    }
  }
  return null
}

const collapsedKeys = ref<Record<string, boolean>>(collectDefaultCollapsed(EMBED_TREE))

function toggleNode(key: string): void {
  collapsedKeys.value[key] = !collapsedKeys.value[key]
}

watch(
  activeKey,
  (key) => {
    const path = findAncestorKeys(EMBED_TREE, key)
    path?.forEach((ancestorKey) => {
      collapsedKeys.value[ancestorKey] = false
    })
  },
  { immediate: true },
)

function markLoading(): void {
  loading.value = true
  timedOut.value = false
  window.clearTimeout(loadTimer)
  loadTimer = window.setTimeout(() => {
    loading.value = false
    timedOut.value = true
  }, 12000)
}

function onLoaded(): void {
  loading.value = false
  timedOut.value = false
  window.clearTimeout(loadTimer)
}

function reload(): void {
  frameKey.value += 1
  markLoading()
}

function openExternal(): void {
  if (!externalUrl.value) return
  const canSyncLogin = Boolean(
    requestedSite.value?.login && (requestedSite.value?.embedUrl || requestedSite.value?.proxyPort),
  )
  const popup = window.open(externalUrl.value, '_blank', canSyncLogin ? undefined : 'noopener,noreferrer')
  if (!canSyncLogin || !popup) return
  // 登录窗口与站点同站，登录完成后关闭窗口，回到内嵌页自动刷新会话。
  popup.opener = null
  loginPopup = popup
  window.clearInterval(loginPoll)
  loginPoll = window.setInterval(() => {
    if (!loginPopup || loginPopup.closed) {
      window.clearInterval(loginPoll)
      loginPopup = null
      reload()
    }
  }, 1000)
}

function openSite(site: EmbedSite): void {
  // 所有不能稳定嵌入的站点都直接走原始链接，不代理、不改写、不塞 iframe。
  // 同时把主区域切到状态页，明确显示“不能内嵌”和原站跳转链接。
  if (!site.embeddable) {
    localActiveKey.value = site.key
    window.open(site.url, '_blank', 'noopener,noreferrer')
    router.push({ path: '/web', query: { site: site.key } })
    return
  }
  localActiveKey.value = null
  router.push({ path: '/web', query: { site: site.key } })
}

function openCustom(): void {
  inputError.value = ''
  const url = normalizeExternalUrl(input.value)
  if (!url) {
    inputError.value = '请输入 http/https 网址，例如 https://example.com'
    return
  }
  router.push({ path: '/web', query: { url, title: titleForUrl(url) } })
}

watch(
  () => [route.query.site, route.query.url, route.query.title],
  () => {
    localActiveKey.value = null
    input.value = typeof route.query.url === 'string' ? route.query.url : ''
    frameKey.value += 1
    markLoading()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  window.clearTimeout(loadTimer)
  window.clearInterval(loginPoll)
})
</script>

<template>
  <PageHead
    crumb="校园工具 / 常用网站"
    title="常用网站"
    sub="常用校内站点集中在站内打开；站点禁止 iframe 时给新窗口入口，不伪装成已内嵌。"
  >
    <template #meta
      ><b>{{ EMBED_SITES.length }}</b
      >个站点</template
    >
  </PageHead>

  <div class="container web-shell">
    <aside class="web-side panel">
      <div class="web-custom">
        <label for="web-custom-input">打开其他网站</label>
        <div class="web-custom-row">
          <input
            id="web-custom-input"
            v-model="input"
            type="url"
            placeholder="粘贴网址，站内打开"
            @keydown.enter="openCustom"
          />
          <button class="btn sm" @click="openCustom">打开</button>
        </div>
        <div v-if="inputError" class="web-error">{{ inputError }}</div>
      </div>

      <div class="web-tree">
        <WebSiteTreeNode
          v-for="node in EMBED_TREE"
          :key="node.key"
          :node="node"
          :active-key="activeKey"
          :collapsed-keys="collapsedKeys"
          @select="openSite"
          @toggle="toggleNode"
        />
      </div>
    </aside>

    <section class="web-main panel">
      <div class="web-bar">
        <div class="web-title-wrap">
          <div class="web-title">{{ targetTitle }}</div>
          <div class="web-url" :title="targetUrl">{{ targetUrl || '未选择站点' }}</div>
        </div>
        <div class="web-actions">
          <button class="btn ghost sm" @click="reload">刷新</button>
          <button class="btn sm" @click="openExternal">{{ externalLabel }}</button>
        </div>
      </div>

      <div v-if="loginSite && !blocked" class="web-login-tip">
        <span
          >内嵌登录若仍停在登录页，可点「新窗口登录」在同站窗口完成；登录后关闭该窗口，本页会自动刷新。</span
        >
        <button class="btn ghost sm" @click="openExternal">新窗口登录</button>
      </div>

      <div v-if="blocked" class="web-blocked">
        <div class="web-blocked-icon">↗</div>
        <h2>{{ targetTitle }} 不能站内嵌入</h2>
        <p>{{ requestedSite?.reason || '该站点拒绝 iframe 嵌入。' }}</p>
        <div class="web-blocked-actions">
          <button class="btn" @click="openExternal">打开原站链接 ↗</button>
        </div>
        <p class="web-blocked-note">
          站内 iframe 会被 X-Frame-Options、CSP 或登录风控拦住，直接走原站链接即可。
        </p>
      </div>

      <div v-else class="web-frame-wrap">
        <iframe
          :key="frameKey"
          :src="frameSrc"
          :title="targetTitle"
          sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-top-navigation-by-user-activation"
          referrerpolicy="no-referrer-when-downgrade"
          @load="onLoaded"
        ></iframe>
        <div v-if="loading" class="web-loading">
          <span class="web-spinner"></span>
          正在加载 {{ targetTitle }}…
        </div>
        <div v-else-if="timedOut" class="web-timeout">
          <p>加载超时，或站点拒绝内嵌。</p>
          <button class="btn sm" @click="openExternal">新窗口打开</button>
        </div>
      </div>

      <div class="web-hint">
        <template v-if="externalOnlySite"
          >该站点不能稳定站内嵌入，点击左侧会直接用原始链接在新窗口打开。</template
        >
        <template v-else-if="isKnownBlocked">该站点已标注为禁止内嵌，可直接走新窗口。</template>
        <template v-else
          >若页面空白，通常是站点用 X-Frame-Options/CSP 拒绝了 iframe，点「新窗口打开」即可。</template
        >
      </div>
    </section>
  </div>
</template>

<style scoped>
.web-shell {
  display: grid;
  grid-template-columns: 252px minmax(0, 1fr);
  gap: 16px;
  margin-top: 18px;
  height: calc(100vh - 214px);
  min-height: 600px;
}

.web-side {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
  padding: 14px 10px;
}

.web-custom {
  padding: 4px 6px 14px;
  border-bottom: 1px solid var(--line);
}

.web-custom label {
  display: block;
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: 700;
  color: var(--mute);
}

.web-custom-row {
  display: flex;
  gap: 6px;
}

.web-custom-row input {
  min-width: 0;
  flex: 1;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #fff;
  color: var(--ink);
  font-size: 12px;
  outline: none;
}

.web-custom-row input:focus {
  border-color: var(--blue);
}

.web-error {
  margin-top: 6px;
  color: #c0392b;
  font-size: 11px;
  line-height: 1.5;
}

.web-tree {
  padding-top: 12px;
}

.web-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.web-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--line);
}

.web-title-wrap {
  min-width: 0;
}

.web-title {
  overflow: hidden;
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.web-url {
  margin-top: 3px;
  overflow: hidden;
  color: var(--mute);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.web-actions {
  display: flex;
  flex: none;
  gap: 6px;
}

.web-login-tip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid #f0dfb8;
  background: #fff9ec;
  color: #8a6518;
  font-size: 12px;
  line-height: 1.5;
}

.web-login-tip .btn {
  flex: none;
}

@media (min-width: 861px) {
  /* 给右下角的小栖浮层留出空间，避免遮住刷新/登录按钮。 */
  .web-bar,
  .web-login-tip {
    padding-right: 108px;
  }
}

.web-frame-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  background: #fff;
}

.web-frame-wrap iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}

.web-loading,
.web-timeout {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: #fff;
  color: var(--mute);
  font-size: 13px;
}

.web-loading {
  flex-direction: row;
}

.web-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid #dbe7f8;
  border-top-color: var(--blue);
  border-radius: 50%;
  animation: web-spin 0.8s linear infinite;
}

@keyframes web-spin {
  to {
    transform: rotate(360deg);
  }
}

.web-timeout p {
  margin: 0;
}

.web-blocked {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 30px;
  text-align: center;
}

.web-blocked-icon {
  width: 44px;
  height: 44px;
  margin-bottom: 12px;
  border-radius: 50%;
  background: #fff5df;
  color: #b57a12;
  font-size: 22px;
  line-height: 44px;
}

.web-blocked h2 {
  margin: 0;
  color: var(--ink);
  font-size: 18px;
}

.web-blocked p {
  max-width: 480px;
  margin: 10px 0 0;
  color: var(--mute);
  font-size: 13px;
  line-height: 1.7;
}

.web-blocked-actions {
  display: flex;
  gap: 8px;
  margin-top: 18px;
}

.web-blocked-note {
  font-size: 12px !important;
}

.web-hint {
  padding: 8px 14px;
  border-top: 1px solid var(--line);
  color: var(--mute);
  font-size: 11px;
  line-height: 1.5;
}

@media (max-width: 860px) {
  .web-shell {
    grid-template-columns: 1fr;
    height: auto;
    min-height: 0;
  }

  .web-side {
    max-height: 260px;
  }

  .web-main {
    min-height: 70vh;
  }

  .web-frame-wrap {
    min-height: 68vh;
  }

  .web-bar {
    align-items: flex-start;
  }

  .web-actions {
    flex-direction: column;
  }

  .web-login-tip {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
