<script setup lang="ts">
import { computed, nextTick, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import PageHead from '../components/PageHead.vue'
import MarkdownInline from '../components/xiaoqi/MarkdownInline.vue'
import { parseMarkdown } from '../lib/markdown'
import type { InlineToken } from '../lib/markdown'
import privacyPolicySource from '../../docs/legal/privacy-policy.md?raw'
import userAgreementSource from '../../docs/legal/user-agreement.md?raw'

interface LegalPage {
  path: '/privacy' | '/terms'
  tab: string
  docTitle: string
  lead: string
  source: string
}

type LegalEntry =
  | { kind: 'h2'; id: string; tokens: InlineToken[] }
  | { kind: 'h3'; tokens: InlineToken[] }
  | { kind: 'p'; tokens: InlineToken[] }
  | { kind: 'quote'; tokens: InlineToken[] }
  | { kind: 'ul'; items: InlineToken[][][] }
  | { kind: 'ol'; items: InlineToken[][][] }

interface PreparedDoc {
  entries: LegalEntry[]
  sections: Array<{ id: string; title: string }>
}

const pages: Record<LegalPage['path'], LegalPage> = {
  '/privacy': {
    path: '/privacy',
    tab: '隐私政策',
    docTitle: '数科云栖校园隐私政策',
    lead: '了解我们如何收集、使用、保存和保护你的个人信息，以及你可以如何管理这些信息。',
    source: privacyPolicySource,
  },
  '/terms': {
    path: '/terms',
    tab: '用户协议',
    docTitle: '数科云栖校园用户协议',
    lead: '使用本站服务前，请先阅读这份约定，了解服务范围、使用规范与双方责任。',
    source: userAgreementSource,
  },
}

const route = useRoute()
const tabs = [pages['/privacy'], pages['/terms']]
const page = computed<LegalPage>(() => (route.path === '/terms' ? pages['/terms'] : pages['/privacy']))
const otherPage = computed<LegalPage>(() =>
  page.value.path === '/privacy' ? pages['/terms'] : pages['/privacy'],
)

function plainText(tokens: InlineToken[]): string {
  return tokens
    .map((token) => {
      if (token.type === 'text' || token.type === 'code') return token.text
      return plainText(token.tokens)
    })
    .join('')
}

const doc = computed<PreparedDoc>(() => {
  const current = page.value
  const prefix = current.path === '/terms' ? 'terms' : 'privacy'
  const entries: LegalEntry[] = []
  const sections: Array<{ id: string; title: string }> = []
  let skippedTitle = false

  for (const block of parseMarkdown(current.source)) {
    if (block.type === 'heading') {
      if (block.level === 1 && !skippedTitle) {
        // 文档标题由 PageHead 展示，正文不再重复渲染一级标题。
        skippedTitle = true
        continue
      }
      if (block.level === 1 || block.level === 2) {
        const id = `${prefix}-${sections.length + 1}`
        sections.push({ id, title: plainText(block.tokens).trim() })
        entries.push({ kind: 'h2', id, tokens: block.tokens })
      } else {
        entries.push({ kind: 'h3', tokens: block.tokens })
      }
      continue
    }
    if (block.type === 'paragraph') {
      entries.push({ kind: 'p', tokens: block.tokens })
      continue
    }
    if (block.type === 'blockquote') {
      entries.push({ kind: 'quote', tokens: block.tokens })
      continue
    }
    if (block.type === 'list') {
      entries.push({ kind: block.ordered ? 'ol' : 'ul', items: block.items })
      continue
    }
    // 法律文本未使用代码块与分隔线；如后续加入，可在此扩展对应渲染。
  }

  return { entries, sections }
})

function scrollToSection(id: string): void {
  const openToc = document.querySelector<HTMLDetailsElement>('.legal-toc-m[open]')
  if (openToc) openToc.open = false
  const target = document.getElementById(id)
  if (!target) return
  target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  // 只更新地址栏中的锚点，保留浏览器历史状态，避免触发路由重新滚动到页首。
  if (typeof window.history.replaceState === 'function') {
    window.history.replaceState(window.history.state, '', `${route.path}#${id}`)
  }
}

function scrollToHash(): void {
  const hash = route.hash.replace(/^#/, '')
  if (!hash) return
  document.getElementById(hash)?.scrollIntoView({ block: 'start' })
}

onMounted(async () => {
  await nextTick()
  scrollToHash()
})
</script>

<template>
  <PageHead :crumb="page.tab" :title="page.docTitle" :sub="page.lead" />

  <div class="container legal-page">
    <div class="legal-top">
      <nav class="legal-tabs" aria-label="法律文件">
        <RouterLink
          v-for="item in tabs"
          :key="item.path"
          :to="item.path"
          class="legal-tab"
          :class="{ on: item.path === page.path }"
          :aria-current="item.path === page.path ? 'page' : undefined"
        >
          {{ item.tab }}
        </RouterLink>
      </nav>
      <RouterLink class="legal-back" to="/home">← 返回首页</RouterLink>
    </div>

    <div class="legal-grid">
      <aside class="legal-side" aria-label="本页目录">
        <p class="legal-side-title">目录 · CONTENTS</p>
        <nav>
          <a
            v-for="section in doc.sections"
            :key="section.id"
            :href="`#${section.id}`"
            @click.prevent="scrollToSection(section.id)"
          >
            {{ section.title }}
          </a>
        </nav>
      </aside>

      <div class="legal-main">
        <details class="legal-toc-m">
          <summary>本页目录（{{ doc.sections.length }} 节）</summary>
          <nav aria-label="本页目录">
            <a
              v-for="section in doc.sections"
              :key="section.id"
              :href="`#${section.id}`"
              @click.prevent="scrollToSection(section.id)"
            >
              {{ section.title }}
            </a>
          </nav>
        </details>

        <article class="legal-card" :aria-label="`${page.tab}正文`">
          <div class="legal-body">
            <template v-for="(entry, index) in doc.entries" :key="index">
              <h2 v-if="entry.kind === 'h2'" :id="entry.id" class="legal-h2">
                <MarkdownInline :tokens="entry.tokens" />
              </h2>
              <h3 v-else-if="entry.kind === 'h3'" class="legal-h3">
                <MarkdownInline :tokens="entry.tokens" />
              </h3>
              <ul v-else-if="entry.kind === 'ul'" class="legal-list">
                <li v-for="(item, itemIndex) in entry.items" :key="itemIndex">
                  <template v-for="(line, lineIndex) in item" :key="lineIndex">
                    <br v-if="lineIndex > 0" />
                    <MarkdownInline :tokens="line" />
                  </template>
                </li>
              </ul>
              <ol v-else-if="entry.kind === 'ol'" class="legal-list legal-ol">
                <li v-for="(item, itemIndex) in entry.items" :key="itemIndex">
                  <template v-for="(line, lineIndex) in item" :key="lineIndex">
                    <br v-if="lineIndex > 0" />
                    <MarkdownInline :tokens="line" />
                  </template>
                </li>
              </ol>
              <blockquote v-else-if="entry.kind === 'quote'" class="legal-quote">
                <MarkdownInline :tokens="entry.tokens" />
              </blockquote>
              <p v-else class="legal-p"><MarkdownInline :tokens="entry.tokens" /></p>
            </template>
          </div>

          <footer class="legal-foot">
            <p>
              如对本文件有任何疑问，请联系运营者：
              <a href="mailto:wangansll@qq.com">wangansll@qq.com</a>
            </p>
            <div class="legal-foot-links">
              <RouterLink :to="otherPage.path">查看{{ otherPage.tab }} →</RouterLink>
              <RouterLink to="/home">返回首页</RouterLink>
            </div>
          </footer>
        </article>
      </div>
    </div>
  </div>
</template>

<style scoped>
.legal-page {
  padding-top: 8px;
  padding-bottom: 36px;
}

.legal-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 26px 0 22px;
}

.legal-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: #ede5d6;
}

