<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { lineName } from '../../lib/presentation'
import { docForKb, readingMinutes } from '../../lib/kbDocs'
import { formatDateLabel, resolveMeta, statusNotice } from '../../lib/kbMeta'
import { useDetailStore } from '../../stores/detail'
import { useSiteStore } from '../../stores/site'
import { useUiStore } from '../../stores/ui'
import type { KbItem } from '../../types/site'
import FavButton from './FavButton.vue'

const props = defineProps<{ item: KbItem }>()
const site = useSiteStore()
const detail = useDetailStore()
const ui = useUiStore()

const related = computed(() =>
  site.kb.filter((entry) => entry.line === props.item.line && entry.id !== props.item.id).slice(0, 3),
)

const docLink = computed(() => docForKb(props.item.id))
const doc = computed(() => docLink.value?.doc)
const focus = computed(() => docLink.value?.focus || '')

const toc = computed(() => {
  const entries: { index: number; text: string; focus: boolean }[] = []
  doc.value?.blocks.forEach((block, index) => {
    if (block.kind !== 'h2') return
    const focused = isFocus(block.text)
    // 规则条款常被拆成很长的 h2，全部塞进目录会淹没正文；只保留短标题和本条定位项。
    if (block.text.length > 26 || block.text.includes('。') || block.text.includes('；')) {
      if (focused) entries.push({ index, text: block.text, focus: true })
      return
    }
    entries.push({ index, text: block.text, focus: focused })
  })
  return entries
})

const tocExpanded = ref(false)
const tocCollapsedCount = 8
const visibleToc = computed(() => {
  if (tocExpanded.value || toc.value.length <= tocCollapsedCount) return toc.value
  const shown = toc.value.slice(0, tocCollapsedCount)
  const focusEntry = toc.value.find((entry) => entry.focus)
  if (focusEntry && !shown.includes(focusEntry)) shown.push(focusEntry)
  return shown
})
const tocRemaining = computed(() => Math.max(0, toc.value.length - visibleToc.value.length))

const sourceTitle = computed(() => {
  if (doc.value?.kind === 'digest') return `${doc.value.title}（站内整理）`
  if (doc.value && doc.value.kind === 'file') return doc.value.title
  return props.item.s?.title || doc.value?.title || '校内公开资料整理'
})
const sourceUrl = computed(() => props.item.s?.url || doc.value?.url || '')
const sourceChars = computed(() => (doc.value?.text || props.item.c).replace(/\s/g, '').length)
const minutes = computed(() => readingMinutes(doc.value?.text || props.item.c))
const meta = computed(() => resolveMeta(props.item))
const updatedLabel = computed(() => formatDateLabel(meta.value.updatedAt))
const metaNotice = computed(() => statusNotice(meta.value))
const originLabel = computed(() => {
  if (!doc.value) return '站内资料'
  if (doc.value.kind === 'official') return '官网原文'
  if (doc.value.kind === 'file') return '校内文件'
  return '站内整理'
})
const docEyebrow = computed(() => {
  if (doc.value?.kind === 'official') return '原文'
  if (doc.value?.kind === 'file') return '文件原文'
  return '资料汇编'
})
const headingRefs = new Map<number, HTMLElement>()

function setHeadingRef(index: number, el: unknown): void {
  if (el instanceof HTMLElement) headingRefs.set(index, el)
}

function isFocus(text: string): boolean {
  const target = focus.value
  return Boolean(target && (text === target || text.startsWith(target) || text.includes(target)))
}

function scrollTo(index: number, behavior: ScrollBehavior = 'smooth'): void {
  headingRefs.get(index)?.scrollIntoView({ behavior, block: 'start' })
}

function scrollToFocus(): void {
  const target = toc.value.find((entry) => entry.focus)
  if (target) scrollTo(target.index)
}

/** 无外链时的站内跳转兜底：办事条目去指南，东盟去专区，其余去百科。 */
const fallbackJump = computed(() => {
  if (props.item.line === 'docs') return { to: '/campus?tab=guide', label: '去办事指南' }
  if (props.item.line === 'asean') return { to: '/asean', label: '东盟专区' }
  return { to: '/campus?tab=wiki', label: '去校园百科' }
})

/** 复制标题和源文；页面已不再单列摘要。 */
const copyText = computed(() => {
  const parts = [props.item.t]
  if (doc.value) {
    const label = doc.value.kind === 'digest' ? '资料汇编' : '原文'
    parts.push(`${label} · ${doc.value.title}`, doc.value.text)
  } else if (props.item.c) {
    parts.push(props.item.c)
  }
  if (sourceUrl.value) parts.push(`来源：${sourceUrl.value}`)
  return parts.join('\n\n')
})

