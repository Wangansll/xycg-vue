<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { nextLesson, type Course, type NextLesson } from '../../lib/timetable'

const props = defineProps<{ courses: Course[] }>()

const now = ref(new Date())
let timer: number | null = null

const next = computed<NextLesson | null>(() => nextLesson(props.courses, now.value))

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`
}

onMounted(() => {
  timer = window.setInterval(() => {
    now.value = new Date()
  }, 30000)
})

onUnmounted(() => {
  if (timer) window.clearInterval(timer)
})
</script>

<template>
  <div v-if="next" class="nc-bar" :class="`is-${next.status}`">
    <span class="nc-ic" aria-hidden="true">{{ next.status === 'ongoing' ? '●' : '◷' }}</span>
    <div class="nc-body">
      <template v-if="next.status === 'ongoing'">
        <b>正在上课：{{ next.course.n }}</b>
        <span>
          还剩 {{ formatMinutes(next.minutes) }} 下课<template v-if="next.course.r">
            · {{ next.course.r }}</template
          >
        </span>
      </template>
      <template v-else-if="next.status === 'upcoming'">
        <b>下一节：{{ next.course.n }}</b>
        <span>
          还有 {{ formatMinutes(next.minutes) }} 上课<template v-if="next.course.r">
            · {{ next.course.r }}</template
          >
        </span>
      </template>
      <template v-else>
        <b>今天没课了，下一节在{{ next.dayLabel }}</b>
        <span>
          {{ next.course.n }}<template v-if="next.course.r"> · {{ next.course.r }}</template>
        </span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.nc-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  padding: 11px 14px;
  border: 1px solid #d8e5fb;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 6px 18px rgba(30, 60, 120, 0.05);
}

.nc-ic {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  background: #edf3fe;
  color: #2b6fe8;
  font-size: 15px;
}

.nc-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.nc-body b {
  color: #0f1a33;
  font-size: 13px;
  line-height: 1.4;
}

.nc-body span {
  color: #7a869c;
  font-size: 11px;
  line-height: 1.4;
}

.nc-bar.is-ongoing {
  border-color: #f6c6cc;
  background: #fdf3f4;
}

.nc-bar.is-ongoing .nc-ic {
  background: #fbdde0;
  color: #a33144;
}
</style>
