<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { ChatImage } from '../../types/xiaoqi'

const props = defineProps<{
  busy: boolean
  image: ChatImage | null
  mode?: 'chat' | 'guide'
}>()

const placeholder = computed(() =>
  props.mode === 'guide' ? '问办事流程，如：请假怎么办理' : '问学校的事，也可以写代码、翻译、看图…',
)
const hint = computed(() =>
  props.mode === 'guide'
    ? 'Enter 发送 · Shift+Enter 换行 · 只查办事指南，不接外部系统'
    : 'Enter 发送 · Shift+Enter 换行 · 多轮上下文 · 联网/图片可开',
)

const emit = defineEmits<{
  send: [text: string]
  stop: []
  attach: [file: File]
  'remove-image': []
}>()

const draft = ref('')
const textarea = ref<HTMLTextAreaElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

function resize(): void {
  const element = textarea.value
  if (!element) return
  element.style.height = 'auto'
  element.style.height = `${Math.min(128, Math.max(46, element.scrollHeight))}px`
}

function submit(): void {
  if (props.busy) {
    emit('stop')
    return
  }
  const text = draft.value.trim()
  if (!text && !props.image) return
  emit('send', draft.value)
  draft.value = ''
  void nextTick(resize)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    if (!props.busy) submit()
  }
}

function onPaste(event: ClipboardEvent): void {
  const items = event.clipboardData?.items || []
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) {
        event.preventDefault()
        emit('attach', file)
        break
      }
    }
  }
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) emit('attach', file)
  input.value = ''
}

function openFile(): void {
  fileInput.value?.click()
}

defineExpose({ openFile })
</script>

<template>
  <div v-if="image" class="xq-attach on">
    <div class="xq-attach-in">
      <img :src="image.thumb" alt="待发送图片" />
      <div>
        <b>{{ image.name || '图片' }}</b>
        <span>{{ image.size ? Math.round(image.size / 1024) + ' KB · ' : '' }}已压缩</span>
      </div>
      <button type="button" title="移除" @click="emit('remove-image')">×</button>
    </div>
  </div>

  <div class="xq-in">
    <textarea
      ref="textarea"
      v-model="draft"
      rows="1"
      :placeholder="placeholder"
      autocomplete="off"
      @input="resize"
      @keydown="onKeydown"
      @paste="onPaste"
    ></textarea>
    <button type="button" :class="{ stop: busy }" @click="submit">{{ busy ? '停止' : '发送' }}</button>
  </div>
  <div class="xq-hint">{{ hint }}</div>
  <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileChange" />
</template>