async function copyAll(): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(copyText.value)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = copyText.value
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
    }
    ui.showToast('全文已复制')
  } catch {
    ui.showToast('复制失败，请手动选择复制')
  }
}
</script>

<template>
  <div class="detail kb-article">
    <header class="kb-head">
      <div class="kb-kicker">
        <span class="tag blue">{{ lineName(item.line) }}</span>
        <span v-if="doc" class="kb-origin" :class="{ 'is-plain': doc.kind !== 'official' }">
          {{ originLabel }}
        </span>
        <span v-else class="kb-origin is-plain">站内资料</span>
        <button
          v-if="doc?.kind === 'digest' && focus"
          type="button"
          class="kb-jump kb-jump-top"
          @click="scrollToFocus"
        >
          跳到本条相关
        </button>
      </div>
      <h2>{{ item.t }}</h2>
      <div class="kb-summary kb-summary-digest">
        <p v-if="doc?.kind === 'digest'">
          本条为站内整理，收录在《{{ doc.title }}》的“{{
            focus
          }}”小节；不是官网原文，引用具体数字请回原出处核对。
        </p>
        <p v-else-if="doc?.kind === 'file'">
          以下为校内文件原文，按原文件条款顺序整理；具体办理以辅导员、教务处或对应部门最新通知为准。
        </p>
        <p v-else-if="doc">以下为官网原文，按原页面段落整理，未改写。</p>
        <p v-else>本站暂未收录该条目的独立原文，先读摘要。</p>
        <p v-if="metaNotice" class="kb-meta-notice">{{ metaNotice }}</p>
      </div>
      <div class="kb-meta">
        <span>{{ doc ? (doc.kind === 'digest' ? '汇编' : '原文') : '资料' }} {{ sourceChars }} 字</span>
        <span>约 {{ minutes }} 分钟</span>
        <span v-if="doc" :title="doc.source">源文件 {{ doc.file }}</span>
        <span>来源：{{ meta.source }}</span>
        <span v-if="updatedLabel">更新于 {{ updatedLabel }}</span>
        <span>适用范围：{{ meta.scope }}</span>
      </div>
    </header>

    <section v-if="doc" class="kb-doc-section">
      <div class="kb-doc-head">
        <div class="kb-doc-title">
          <span class="kb-eyebrow">{{ docEyebrow }}</span>
          <h3>{{ doc.title }}</h3>
        </div>
        <div class="kb-doc-tools">
          <a v-if="doc.url" :href="doc.url" target="_blank" rel="noopener">打开原文 ↗</a>
          <button type="button" class="kb-copy" @click="copyAll">复制全文</button>
        </div>
      </div>

      <nav v-if="toc.length > 1" class="kb-toc" aria-label="原文目录">
        <button
          v-for="entry in visibleToc"
          :key="entry.index"
          type="button"
          :class="{ on: entry.focus }"
          @click="scrollTo(entry.index)"
        >
          {{ entry.text }}
          <span v-if="entry.focus" class="kb-toc-chip">本条</span>
        </button>
        <button
          v-if="tocExpanded || tocRemaining > 0"
          type="button"
          class="kb-toc-more"
          @click="tocExpanded = !tocExpanded"
        >
          {{ tocExpanded ? '收起目录' : `展开目录（还有 ${tocRemaining} 节）` }}
        </button>
      </nav>

      <div class="kb-doc">
        <template v-for="(block, index) in doc.blocks" :key="index">
          <h2
            v-if="block.kind === 'h2'"
            :id="`kb-${item.id}-h-${index}`"
            :ref="(el) => setHeadingRef(index, el)"
            :class="{ 'is-focus': isFocus(block.text) }"
          >
            {{ block.text }}
            <span v-if="isFocus(block.text)" class="kb-focus-chip">本条相关</span>
          </h2>
          <h3 v-else-if="block.kind === 'h3'">{{ block.text }}</h3>
          <p v-else-if="block.kind === 'p'">{{ block.text }}</p>
          <p v-else-if="block.kind === 'note'" class="kb-note">{{ block.text }}</p>
          <div v-else-if="block.kind === 'contact'" class="kb-contact">
            <b>{{ block.name }}</b>
            <span v-for="line in block.lines" :key="line">{{ line }}</span>
          </div>
          <figure v-else-if="block.kind === 'image'" class="kb-figure">
            <img :src="block.src" :alt="block.alt" loading="lazy" />
            <figcaption v-if="block.caption">{{ block.caption }}</figcaption>
          </figure>
        </template>
      </div>
    </section>

    <div v-if="item.tags?.length" class="tags">
      <span v-for="tag in item.tags.slice(0, 10)" :key="tag" class="tgx">{{ tag }}</span>
    </div>

    <div class="actions">
      <FavButton type="kb" :id="item.id" :name="item.t" />
      <button type="button" class="copy-all" @click="copyAll">复制全文</button>
      <RouterLink class="copy-all" :to="{ path: '/me' }">发现错误？去纠错</RouterLink>
    </div>

    <div v-if="related.length" class="kb-related">
      <div class="kb-related-h">同分类相关条目</div>
      <button
        v-for="entry in related"
        :key="entry.id"
        type="button"
        class="kb-related-item"
        @click="detail.openKb(entry.id)"
      >
        <b>{{ entry.t }}</b>
        <span>{{ (entry.c || '').slice(0, 46) }}…</span>
      </button>
    </div>

    <div class="src">
      出处：{{ sourceTitle }}
      <template v-if="sourceUrl">
        ·
        <a :href="sourceUrl" target="_blank" rel="noopener">
          {{ doc?.kind === 'digest' ? '打开条目出处' : '打开原文' }}
        </a>
      </template>
      <template v-else>
        · <RouterLink class="src-jump" :to="fallbackJump.to">{{ fallbackJump.label }}</RouterLink>
      </template>
      <template v-if="doc"> · 源文件：{{ doc.file }}</template>
    </div>
  </div>
