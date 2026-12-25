<script setup lang="ts">
/**
 * 简历诊断逻辑组件：不带样式，用 v-slot="{ coach, diagnose, clear }" 自己拼排版。
 * coach 是 reactive 状态，直接 v-model="coach.role" / coach.resumeText。
 */
import { reactive } from 'vue'
import { useResumeDiagnosis } from '../../composables/useResumeDiagnosis'

const props = withDefaults(defineProps<{ defaultRole?: string }>(), {
  defaultRole: '前端开发实习生',
})
const emit = defineEmits<{ done: [text: string]; error: [message: string] }>()

const coach = useResumeDiagnosis(props.defaultRole)
const state = reactive({
  role: coach.role,
  resumeText: coach.resumeText,
  result: coach.result,
  error: coach.error,
  busy: coach.busy,
  chars: coach.chars,
  blocks: coach.blocks,
})

async function diagnose(): Promise<boolean> {
  const ok = await coach.diagnose()
  if (ok) emit('done', coach.result.value)
  else if (coach.error.value) emit('error', coach.error.value)
  return ok
}

function clear(): void {
  coach.clear()
}

function abort(): void {
  coach.abort()
}

defineExpose({ state, diagnose, clear, abort })
</script>

<template>
  <slot :coach="state" :diagnose="diagnose" :clear="clear" :abort="abort" />
</template>
