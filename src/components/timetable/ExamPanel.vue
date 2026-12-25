<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import {
  examCourseConflicts,
  examDaysUntil,
  normalizeExam,
  persistExams,
  type Course,
  type Exam,
} from '../../lib/timetable'

const props = defineProps<{ courses: Course[]; exams: Exam[] }>()
const emit = defineEmits<{
  (e: 'changed'): void
  (e: 'notify', text: string, kind: 'info' | 'error'): void
}>()

const showForm = ref(false)
const editingId = ref('')

function blankForm() {
  return { title: '', date: '', time: '', endTime: '', room: '', seat: '', note: '' }
}

const form = reactive(blankForm())

const conflictMap = computed(() => {
  const map = new Map<string, Array<{ course: Course; date: string }>>()
  examCourseConflicts(props.exams, props.courses).forEach((hit) => {
    const bucket = map.get(hit.exam.id) ?? []
    bucket.push({ course: hit.course, date: hit.date })
    map.set(hit.exam.id, bucket)
  })
  return map
})

function openAdd(): void {
  Object.assign(form, blankForm())
  editingId.value = ''
  showForm.value = true
}

function openEdit(exam: Exam): void {
  Object.assign(form, {
    title: exam.title,
    date: exam.date,
    time: exam.time,
    endTime: exam.endTime,
    room: exam.room,
    seat: exam.seat,
    note: exam.note,
  })
  editingId.value = exam.id
  showForm.value = true
}

function closeForm(): void {
  showForm.value = false
}

function save(): void {
  const normalized = normalizeExam({ ...form, id: editingId.value || undefined })
  if (!normalized) {
    emit('notify', '请填好科目、日期和有效时间（HH:mm）', 'error')
    return
  }
  const rest = props.exams.filter((item) => item.id !== normalized.id)
  const saved = persistExams([...rest, normalized])
  if (!saved.ok) {
    emit('notify', `本地存储写入失败：${saved.error}`, 'error')
    return
  }
  showForm.value = false
  emit('changed')
  emit('notify', editingId.value ? '考试安排已更新' : '考试安排已加上', 'info')
}

function remove(exam: Exam): void {
  if (!window.confirm(`删掉「${exam.title}」这条考试安排？`)) return
  const saved = persistExams(props.exams.filter((item) => item.id !== exam.id))
  if (!saved.ok) {
    emit('notify', `本地存储写入失败：${saved.error}`, 'error')
    return
  }
  emit('changed')
  emit('notify', '已删除', 'info')
}

function daysLabel(exam: Exam): string {
  const days = examDaysUntil(exam.date)
  if (days < 0) return '已过期'
  if (days === 0) return '今天考'
  return `距考试 ${days} 天`
}

function soon(exam: Exam): boolean {
  const days = examDaysUntil(exam.date)
  return days >= 0 && days <= 7
}
</script>

<template>
  <section class="ex-panel" aria-label="考试安排">
    <div class="ex-head">
      <div>
        <b>考试安排</b>
        <span>本机保存，考前 7 天内高亮提醒</span>
      </div>
      <button class="ex-add" type="button" @click="openAdd">＋ 添加考试</button>
    </div>

    <div v-if="!exams.length" class="ex-empty">
      <b>还没有考试安排</b>
      <span>点「添加考试」记录科目、时间、地点和座位号。</span>
    </div>

    <ul v-else class="ex-list">
      <li v-for="exam in exams" :key="exam.id" class="ex-item" :class="{ soon: soon(exam) }">
        <div class="ex-main">
          <div class="ex-title-row">
            <b class="ex-title">{{ exam.title }}</b>
            <span class="ex-badge" :class="{ hot: soon(exam) }">{{ daysLabel(exam) }}</span>
          </div>
          <div class="ex-meta">
            <span
              >{{ exam.date }} {{ exam.time
              }}<template v-if="exam.endTime"> - {{ exam.endTime }}</template></span
            >
            <span v-if="exam.room"> · {{ exam.room }}</span>
            <span v-if="exam.seat"> · 座位 {{ exam.seat }}</span>
          </div>
          <div v-if="exam.note" class="ex-note">备注：{{ exam.note }}</div>
          <div v-if="conflictMap.get(exam.id)?.length" class="ex-conflict">
            与{{
              conflictMap
                .get(exam.id)!
                .map((hit) => `《${hit.course.n}》`)
                .join('、')
            }}
            上课时间冲突，请核对考场安排
          </div>
        </div>
        <div class="ex-actions">
          <button type="button" @click="openEdit(exam)">改</button>
          <button type="button" class="danger" @click="remove(exam)">删</button>
        </div>
      </li>
    </ul>

    <Teleport to="body">
      <div v-if="showForm" class="ex-mask" @click.self="closeForm">
        <form class="ex-sheet" @submit.prevent="save">
          <div class="ex-sheet-head">
            <div>
              <span class="ex-eyebrow">EXAM</span>
              <h3>{{ editingId ? '改考试安排' : '添加考试' }}</h3>
            </div>
            <button class="ex-close" type="button" aria-label="关闭" @click="closeForm">×</button>
          </div>

          <label class="ex-field">
            <span>科目</span>
            <input v-model="form.title" type="text" placeholder="如 软件工程期末" maxlength="60" />
          </label>

          <div class="ex-form-grid">
            <label class="ex-field">
              <span>日期</span>
              <input v-model="form.date" type="date" />
            </label>
            <label class="ex-field">
              <span>开始时间</span>
              <input v-model="form.time" type="time" />
            </label>
            <label class="ex-field">
              <span>结束时间（可选）</span>
              <input v-model="form.endTime" type="time" />
            </label>
            <label class="ex-field">
              <span>地点</span>
              <input v-model="form.room" type="text" placeholder="如 吉智楼301" maxlength="60" />
            </label>
            <label class="ex-field">
              <span>座位号（可选）</span>
              <input v-model="form.seat" type="text" placeholder="如 12" maxlength="20" />
            </label>
            <label class="ex-field">
              <span>备注（可选）</span>
              <input v-model="form.note" type="text" placeholder="带学生证等" maxlength="120" />
            </label>
          </div>

          <div class="ex-form-actions">
            <button class="ex-btn primary" type="submit">{{ editingId ? '保存修改' : '加进安排' }}</button>
            <button class="ex-btn ghost" type="button" @click="closeForm">取消</button>
          </div>
        </form>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.ex-panel {
  margin-top: 14px;
  padding: 14px;
  border: 1px solid #e7eefa;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 12px 28px -24px rgba(30, 60, 120, 0.35);
}