</template>

<style scoped>
.kb-article {
  max-width: 780px;
  margin: 0 auto;
  padding: 30px 34px 36px;
}

.kb-kicker {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.kb-origin {
  color: var(--orange, #c4681c);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.kb-origin.is-plain {
  color: var(--mute, #969184);
  font-weight: 600;
}
.kb-head h2 {
  margin: 12px 0 14px;
  color: var(--ink, #182236);
  font-size: 29px;
  line-height: 1.35;
  letter-spacing: -0.02em;
}
.kb-summary {
  color: #344058;
  font-size: 15px;
  line-height: 1.95;
}
.kb-summary p {
  margin: 0 0 12px;
}
.kb-summary p:last-child {
  margin-bottom: 0;
}
.kb-summary-digest p {
  padding: 9px 12px;
  border-radius: 8px;
  background: #f7f4ec;
  color: #6f6658;
  font-size: 12.5px;
  line-height: 1.7;
}
.kb-meta-notice {
  border-left: 2px solid var(--orange, #c4681c);
  background: #fbf5e9;
  color: #6f5a3f;
}
.kb-summary .kb-first {
  color: #26364f;
  font-size: 16px;
}
.kb-summary h3 {
  margin: 18px 0 8px;
  color: var(--ink-2, #2e3a4c);
  font-size: 15px;
  font-weight: 700;
}
.kb-note {
  padding: 10px 12px;
  border-left: 2px solid var(--orange, #c4681c);
  background: #fbf5e9;
  color: #6f5a3f;
  font-size: 13px;
  line-height: 1.8;
}
.kb-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin-top: 18px;
  padding-top: 12px;
  border-top: 1px solid #ece4d5;
  color: var(--mute, #969184);
  font-size: 11.5px;
  line-height: 1.6;
}

.kb-doc-section {
  margin-top: 26px;
  padding: 22px 24px 24px;
  border: 1px solid #e6ddcd;
  border-radius: 14px;
  background: #fffdf7;
}
.kb-doc-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.kb-doc-title {
  min-width: 0;
}
.kb-eyebrow {
  color: var(--orange, #c4681c);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.14em;
}
.kb-doc-title h3 {
  margin: 4px 0 0;
  color: var(--ink, #182236);
  font-size: 19px;
  line-height: 1.45;
}
.kb-doc-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 7px;
  flex-shrink: 0;
}
.kb-doc-tools a,
.kb-jump,
.kb-copy {
  padding: 5px 11px;
  border: 1px solid #ddd2bf;
  border-radius: 999px;
  background: #fffcf5;
  color: var(--blue, #173f7a);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
}
.kb-jump-top {
  margin-left: auto;
}
.kb-jump:hover,
.kb-copy:hover {
  border-color: #c8b89f;
  background: #fff8eb;
}
.kb-copy {
  color: var(--orange, #c4681c);
}

.kb-toc {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 16px 0 4px;
  padding-bottom: 12px;
  border-bottom: 1px dashed #e6ddcd;
}
.kb-toc button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border: 1px solid #e4dac8;
  border-radius: 999px;
  background: #fffaf0;
  color: #5f5a4f;
  font: inherit;
  font-size: 11.5px;
  line-height: 1.5;
  cursor: pointer;
}
.kb-toc button:hover,
.kb-toc button.on {
  border-color: #d6b98e;
  background: #fbf0dc;
  color: #8a4c16;
}
.kb-toc .kb-toc-more {
  border-style: dashed;
  color: var(--mute, #969184);
  background: transparent;
}
.kb-toc-chip,
.kb-focus-chip {
  padding: 1px 5px;
  border-radius: 999px;
  background: #f4e3c9;
  color: #9a5618;
  font-size: 9.5px;
  font-weight: 700;
}

.kb-doc {
  padding-top: 4px;
  color: #344058;
  font-size: 14.5px;
  line-height: 1.95;
}
.kb-doc h2 {
  margin: 26px 0 10px;
  padding: 0;
  color: var(--ink, #182236);
  font-size: 18px;
  line-height: 1.5;
  scroll-margin-top: 84px;
}
.kb-doc h2:first-child {
  margin-top: 12px;
}
.kb-doc h2.is-focus {
  margin-left: -12px;
  padding: 8px 10px 8px 12px;
  border-left: 3px solid var(--orange, #c4681c);
  border-radius: 0 8px 8px 0;
  background: #fdf4e3;
}
.kb-doc h3 {
  margin: 20px 0 6px;
  color: #2f3b4f;
  font-size: 15px;
  line-height: 1.55;
}
.kb-doc p {
  margin: 0 0 12px;
  text-align: justify;
}
.kb-doc p:last-child {
  margin-bottom: 0;
}
.kb-focus-chip {
  margin-left: 8px;
  vertical-align: 2px;
}
.kb-contact {
  display: grid;
  gap: 2px;
  margin: 0 0 10px;
  padding: 10px 12px;
  border: 1px solid #eee4d4;
  border-radius: 9px;
  background: #fffaf1;
}
.kb-contact b {
  color: #2f3b4f;
  font-size: 14px;
}
.kb-contact span {
  color: #6a6357;
  font-size: 13px;
  line-height: 1.7;
}
.kb-figure {
  margin: 18px 0 0;
}
.kb-figure img {
  width: 100%;
  height: auto;
  border: 1px solid #e8dece;
  border-radius: 10px;
  background: #f7f1e6;
}
.kb-figure figcaption {
  margin-top: 7px;
  color: var(--mute, #969184);
  font-size: 11.5px;
  line-height: 1.6;
  text-align: center;
}

.kb-related {
  margin-top: 16px;
  padding: 14px;
  border: 1px solid #e8effa;
  border-radius: 12px;
  background: #f8fbff;
}
.kb-related-h {
  margin-bottom: 4px;
  color: #2a3547;
  font-size: 12.5px;
  font-weight: 700;
}
.kb-related-item {
  display: block;
  width: 100%;
  padding: 8px 0;
  border: 0;
  border-bottom: 1px dashed #e2eaf4;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.kb-related-item:last-child {
  border-bottom: 0;
}
.kb-related-item b {
  display: block;
  color: var(--ink-2);
  font-size: 13px;
  font-weight: 600;
}
.kb-related-item:hover b {
  color: var(--blue);
}
.kb-related-item span {
  display: block;
  margin-top: 2px;
  color: var(--mute);
  font-size: 11.5px;
  line-height: 1.6;
}
.copy-all {
  padding: 6px 16px;
  border: 1px solid var(--line, #dfe7f2);
  border-radius: 999px;
  background: var(--card, #fff);
  color: var(--blue, #2f6bff);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition:
    background 0.15s ease,
    box-shadow 0.15s ease;
}
.copy-all:hover {
  background: #f2f7ff;
  box-shadow: 0 4px 14px rgba(47, 107, 255, 0.12);
}
.src-jump {
  color: var(--blue, #2f6bff);
  font-size: 11px;
  text-decoration: none;
}
.src-jump:hover {
  text-decoration: underline;
}

@media (max-width: 640px) {
  .kb-article {
    padding: 22px 18px 28px;
  }
  .kb-head h2 {
    font-size: 24px;
  }
  .kb-summary .kb-first {
    font-size: 15px;
  }
  .kb-doc-section {
    padding: 18px 15px 20px;
  }
  .kb-doc-head {
    display: block;
  }
  .kb-doc-tools {
    justify-content: flex-start;
    margin-top: 10px;
  }
  .kb-doc h2 {
    font-size: 17px;
  }
  .kb-doc h2.is-focus {
    margin-left: -6px;
  }
  .kb-doc {
    font-size: 14px;
  }
}
</style>