.legal-tab {
  padding: 8px 18px;
  border-radius: 9px;
  color: var(--sub);
  font-size: 13.5px;
  font-weight: 600;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.legal-tab:hover {
  color: var(--blue);
}

.legal-tab.on {
  background: #fffdf8;
  color: var(--blue);
  box-shadow: 0 2px 8px -4px rgba(45, 35, 20, 0.28);
}

.legal-back {
  color: var(--blue);
  font-size: 13px;
  font-weight: 600;
}

.legal-back:hover {
  text-decoration: underline;
}

.legal-grid {
  display: grid;
  grid-template-columns: 216px minmax(0, 1fr);
  gap: 28px;
  align-items: start;
}

.legal-side {
  position: sticky;
  top: 96px;
  padding: 18px 12px 14px;
  border: 1px solid rgba(186, 165, 122, 0.42);
  border-radius: 16px;
  background: rgba(255, 252, 244, 0.86);
  box-shadow: var(--sh);
}

.legal-side-title {
  margin: 0 0 8px;
  padding: 0 10px;
  color: var(--mute);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1.6px;
}

.legal-side nav {
  display: grid;
  gap: 2px;
  max-height: calc(100vh - 190px);
  overflow-y: auto;
  scrollbar-width: thin;
}

.legal-side a {
  display: block;
  padding: 7px 10px;
  border-radius: 8px;
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.55;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.legal-side a:hover {
  background: var(--blue-soft);
  color: var(--blue);
}

.legal-main {
  min-width: 0;
}

.legal-toc-m {
  display: none;
  margin-bottom: 14px;
  padding: 12px 16px;
  border: 1px solid rgba(186, 165, 122, 0.42);
  border-radius: 14px;
  background: rgba(255, 252, 244, 0.92);
}

.legal-toc-m summary {
  color: var(--blue);
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
}

.legal-toc-m nav {
  display: grid;
  gap: 2px;
  margin-top: 10px;
}

.legal-toc-m a {
  padding: 6px 8px;
  border-radius: 8px;
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.55;
}

.legal-toc-m a:hover {
  background: var(--blue-soft);
  color: var(--blue);
}

.legal-card {
  padding: 36px 46px 30px;
  border: 1px solid rgba(186, 165, 122, 0.42);
  border-radius: 20px;
  background: rgba(255, 252, 244, 0.94);
  box-shadow: 0 26px 60px -34px rgba(45, 35, 20, 0.38);
  min-width: 0;
}

.legal-body {
  counter-reset: legal-sec;
  color: var(--ink-2);
  font-size: 15px;
  line-height: 1.95;
  overflow-wrap: anywhere;
}

.legal-quote {
  margin: 0 0 18px;
  padding: 10px 14px;
  border-left: 3px solid var(--orange);
  border-radius: 0 10px 10px 0;
  background: var(--orange-soft);
  color: #82501b;
  font-size: 12.5px;
  line-height: 1.8;
}

.legal-p {
  margin: 0 0 12px;
}

.legal-h2 {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  margin: 34px 0 12px;
  padding-top: 22px;
  border-top: 1px dashed rgba(186, 165, 122, 0.55);
  color: var(--ink);
  font-size: 19px;
  line-height: 1.45;
  letter-spacing: -0.2px;
  scroll-margin-top: 96px;
}

.legal-body > .legal-h2:first-of-type {
  margin-top: 8px;
  padding-top: 0;
  border-top: 0;
}

.legal-h2::before {
  counter-increment: legal-sec;
  content: counter(legal-sec, decimal-leading-zero);
  display: inline-grid;
  place-items: center;
  min-width: 30px;
  height: 24px;
  padding: 0 6px;
  border-radius: 7px;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.6px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.legal-h3 {
  margin: 22px 0 8px;
  color: var(--ink);
  font-size: 15.5px;
  font-weight: 700;
  line-height: 1.6;
}

.legal-list {
  display: grid;
  gap: 8px;
  margin: 0 0 14px;
  padding: 0;
  list-style: none;
}

.legal-list li {
  position: relative;
  padding-left: 18px;
}

.legal-list li::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 0.9em;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--orange);
}

.legal-ol {
  counter-reset: legal-item;
}

.legal-ol li {
  padding-left: 24px;
  counter-increment: legal-item;
}

.legal-ol li::before {
  content: counter(legal-item) '.';
  top: 0;
  left: 0;
  width: auto;
  height: auto;
  border-radius: 0;
  background: none;
  color: var(--blue);
  font-size: 12.5px;
  font-weight: 700;
  line-height: inherit;
}

.legal-body :deep(strong) {
  color: var(--ink);
  font-weight: 700;
}

.legal-body :deep(a) {
  color: var(--blue);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.legal-body :deep(a:hover) {
  color: var(--blue-2);
}

.legal-body :deep(code) {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 0.92em;
}

.legal-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 18px;
  margin-top: 32px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  color: var(--sub);
  font-size: 12.5px;
  line-height: 1.8;
}

.legal-foot p {
  margin: 0;
}

.legal-foot a {
  color: var(--blue);
  font-weight: 600;
}

.legal-foot a:hover {
  text-decoration: underline;
}

.legal-foot-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.legal-tab:focus-visible,
.legal-back:focus-visible,
.legal-side a:focus-visible,
.legal-toc-m summary:focus-visible,
.legal-toc-m a:focus-visible,
.legal-foot a:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
  border-radius: 6px;
}

@media (max-width: 980px) {
  .legal-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .legal-side {
    display: none;
  }

  .legal-toc-m {
    display: block;
  }
}

@media (max-width: 640px) {
  .legal-page {
    padding-bottom: 16px;
  }

  .legal-top {
    margin: 18px 0 16px;
  }

  .legal-tab {
    padding: 8px 14px;
  }

  .legal-toc-m {
    display: block;
  }

  .legal-card {
    padding: 24px 20px 22px;
    border-radius: 16px;
  }

  .legal-body {
    font-size: 14.5px;
    line-height: 1.9;
  }

  .legal-h2 {
    margin-top: 28px;
    padding-top: 18px;
    font-size: 17px;
    scroll-margin-top: 86px;
  }

  .legal-h3 {
    font-size: 15px;
  }

  .legal-foot {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
