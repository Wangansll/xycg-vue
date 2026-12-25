<script setup lang="ts">
import type { Course } from '../../lib/timetable'

defineProps<{ conflicts: Course[] }>()
</script>

<template>
  <div v-if="conflicts.length" class="ch-warn" role="alert">
    <b>时间冲突</b>
    <span>
      与{{ conflicts.map((item) => `《${item.n}》`).join('、') }} 的上课周次 /
      节次重叠，仍可保存，但建议调整。
    </span>
  </div>
</template>

<style scoped>
.ch-warn {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 2px 0 12px;
  padding: 10px 12px;
  border: 1px solid #f5d4cf;
  border-radius: 9px;
  background: #fdecea;
  color: #b54a3c;
}

.ch-warn b {
  font-size: 12px;
}

.ch-warn span {
  font-size: 11px;
  line-height: 1.6;
}
</style>
