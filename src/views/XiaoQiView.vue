<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useDetailStore } from '../stores/detail'
import { useXiaoqiStore } from '../stores/xiaoqi'
import XiaoqiSidebar from '../components/xiaoqi/XiaoqiSidebar.vue'
import XiaoqiWelcome from '../components/xiaoqi/XiaoqiWelcome.vue'
import XiaoqiMessage from '../components/xiaoqi/XiaoqiMessage.vue'
import XiaoqiComposer from '../components/xiaoqi/XiaoqiComposer.vue'
import type { ChatMessage } from '../types/xiaoqi'

const route = useRoute()
const chat = useXiaoqiStore()
const detail = useDetailStore()
const body = ref<HTMLElement | null>(null)
const composer = ref<InstanceType<typeof XiaoqiComposer> | null>(null)
const stick = ref(true)

function scrollToBottom(): void {
  void nextTick(() => {
    const element = body.value
    if (element && stick.value) element.scrollTop = element.scrollHeight
  })
}

function onScroll(): void {
  const element = body.value
  if (!element) return
  stick.value = element.scrollHeight - element.scrollTop - element.clientHeight < 100
}

function sendMessage(text: string): void {
  void chat.send(text)
}

function changeModel(event: Event): void {
  chat.setModel((event.target as HTMLSelectElement).value)
}

function copy(message: ChatMessage): void {
  void chat.copyMessage(message)
}

function regenerate(index: number): void {
  void chat.regenerate(index)
}

function openFile(): void {
  composer.value?.openFile()
}

function exportSession(id: string): void {
  chat.exportSession(id)
}

// 只盯「条数 + 末条文本」：新消息入列和流式/打字机追加都发生在末条，
// 不必每个 tick 把全部历史消息文本拼一次大字符串再比较。
watch(() => [chat.messages.length, chat.messages[chat.messages.length - 1]?.text], scrollToBottom)
watch(
  () => route.query.mode,
  (value) => chat.setMode(value === 'guide' ? 'guide' : 'chat'),
  { immediate: true },
)

onMounted(async () => {
  await chat.init()
  const seed = String(route.params.param || '').trim()
  if (seed) await chat.send(seed)
})

onBeforeUnmount(() => {
  chat.stop()
})
</script>

<template>
  <div class="xq-app">
    <XiaoqiSidebar
      :sessions="chat.sessions"
      :current-session-id="chat.currentSessionId"
      :kb-count="chat.kbCount"
      :doc-count="chat.guideCount"
      :model-name="chat.modelName"
      :mode="chat.mode"
      @new-chat="chat.newChat()"
      @open-session="chat.loadSession"
      @delete-session="chat.deleteSession"
      @rename-session="chat.renameSession"
      @export-session="exportSession"
      @ask="sendMessage"
    />

    <section class="xq-chat">
      <div class="xq-ch">
        <div class="xq-ava"><img src="/img/brand/xiaoqi-head.png?v=4" alt="小栖" /></div>
        <div class="xq-ch-tx">
          <b>{{ chat.mode === 'guide' ? '小栖办事' : '小栖' }} <span class="st">● 在线</span></b>
          <em>{{ chat.statusText }}</em>
        </div>
        <div class="xq-ch-r">
          <select
            class="xq-select"
            aria-label="选择模型"
            :value="chat.model"
            :disabled="chat.busy"
            @change="changeModel"
          >
            <option v-for="item in chat.models" :key="item.id" :value="item.id" :disabled="item.disabled">
              {{ item.name }}{{ item.local ? ' · 离线' : '' }}
            </option>
          </select>
          <span class="xq-mode">{{ chat.mode === 'guide' ? 'AI 办事' : 'AI 生成' }}</span>
        </div>
      </div>

      <div v-if="chat.connectionError" class="xq-conn">
        <span>{{ chat.connectionError }}</span>
        <button type="button" @click="chat.retryConnection()">重试</button>
      </div>

      <div class="xq-bar">
        <button
          v-if="chat.mode === 'chat'"
          type="button"
          class="xq-tool"
          :class="{ on: chat.web }"
          :aria-pressed="chat.web"
          :disabled="chat.busy"
          @click="chat.toggleWeb()"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3C9 6.5 9 17.5 12 21" />
          </svg>
          <span>联网</span>
        </button>
        <button
          v-if="chat.mode === 'chat'"
          type="button"
          class="xq-tool"
          :disabled="chat.busy"
          @click="openFile"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <circle cx="8.5" cy="9.5" r="1.5" />
            <path d="m21 15-5-5L5 21" />
          </svg>
          <span>图片</span>
        </button>
        <span class="xq-provider">{{ chat.providerLabel }}</span>
        <button type="button" class="xq-tool xq-new" @click="chat.newChat()">＋ 新对话</button>
      </div>

      <div ref="body" class="xq-body" :class="{ 'xq-empty': !chat.messages.length }" @scroll="onScroll">
        <XiaoqiWelcome
          v-if="!chat.messages.length"
          :kb-count="chat.kbCount"
          :doc-count="chat.guideCount"
          :mode="chat.mode"
          @ask="sendMessage"
        />
        <XiaoqiMessage
          v-for="(message, index) in chat.messages"
          :key="message.id"
          :message="message"
          :index="index"
          @open-kb="detail.openKb"
          @copy="copy"
          @regenerate="regenerate"
          @ask="sendMessage"
        />
      </div>

      <XiaoqiComposer
        ref="composer"
        :busy="chat.busy"
        :image="chat.image"
        :mode="chat.mode"
        @send="sendMessage"
        @stop="chat.stop()"
        @attach="chat.attachFile"
        @remove-image="chat.removeImage()"
      />
    </section>
  </div>
</template>
