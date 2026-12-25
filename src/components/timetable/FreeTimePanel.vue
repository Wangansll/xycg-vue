<script setup lang="ts">
import { computed } from 'vue'
import { DAYS, freeRanges, todayCol, type Course } from '../../lib/timetable'

const props = defineProps<{ courses: Course[]; week: number }>()

const days = computed(() => freeRanges(props.courses, props.week))
const todayIndex = todayCol()
const todayRanges = computed(() => days.value[todayIndex]?.ranges ?? [])

function rangeText(start: string, end: string): string {
  return `${start}-${end}`
}
</script>

<template>
  <section class="ft-panel" aria-label="可自习时段">
    <div class="ft-head">
      <b>可自习时段</b>
      <span>按本周课表算出的无课区间，供复习安排参考</span>
    </div>

    <div class="ft-today">
      <span class="ft-today-label">今天</span>
      <div class="ft-chips">
        <template v-if="todayRanges.length">
          <span v-for="range in todayRanges" :key="range.start" class="ft-chip">
            {{ rangeText(range.start, range.end) }}
          </span>
        </template>
        <span v-else class="ft-chip off">今天排满了</span>
      </div>
    </div>

    <ul class="ft-week">
      <li v-for="day in days" :key="day.day" :class="{ on: day.day === todayIndex + 1 }">
        <span class="ft-week-day">{{ DAYS[day.day - 1].replace('星期', '周') }}</span>
        <span class="ft-week-ranges">
          <template v-if="day.ranges.length">
            {{ day.ranges.map((range) => rangeText(range.start, range.end)).join('、') }}
          </template>
          <template v-else>全天有课</template>
        </span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.ft-panel {
  margin-top: 14px;
  padding: 14px;
  border: 1px solid #e7eefa;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 12px 28px -24px rgba(30, 60, 120, 0.35);
}

.ft-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 10px;
}

.ft-head b {
  color: #0f1a33;
  font-size: 13px;
}

.ft-head span {
  color: #93a0b4;
  font-size: 10.5px;
}

.ft-today {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 10px;
}

.ft-today-label {
  flex: none;
  padding: 2px 8px;
  border-radius: 6px;
  background: #edf3fe;
  color: #2b6fe8;
  font-size: 11px;
}

.ft-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ft-chip {
  padding: 4px 9px;
  border: 1px solid #b8e6d6;
  border-radius: 7px;
  background: #dbf3ea;
  color: #0c7558;
  font-size: 11px;
}

.ft-chip.off {
  border-color: #f5d4cf;
  background: #fdecea;
  color: #b54a3c;
}

.ft-week {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 14px;
  margin: 0;
  padding: 10px 0 0;
  border-top: 1px solid #f2f5fa;
  list-style: none;
}

.ft-week li {
  display: flex;
  gap: 8px;
  font-size: 11px;
  line-height: 1.5;
}

.ft-week-day {
  flex: none;
  width: 34px;
  color: #6b7789;
}

.ft-week-ranges {
  min-width: 0;
  color: #48546b;
  overflow-wrap: anywhere;
}

.ft-week li.on .ft-week-day {
  color: #1b54c4;
  font-weight: 700;
}

@media (max-width: 520px) {
  .ft-week {
    grid-template-columns: 1fr;
  }
}
</style>
