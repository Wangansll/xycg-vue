<script setup lang="ts">
/**
 * 模拟面试逻辑组件：不带样式，用 v-slot="{ coach, start, sendAnswer, reset, blocksOf }" 自己拼排版。
 * coach 是 reactive 状态，直接 v-model="coach.role" / coach.answer。
 */
import { reactive } from 'vue'
import { useMockInterview } from '../../composables/useMockInterview'

const props = withDefaults(defineProps<{ defaultRole?: string }>(), {
  defaultRole: '前端开发实习生',
})
const emit = defineEmits<{ finished: [text: string]; error: [message: string] }>()

const coach = useMockInterview(props.defaultRole)
const state = reactive({
  role: coach.role,
  round: coach.round,
  messages: coach.messages,
  started: coach.started,
  finished: coach.finished,
  busy: coach.busy,
  error: coach.error,
  answer: coach.answer,
  answered: coach.answered,
  canSubmit: coach.canSubmit,
  maxQuestions: coach.maxQuestions,
})

async function start(): Promise<boolean> {
  const ok = await coach.start()
  if (!ok && coach.error.value) emit('error', coach.error.value)
  return ok
}

async function sendAnswer(): Promise<boolean> {
  const ok = await coach.sendAnswer()
  if (ok && coach.finished.value) {
    const last = coach.messages.value[coach.messages.value.length - 1]
    emit('finished', last?.text || '')
  } else if (!ok && coach.error.value) {
    emit('error', coach.error.value)
  }
  return ok
}

function reset(): void {
  coach.reset()
}

function abort(): void {
  coach.abort()
}

defineExpose({ state, start, sendAnswer, reset, abort, blocksOf: coach.blocksOf })
</script>

<template>
  <slot
    :coach="state"
    :start="start"
    :send-answer="sendAnswer"
    :reset="reset"
    :abort="abort"
    :blocks-of="coach.blocksOf"
  />
</template>
