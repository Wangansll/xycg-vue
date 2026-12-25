<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { ChatSession } from '../../types/xiaoqi'

const props = defineProps<{
  sessions: ChatSession[]
  currentSessionId: string
  kbCount: number | null
  docCount: number | null
  modelName: string
  mode: 'chat' | 'guide'
}>()

const emit = defineEmits<{
  'new-chat': []
  'open-session': [id: string]
  'delete-session': [id: string]
  'rename-session': [id: string, title: string]
  'export-session': [id: string]
  ask: [text: string]
}>()

const editingId = ref('')
const editingText = ref('')
const titleInput = ref<HTMLInputElement | null>(null)
const keyword = ref('')

const filteredSessions = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  if (!query) return props.sessions
  return props.sessions.filter((session) =>
    String(session.title || '')
      .toLowerCase()
      .includes(query),
  )
})

function startRename(session: ChatSession): void {
  editingId.value = session.id
  editingText.value = session.title || ''
  void nextTick(() => titleInput.value?.select())
}

function commitRename(session: ChatSession): void {
  if (editingId.value !== session.id) return
  emit('rename-session', session.id, editingText.value)
  editingId.value = ''
}

function cancelRename(): void {
  editingId.value = ''
}

const chatPrompts = [
  '咱学校有几个学院',
  '图书馆怎么借书',
  '三食堂有什么好吃的',
  '教务系统在哪进',
  '东盟有几个国家',
  '吉利校招在哪投',
]

const guidePrompts = ['请假怎么办理', '补考与缓考怎么申请', '重修怎么报名', '成绩单与在读证明怎么开']

const prompts = computed(() => (props.mode === 'guide' ? guidePrompts : chatPrompts))

function when(timestamp: number): string {
  const date = new Date(timestamp || Date.now())
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  if (date.toDateString() === now.toDateString()) return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return `${date.getMonth() + 1}/${date.getDate()}`
}
</script>

<template>
  <aside class="xq-side">
    <div class="xq-idcard">
      <div class="xq-stage">
        <span class="xq-halo"></span><img src="/img/brand/xiaoqi.png?v=4" alt="小栖" />
      </div>
      <span class="xq-badge">{{ mode === 'guide' ? 'XIAOQI · 办事' : 'XIAOQI · 学姐' }}</span>
      <h1>{{ mode === 'guide' ? '小栖办事' : '小栖' }}</h1>
      <p v-if="mode === 'guide'">只查校内办事指南：流程、材料、地点、截止时间，没写就说没写。</p>
      <p v-else>在这所学校待了几年。学校的事先翻收录，找不到就直说；闲话也能接两句。</p>
      <div class="xq-facts">
        <span v-if="mode === 'guide'">指南 {{ docCount ?? '—' }} 条</span>
        <span v-else>校情 {{ kbCount ?? '—' }} 条</span><span>{{ modelName }}</span>
      </div>
    </div>

    <div class="xq-prompts">
      <div class="xq-label">{{ mode === 'guide' ? '要办什么' : '今天想问' }}</div>
      <div class="xq-chips" :class="{ 'xq-chips-guide': mode === 'guide' }">
        <button
          v-for="question in prompts"
          :key="question"
          type="button"
          class="xq-chip"
          @click="emit('ask', question)"
        >
          {{ question }}
        </button>
      </div>
    </div>

    <div class="xq-recent">
      <div class="xq-recent-h">
        <b>最近聊过</b>
        <button type="button" @click="emit('new-chat')">新对话</button>
      </div>
      <input
        v-model="keyword"
        class="xq-recent-search"
        type="search"
        placeholder="搜会话"
        aria-label="搜索会话"
      />
      <div v-if="!sessions.length" class="xq-recent-empty">还没有对话</div>
      <div v-else-if="!filteredSessions.length" class="xq-recent-empty">没有匹配的会话</div>
      <div v-else class="xq-recent-list">
        <div
          v-for="session in filteredSessions"
          :key="session.id"
          class="xq-recent-item"
          :class="{ on: session.id === currentSessionId }"
        >
          <input
            v-if="editingId === session.id"
            ref="titleInput"
            v-model="editingText"
            class="xq-recent-edit"
            maxlength="40"
            aria-label="重命名会话"
            @keydown.enter.prevent="commitRename(session)"
            @keydown.esc.prevent="cancelRename"
            @blur="commitRename(session)"
            @click.stop
          />
          <button
            v-else
            type="button"
            class="xq-recent-open"
            title="单击打开 · 双击重命名"
            @click="emit('open-session', session.id)"
            @dblclick.prevent="startRename(session)"
          >
            <b>{{ session.title || '对话' }}</b>
            <span>{{ when(session.ts) }}</span>
          </button>
          <button
            type="button"
            class="xq-recent-export"
            title="导出为 Markdown"
            @click.stop="emit('export-session', session.id)"
          >
            导出
          </button>
          <button
            type="button"
            class="xq-recent-del"
            title="删除"
            @click.stop="emit('delete-session', session.id)"
          >
            ×
          </button>
        </div>
      </div>
    </div>

    <div class="xq-note">
      <b>AI 生成</b> · 服务端 DeepSeek；校园事实以出处为准。<br />
      提示：双击会话名可重命名，悬停会话行可导出 Markdown。
    </div>
  </aside>
</template>

<style scoped>
.xq-chips.xq-chips-guide {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  overflow: visible;
}
.xq-chips-guide .xq-chip {
  white-space: normal;
  text-align: left;
}

.xq-recent-search {
  width: 100%;
  box-sizing: border-box;
  font: inherit;
  font-size: 13px;
  color: #f4ede0;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 6px;
  padding: 5px 9px;
  margin-bottom: 6px;
  outline: none;
}

.xq-recent-search::placeholder {
  color: rgba(244, 237, 224, 0.4);
}

.xq-recent-search:focus {
  border-color: #e7b27b;
}

.xq-recent-item {
  display: flex;
  align-items: center;
}

.xq-recent-open {
  flex: 1;
  min-width: 0;
}

.xq-recent-export {
  flex: none;
  border: none;
  background: none;
  color: rgba(255, 255, 255, 0.42);
  font-size: 11px;
  line-height: 1;
  padding: 4px 5px;
  border-radius: 5px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.xq-recent-item:hover .xq-recent-export,
.xq-recent-export:focus-visible {
  opacity: 1;
}

.xq-recent-export:hover {
  color: #f2c49b;
  background: rgba(196, 104, 28, 0.18);
}

.xq-recent-edit {
  flex: 1;
  min-width: 0;
  font: inherit;
  font-size: 13px;
  color: #f4ede0;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.28);
  border-radius: 5px;
  padding: 3px 8px;
  outline: none;
}

.xq-recent-edit:focus {
  border-color: #e7b27b;
}
</style>