.ex-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.ex-head b {
  display: block;
  color: #0f1a33;
  font-size: 13px;
}

.ex-head span {
  color: #93a0b4;
  font-size: 10.5px;
}

.ex-add {
  flex: none;
  padding: 7px 12px;
  border-radius: 8px;
  background: linear-gradient(135deg, #2b6fe8, #1b54c4);
  color: #fff;
  font-size: 11.5px;
  font-weight: 700;
}

.ex-empty {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 18px 0;
  text-align: center;
  color: #9aa5b8;
}

.ex-empty b {
  color: #6b7789;
  font-size: 12.5px;
}

.ex-empty span {
  font-size: 11px;
}

.ex-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ex-item {
  display: flex;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid #f2f5fa;
}

.ex-item:last-child {
  border-bottom: 0;
}

.ex-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ex-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ex-title {
  color: #0f1a33;
  font-size: 12.5px;
}

.ex-badge {
  padding: 1px 7px;
  border-radius: 6px;
  background: #edf3fe;
  color: #2b6fe8;
  font-size: 10px;
}

.ex-badge.hot {
  background: #fdecea;
  color: #b54a3c;
  font-weight: 700;
}

.ex-meta {
  color: #7a869c;
  font-size: 11px;
  line-height: 1.5;
}

.ex-note {
  color: #93a0b4;
  font-size: 10.5px;
}

.ex-conflict {
  margin-top: 2px;
  padding: 5px 8px;
  border-radius: 7px;
  background: #fdecea;
  color: #b54a3c;
  font-size: 10.5px;
  line-height: 1.5;
}

.ex-actions {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ex-actions button {
  min-width: 44px;
  padding: 5px 10px;
  border: 1px solid #e3e9f2;
  border-radius: 7px;
  background: #f2f5fa;
  color: #48546b;
  font-size: 11px;
}

.ex-actions button.danger {
  border-color: #f5d4cf;
  background: #fdecea;
  color: #b54a3c;
}

.ex-mask {
  position: fixed;
  inset: 0;
  z-index: 130;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(12, 22, 40, 0.46);
}

.ex-sheet {
  width: min(640px, calc(100vw - 32px));
  max-height: min(86vh, 820px);
  overflow-y: auto;
  padding: 22px;
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 30px 90px -30px rgba(10, 22, 45, 0.55);
}

.ex-sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.ex-eyebrow {
  display: block;
  margin-bottom: 3px;
  color: #93a0b4;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 1.6px;
}

.ex-sheet-head h3 {
  margin: 0;
  color: #0f1a33;
  font-size: 19px;
}

.ex-close {
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  color: #8c98aa;
  font-size: 24px;
  line-height: 28px;
}

.ex-field {
  display: grid;
  gap: 5px;
  margin-bottom: 12px;
}

.ex-field > span {
  color: #6b7789;
  font-size: 11.5px;
}

.ex-field input {
  width: 100%;
  height: 38px;
  padding: 0 10px;
  border: 1px solid #e3e9f2;
  border-radius: 8px;
  outline: 0;
  background: #f8fafd;
  color: #0f1a33;
  font: inherit;
  font-size: 12.5px;
}

.ex-form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 12px;
}

.ex-form-actions {
  display: flex;
  gap: 10px;
  margin-top: 16px;
}

.ex-btn {
  min-height: 38px;
  padding: 0 16px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 700;
}

.ex-btn.primary {
  background: linear-gradient(135deg, #2b6fe8, #1b54c4);
  color: #fff;
}

.ex-btn.ghost {
  border: 1px solid #e3e9f2;
  background: #f2f5fa;
  color: #48546b;
}

@media (max-width: 520px) {
  .ex-form-grid {
    grid-template-columns: 1fr;
  }

  .ex-mask {
    align-items: flex-end;
    padding: 0;
  }

  .ex-sheet {
    width: 100%;
    max-height: 88vh;
    border-radius: 20px 20px 0 0;
    padding: 18px 16px calc(18px + env(safe-area-inset-bottom));
  }
}
</style>
