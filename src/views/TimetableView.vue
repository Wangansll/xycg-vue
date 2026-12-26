<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useUserStore } from '../stores/user'
import { useUiStore } from '../stores/ui'
import {
  B_ALL,
  BUILDINGS,
  DAYS,
  SLOTS,
  coalesceSameSlots,
  colorOf,
  conflictCourseIds,
  currentTeachingWeek,
  exportCSV,
  findConflictsFor,
  joinRoom,
  layout,
  loadExams,
  normalizeCourse,
  parseJsonLines,
  parseText,
  parseTimetableRows,
  parseWeeks,
  prepareImportedCourses,
  range,
  splitRoom,
  todayCol,
  weeksText,
  type Course,
  type Exam,
  type LaidCourse,
} from '../lib/timetable'
import { buildIcs, downloadIcs } from '../lib/ics'
import { personalScopeId } from '../lib/personalScope'
import {
  extractTimetableFile,
  importTimetableFile,
  recognizeTimetableImage,
  structureTimetableText,
} from '../api/timetable'
import { prepareTimetableImage, readTextTimetableFile } from '../lib/timetableImport'
import NextClassBar from '../components/timetable/NextClassBar.vue'
import FreeTimePanel from '../components/timetable/FreeTimePanel.vue'
import ExamPanel from '../components/timetable/ExamPanel.vue'
import ConflictHint from '../components/timetable/ConflictHint.vue'

type SourceMode = 'text' | 'file'

interface ImportResult {
  list: Course[]
  bad: string[]
}

interface CourseForm {
  id: string
  n: string
  t: string
  bi: number
  room: string
  day: number
  s: number
  span: number
  wtxt: string
}

const user = useUserStore()
const ui = useUiStore()

let viewEpoch = 0
const lessons = ref<Course[]>(user.timetable.list.slice())
const week = ref(user.timetable.week || currentTeachingWeek())
const exams = ref<Exam[]>(loadExams())
const weekList = range(1, 30)
const todayIndex = todayCol()

const showForm = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)
const form = reactive<CourseForm>(blankForm(todayIndex + 1, 1))

const showImport = ref(false)
const mode = ref<SourceMode>('text')
const importText = ref('')
const preview = ref<Course[]>([])
const previewBad = ref(0)
const parsed = ref(false)
const importTip = ref('')
const importBusy = ref(false)
const ocrBusy = ref(false)
const ocrTip = ref('')
const importFileInput = ref<HTMLInputElement | null>(null)
const ocrInput = ref<HTMLInputElement | null>(null)

function resetTimetableDrafts(): void {
  showForm.value = false
  Object.assign(form, blankForm(todayIndex + 1, 1))
  showImport.value = false
  importText.value = ''
  preview.value = []
  previewBad.value = 0
  parsed.value = false
  importTip.value = ''
  importBusy.value = false
  ocrBusy.value = false
  ocrTip.value = ''
}

// 账号作用域切换或云端回灌/清空都会改 user.timetable：必须重载课表并作废旧草稿，不能沿用旧账号副本。
watch(
  [personalScopeId, () => user.timetable],
  () => {
    viewEpoch += 1
    lessons.value = user.timetable.list.slice()
    week.value = user.timetable.week || currentTeachingWeek()
    exams.value = loadExams()
    resetTimetableDrafts()
  },
  { deep: true },
)

onMounted(() => document.body.classList.add('timetable-page'))
onUnmounted(() => document.body.classList.remove('timetable-page'))

const active = computed(() => layout(lessons.value, week.value))
const activeCount = computed(() => active.value.length)
const todayCount = computed(() => active.value.filter((course) => course.col === todayIndex).length)
const cells = computed(() =>
  Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: 7 }, (_, col) => ({
      key: `${row + 1}-${col + 1}`,
      day: col + 1,
      s: row + 1,
      row,
      col,
    })),
  ).flat(),
)

const conflictIds = computed(() => conflictCourseIds(lessons.value))

const formDraft = computed<Course | null>(() => {
  const weeks = parseWeeks(form.wtxt)
  return normalizeCourse({
    id: form.id || undefined,
    n: form.n,
    t: form.t,
    r: joinRoom(form.bi, form.room),
    day: form.day,
    s: form.s,
    span: form.span,
    w: weeks.length ? weeks : range(1, 16),
  })
})

const formConflicts = computed<Course[]>(() =>
  formDraft.value ? findConflictsFor(lessons.value, formDraft.value, formDraft.value.id) : [],
)

function blankForm(day: number, s: number): CourseForm {
  return {
    id: '',
    n: '',
    t: '',
    bi: Math.min(BUILDINGS.length - 1, 2),
    room: '',
    day,
    s,
    span: 1,
    wtxt: '1-16',
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试'
}

function persist(): void {
  try {
    user.setTimetable({ list: lessons.value, week: week.value })
    lessons.value = user.timetable.list.slice()
  } catch (error) {
    ui.showToast(`本地存储写入失败：${errorText(error)}`)
  }
}

function setWeek(next: number): void {
  week.value = Math.max(1, Math.min(30, Number(next) || 1))
  persist()
}

function onWeekSelect(event: Event): void {
  setWeek(Number((event.target as HTMLSelectElement).value))
}

function loadWeek(delta: number): void {
  setWeek(week.value + delta)
}

function openFormAt(day: number, s: number): void {
  Object.assign(form, blankForm(day, s))
  showForm.value = true
  void nextTick(() => nameInput.value?.focus())
}

function openAdd(): void {
  openFormAt(todayIndex + 1, 1)
}

function editCourse(course: LaidCourse): void {
  const room = splitRoom(course.r)
  Object.assign(form, {
    id: course.id,
    n: course.n,
    t: course.t,
    bi: room.bi,
    room: room.room,
    day: course.day,
    s: course.s,
    span: course.baseSpan,
    wtxt: weeksText(course.w).replace(/^第/, '').replace(/周$/, ''),
  })
  showForm.value = true
}

function closeForm(): void {
  showForm.value = false
}

function onBuildingChange(): void {
  if (form.bi < BUILDINGS.length) form.room = ''
}

function saveForm(): void {
  const name = form.n.trim()
  if (!name) {
    ui.showToast('先写课程名')
    return
  }
  if (form.bi < BUILDINGS.length && form.room.trim() && !/^\d{2,5}$/.test(form.room.trim())) {
    ui.showToast('房间号填数字，如 103')
    return
  }
  const weeks = parseWeeks(form.wtxt)
  const item = normalizeCourse({
    id: form.id || undefined,
    n: name,
    t: form.t,
    r: joinRoom(form.bi, form.room),
    day: form.day,
    s: form.s,
    span: form.span,
    w: weeks.length ? weeks : range(1, 16),
  })
  if (!item) {
    ui.showToast('这门课没存进去，请检查课程名')
    return
  }
  const list = lessons.value.filter((course) => course.id !== item.id)
  const existed = lessons.value.some((course) => course.id === item.id)
  list.push(item)
  lessons.value = coalesceSameSlots(list)
  if (!lessons.value.some((course) => course.w.includes(week.value))) {
    const firstWeek = lessons.value.flatMap((course) => course.w).sort((a, b) => a - b)[0]
    if (firstWeek) week.value = firstWeek
  }
  persist()
  showForm.value = false
  ui.showToast(existed ? '改好了' : '加上了')
}

function deleteCourse(): void {
  if (!form.id) return
  if (!window.confirm('删掉这门课？只删这台设备上的这一条。')) return
  lessons.value = lessons.value.filter((course) => course.id !== form.id)
  persist()
  showForm.value = false
  ui.showToast('删掉了')
}

function clearAll(): void {
  if (!lessons.value.length) {
    ui.showToast('课表已经是空的')
    return
  }
  if (!window.confirm('清空这台设备上的整份课表？')) return
  lessons.value = []
  importText.value = ''
  persist()
  ui.showToast('已清空，可以重新添加或导入')
}

function blockStyle(course: LaidCourse): Record<string, string> {
  return {
    left: `calc(${(course.col * 100) / 7}% + 4px)`,
    top: `calc(${course.row} * var(--t2-row-h) + 4px)`,
    width: `calc(${100 / 7}% - 8px)`,
    height: 'calc(var(--t2-row-h) - 8px)',
  }
}

function blockClass(course: Course): string {
  return `t2-block c-${course.c}${conflictIds.value.has(course.id) ? ' is-conflict' : ''}`
}

function formatCourseLine(course: Course): string {
  return [
    `星期${DAYS[course.day - 1]}`,
    `第${course.s}大节`,
    course.n,
    course.r || '',
    course.t || '',
    weeksText(course.w),
  ].join('|')
}

function openImport(): void {
  showImport.value = true
  mode.value = 'text'
  importTip.value = ''
  parsed.value = false
  preview.value = []
  previewBad.value = 0
}

function closeImport(): void {
  showImport.value = false
}

function parseSource(text: string): ImportResult {
  const raw = String(text || '').trim()
  if (!raw) return { list: [], bad: [] }
  const json = parseJsonLines(raw)
  if (json.list.length) return json
  const pipe = parseTimetableRows(raw)
  if (pipe.length) return { list: pipe, bad: [] }
  return parseText(raw)
}

/** 导入预览也统一按 1-16 周显示，确认时整份覆盖旧课表。 */
function decorate(rows: Course[]): Course[] {
  return prepareImportedCourses(rows).map((course) => ({ ...course, c: colorOf(course.n) }))
}

function doParse(): void {
  if (!importText.value.trim()) {
    ui.showToast('先粘一段课表文本')
    return
  }
  const result = parseSource(importText.value)
  preview.value = decorate(result.list)
  previewBad.value = result.bad.length
  parsed.value = true
  importTip.value = result.list.length
    ? `认出 ${result.list.length} 门${result.bad.length ? `，另有 ${result.bad.length} 行没认出来` : ''}，确认后覆盖整张课表，按第 1-16 周显示`
    : '这一行都没认出来，检查是否带「星期」和「小节 / 第几大节」'
  if (!result.list.length) ui.showToast('没有识别到课程')
}

function confirmImport(): void {
  const incoming = preview.value
  if (!incoming.length) {
    ui.showToast('没有可导入的课')
    return
  }
  // 默认覆盖：旧课表整份换掉，不再和旧记录合并；导入课统一按 1-16 周显示。
  const list = prepareImportedCourses(incoming)
  lessons.value = list
  week.value = Math.max(1, Math.min(16, week.value))
  persist()
  showImport.value = false
  ui.showToast(`已覆盖导入 ${list.length} 门，按第1-16周显示`)
}

async function pasteClipboard(): Promise<void> {
  const epoch = viewEpoch
  try {
    const text = await navigator.clipboard.readText()
    if (epoch !== viewEpoch) return
    if (!text.trim()) {
      ui.showToast('剪贴板是空的')
      return
    }
    importText.value = text
    parsed.value = false
    ui.showToast(`已粘贴 ${text.length} 字`)
  } catch {
    ui.showToast('浏览器不允许读剪贴板，请手动粘贴')
  }
}

function pickImage(): void {
  if (ocrBusy.value) return
  ocrInput.value?.click()
}

async function processImageFile(file: File): Promise<void> {
  const epoch = viewEpoch
  ocrBusy.value = true
  ocrTip.value = '正在读取并压缩图片…'
  try {
    const prepared = await prepareTimetableImage(file)
    if (epoch !== viewEpoch) return
    ocrTip.value = '正在识别图片里的课程…'
    const raw = await recognizeTimetableImage(prepared.dataUrl)
    if (epoch !== viewEpoch) return
    const result = parseSource(raw)
    const rows = decorate(result.list)
    if (!rows.length) {
      ocrTip.value = '这张图没读出课程，换一张更清晰的截图，或改用「导入」粘文本'
      ui.showToast('没有识别到课程')
      return
    }
    importText.value = raw
    preview.value = rows
    previewBad.value = result.bad.length
    parsed.value = true
    showImport.value = true
    mode.value = 'text'
    importTip.value = `识别到 ${rows.length} 门，确认后覆盖整张课表，按第 1-16 周显示`
    ocrTip.value = ''
  } catch (error) {
    if (epoch !== viewEpoch) return
    ocrTip.value = errorText(error)
    ui.showToast(errorText(error))
  } finally {
    if (epoch === viewEpoch) ocrBusy.value = false
  }
}

async function onOcrChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) await processImageFile(file)
}

async function importFile(file: File): Promise<void> {
  const epoch = viewEpoch
  importBusy.value = true
  importTip.value = `正在解析 ${file.name || '文件'}…`
  preview.value = []
  previewBad.value = 0
  parsed.value = false
  const ext = file.name.split('.').pop()?.toLowerCase() || ''
  try {
    if (file.type.startsWith('image/')) {
      showImport.value = false
      await processImageFile(file)
      return
    }
    let result: ImportResult
    if (ext === 'pdf' || ext === 'docx') {
      if (file.size > 4 * 1024 * 1024) throw new Error('PDF / DOCX 请压到 4MB 以内')
      let content = await extractTimetableFile(file)
      if (epoch !== viewEpoch) return
      result = parseSource(content)
      if (!result.list.length) {
        importTip.value = '文字顺序有点乱，正在整理课程…'
        const structured = await structureTimetableText(content)
        if (epoch !== viewEpoch) return
        content = structured
        result = parseSource(structured)
      }
      importText.value = content
    } else if (['txt', 'md', 'json'].includes(ext)) {
      const content = await readTextTimetableFile(file)
      if (epoch !== viewEpoch) return
      importText.value = content
      result = parseSource(content)
    } else if (['csv', 'xlsx', 'xls', 'ics'].includes(ext)) {
      if (file.size > 8 * 1024 * 1024) throw new Error('文件超过 8MB')
      const response = await importTimetableFile(file)
      if (epoch !== viewEpoch) return
      result = {
        list: response.list.map(normalizeCourse).filter((course): course is Course => Boolean(course)),
        bad: response.bad.map((item) => String(item)),
      }
      importText.value = result.list.map(formatCourseLine).join('\n')
    } else {
      throw new Error('支持 CSV / XLSX / XLS / ICS / TXT / PDF / DOCX')
    }
    const rows = decorate(result.list)
    if (epoch !== viewEpoch) return
    preview.value = rows
    previewBad.value = result.bad.length
    parsed.value = true
    importTip.value = rows.length
      ? `文件解析到 ${rows.length} 门${result.bad.length ? `，另有 ${result.bad.length} 行没认出来` : ''}，确认后覆盖整张课表，按第 1-16 周显示`
      : '文件里没有识别到课程，检查表头，或改用「识别」截图'
    if (!rows.length) ui.showToast('没有识别到课程')
  } catch (error) {
    if (epoch !== viewEpoch) return
    importTip.value = errorText(error)
    ui.showToast(errorText(error))
  } finally {
    if (epoch === viewEpoch) importBusy.value = false
  }
}

function chooseImportFile(): void {
  if (importBusy.value) return
  importFileInput.value?.click()
}

async function onImportFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) await importFile(file)
}

function exportCsv(): void {
  if (!lessons.value.length) {
    ui.showToast('课表是空的')
    return
  }
  exportCSV(lessons.value)
  ui.showToast(`已导出 ${lessons.value.length} 门课的 CSV`)
}

function exportIcs(): void {
  const content = buildIcs(lessons.value, exams.value)
  if (!content) {
    ui.showToast('没有可导出的课程或考试')
    return
  }
  const ok = downloadIcs(content)
  if (!ok) {
    ui.showToast('导出失败，请重试')
    return
  }
  ui.showToast('已导出 .ics，可导入日历')
}

function onExamsChanged(): void {
  exams.value = loadExams()
}

function onNotify(text: string, _kind: 'info' | 'error'): void {
  ui.showToast(text)
}

function selectSource(next: SourceMode): void {
  mode.value = next
}
</script>

<template>
  <section class="t2-page">
    <div class="container t2-shell">
      <h1 class="t2-sr">课表</h1>

      <div class="t2-topbar">
        <div class="t2-week">
          <button class="t2-week-btn" type="button" aria-label="上一周" @click="loadWeek(-1)">‹</button>
          <label class="t2-week-pick">
            <span>第 {{ week }} 周</span>
            <select :value="week" aria-label="选择周次" @change="onWeekSelect">
              <option v-for="item in weekList" :key="item" :value="item">第 {{ item }} 周</option>
            </select>
          </label>
          <button class="t2-week-btn" type="button" aria-label="下一周" @click="loadWeek(1)">›</button>
        </div>
        <div class="t2-stats">
          <b>{{ lessons.length }}</b> 门 <i>·</i> {{ activeCount }} 节 <i>·</i> 今 {{ todayCount }} 节
        </div>
      </div>

      <div class="t2-classbar">
        <span class="t2-class-label">当前课表</span>
        <b>{{ user.profile.klass || '本机课表' }}</b>
        <span class="t2-class-hint">在「我的」里填班级 · 未登录只存本机，登录后随账号同步</span>
      </div>

      <NextClassBar :courses="lessons" />

      <div class="t2-source">
        <span class="t2-source-badge">!</span>
        <div>
          <b>课程由同学自行录入，未接校方教务接口</b>
          <p>无法实时更新，请留意课程与调课变化，以教务系统通知为准。</p>
        </div>
      </div>

      <div class="t2-ops" aria-label="课表录入方式">
        <button class="t2-op" type="button" @click="openAdd">
          <span class="t2-op-ic">＋</span>
          <b>添加</b>
          <small>点格子填</small>
        </button>
        <button class="t2-op" type="button" @click="openImport">
          <span class="t2-op-ic">⇩</span>
          <b>导入</b>
          <small>文本 / 文件</small>
        </button>
        <button class="t2-op" type="button" :disabled="ocrBusy" @click="pickImage">
          <span class="t2-op-ic">▣</span>
          <b>识别</b>
          <small>{{ ocrBusy ? '读图中' : '课表截图' }}</small>
        </button>
        <button class="t2-op" type="button" @click="openFormAt(todayIndex + 1, 1)">
          <span class="t2-op-ic">⌨</span>
          <b>手动输入</b>
          <small>一条条敲</small>
        </button>
      </div>

      <div v-if="ocrTip" class="t2-tip">{{ ocrTip }}</div>

      <input ref="ocrInput" class="t2-hidden" type="file" accept="image/*" @change="onOcrChange" />

      <div class="t2-board">
        <div class="t2-scroll">
          <div class="t2-grid">
            <div class="t2-head">
              <div class="t2-corner">周 / 节次</div>
              <div
                v-for="(day, index) in DAYS"
                :key="day"
                class="t2-day"
                :class="{ on: index === todayIndex }"
              >
                {{ day }}
              </div>
            </div>

            <div class="t2-body">
              <div class="t2-slots">
                <div v-for="slot in SLOTS" :key="slot.k" class="t2-slot">
                  <b>{{ slot.n }}</b>
                  <span>({{ slot.sg }})</span>
                  <em>{{ slot.time }}</em>
                </div>
              </div>

              <div class="t2-canvas">
                <button
                  v-for="cell in cells"
                  :key="cell.key"
                  class="t2-cell"
                  type="button"
                  :style="{
                    left: `${(cell.col * 100) / 7}%`,
                    top: `calc(${cell.row} * var(--t2-row-h))`,
                  }"
                  :aria-label="`${DAYS[cell.day - 1]}第${cell.s}大节，添加课程`"
                  @click="openFormAt(cell.day, cell.s)"
                ></button>

                <button
                  v-for="course in active"
                  :key="`${course.id}-${course.row}`"
                  type="button"
                  :class="blockClass(course)"
                  :style="blockStyle(course)"
                  :title="`${course.n} · ${course.t || '教师未填'} · ${course.r || '地点未填'} · ${course.wTxt}`"
                  @click.stop="editCourse(course)"
                >
                  <b class="t2-block-n">{{ course.n }}</b>
                  <span v-if="course.t" class="t2-block-t">教师：{{ course.t }}</span>
                  <span class="t2-block-m">
                    {{ course.sectionsText }}<template v-if="course.r"> · {{ course.r }}</template>
                  </span>
                  <span class="t2-block-m">{{ course.wTxt }}</span>
                </button>

                <div v-if="!active.length" class="t2-empty">
                  <b>这一周还没有课</b>
                  <span>点任意格子添加，或用上方「导入」「识别」。</span>
                </div>
              </div>
            </div>

            <div class="t2-remark">
              <span>备注</span>
              <div></div>
            </div>
          </div>
        </div>
      </div>

      <FreeTimePanel :courses="lessons" :week="week" />

      <ExamPanel :courses="lessons" :exams="exams" @changed="onExamsChanged" @notify="onNotify" />

      <div class="t2-foot">
        <p>
          <span class="t2-swipe">表格可左右滑；</span
          >点课块可改或删；未登录时课表只存本机，登录后随账号自动云同步；清缓存前请确认已登录同步。课程均为自定义，未接校方接口，请以教务通知为准。
        </p>
        <div class="t2-foot-actions">
          <button class="t2-link" type="button" @click="exportCsv">导出 CSV</button>
          <button class="t2-link" type="button" @click="exportIcs">导出 .ics</button>
        </div>
      </div>
      <button class="t2-clear" type="button" @click="clearAll">清空课表</button>
    </div>
  </section>

  <Teleport to="body">
    <div v-if="showForm" class="t2-mask" @click.self="closeForm">
      <form class="t2-sheet t2-form-sheet" @submit.prevent="saveForm">
        <div class="t2-sheet-head">
          <div>
            <span class="t2-eyebrow">{{ form.id ? 'EDIT COURSE' : 'NEW COURSE' }}</span>
            <h3>{{ form.id ? '改这门课' : '添加课程' }}</h3>
          </div>
          <button class="t2-close" type="button" aria-label="关闭" @click="closeForm">×</button>
        </div>

        <label class="t2-field">
          <span>课程名</span>
          <input ref="nameInput" v-model="form.n" type="text" placeholder="如 软件工程" maxlength="80" />
        </label>

        <label class="t2-field">
          <span>教师</span>
          <input v-model="form.t" type="text" placeholder="可不填" maxlength="40" />
        </label>

        <div class="t2-form-grid">
          <label class="t2-field">
            <span>地点</span>
            <select v-model.number="form.bi" @change="onBuildingChange">
              <option v-for="(name, index) in B_ALL" :key="name" :value="index">{{ name }}</option>
            </select>
          </label>
          <label class="t2-field">
            <span>房间号 / 具体地点</span>
            <input
              v-if="form.bi < BUILDINGS.length"
              v-model="form.room"
              type="text"
              inputmode="numeric"
              placeholder="103"
              maxlength="8"
            />
            <input v-else v-model="form.room" type="text" placeholder="如 思政课实践基地" maxlength="40" />
          </label>
          <label class="t2-field">
            <span>星期</span>
            <select v-model.number="form.day">
              <option v-for="(day, index) in DAYS" :key="day" :value="index + 1">{{ day }}</option>
            </select>
          </label>
          <label class="t2-field">
            <span>起始节</span>
            <select v-model.number="form.s">
              <option v-for="slot in SLOTS" :key="slot.k" :value="slot.k">{{ slot.n }}</option>
            </select>
          </label>
          <label class="t2-field">
            <span>跨几个大节</span>
            <select v-model.number="form.span">
              <option v-for="item in 5" :key="item" :value="item">{{ item }} 个大节</option>
            </select>
          </label>
          <label class="t2-field">
            <span>周次</span>
            <input v-model="form.wtxt" type="text" placeholder="1-16 / 13 / 1-16单" maxlength="30" />
          </label>
        </div>

        <p class="t2-hint">
          周次写「1-16」就是每周都上，「13」只有第 13 周，「1-16单」是单周。地点先选楼再填房间号：吉贤楼＝原 2
          教、吉智楼＝原 3 教、吉芯楼＝原 6 教、吉思楼＝原 7 教、吉美楼＝原综合楼、吉星楼＝图书馆。
        </p>

        <ConflictHint :conflicts="formConflicts" />

        <div class="t2-form-actions">
          <button class="t2-btn primary" type="submit">{{ form.id ? '保存修改' : '加进课表' }}</button>
          <button v-if="form.id" class="t2-btn danger" type="button" @click="deleteCourse">删掉这门课</button>
        </div>
      </form>
    </div>
  </Teleport>

  <Teleport to="body">
    <div v-if="showImport" class="t2-mask" @click.self="closeImport">
      <div class="t2-sheet t2-import-sheet">
        <div class="t2-sheet-head">
          <div>
            <span class="t2-eyebrow">IMPORT</span>
            <h3>导入课表</h3>
          </div>
          <button class="t2-close" type="button" aria-label="关闭" @click="closeImport">×</button>
        </div>

        <div class="t2-tabs" role="tablist" aria-label="导入方式">
          <button
            class="t2-tab"
            :class="{ on: mode === 'text' }"
            type="button"
            role="tab"
            :aria-selected="mode === 'text'"
            @click="selectSource('text')"
          >
            粘贴文本
          </button>
          <button
            class="t2-tab"
            :class="{ on: mode === 'file' }"
            type="button"
            role="tab"
            :aria-selected="mode === 'file'"
            @click="selectSource('file')"
          >
            选文件
          </button>
        </div>

        <input
          ref="importFileInput"
          class="t2-hidden"
          type="file"
          accept=".csv,.xlsx,.xls,.ics,.txt,.md,.json,.pdf,.docx,image/*"
          @change="onImportFileChange"
        />

        <template v-if="mode === 'text'">
          <p class="t2-hint">
            把教务系统的课表复制过来，一门课一行也行，一门课几行也行。地点里的旧楼名会自动换成改版后的叫法，如「6号教学楼103」→「吉芯楼103」。
          </p>
          <textarea
            v-model="importText"
            class="t2-textarea"
            placeholder="软件工程 教师：王忠良 星期四 05-06小节 第11周 6号教学楼202&#10;移动互联网开发 教师：蔡迅华 星期五 05-06小节 第11周 综合楼311"
            @input="parsed = false"
          ></textarea>
          <div class="t2-import-actions">
            <button class="t2-btn ghost" type="button" @click="pasteClipboard">粘剪贴板</button>
            <button class="t2-btn ghost" type="button" @click="chooseImportFile">选文件</button>
            <button class="t2-btn primary" type="button" :disabled="importBusy" @click="doParse">解析</button>
          </div>
        </template>

        <template v-else>
          <p class="t2-hint">
            支持 CSV / XLSX / XLS / ICS / TXT，也可以选 PDF / DOCX；截图会转到「识别」流程。
          </p>
          <button class="t2-drop" type="button" :disabled="importBusy" @click="chooseImportFile">
            <span class="t2-drop-ic">▤</span>
            <b>{{ importBusy ? '正在解析…' : '选择课表文件' }}</b>
            <span>CSV / XLSX / XLS / ICS / TXT / PDF / DOCX</span>
          </button>
        </template>

        <div v-if="importTip" class="t2-tip">{{ importTip }}</div>

        <div v-if="parsed" class="t2-preview">
          <div class="t2-preview-head">
            <b>认出 {{ preview.length }} 门</b>
            <span v-if="previewBad">另有 {{ previewBad }} 行没认出来</span>
          </div>
          <div v-if="preview.length" class="t2-preview-list">
            <div v-for="course in preview" :key="course.id" class="t2-preview-item">
              <span class="t2-preview-day">周{{ DAYS[course.day - 1].replace('星期', '') }}</span>
              <div class="t2-preview-body">
                <b>{{ course.n }}</b>
                <span
                  >{{ course.t || '教师未填' }} · 第{{ course.s }}大节起{{
                    course.span > 1 ? ` 连${course.span}节` : ''
                  }}
                  · {{ weeksText(course.w) }}</span
                >
                <span v-if="course.r" class="t2-preview-room">📍 {{ course.r }}</span>
              </div>
            </div>
          </div>
          <button v-if="preview.length" class="t2-btn primary full" type="button" @click="confirmImport">
            确认覆盖导入 {{ preview.length }} 门
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.t2-page {
  min-height: calc(100vh - 72px);
  padding: 0 0 56px;
  background: #f5f7fb;
}

.t2-shell {
  padding-top: 22px;
}

.t2-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  clip-path: inset(50%);
}

.t2-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.t2-week {
  display: flex;
  align-items: center;
  gap: 8px;
}

.t2-week-btn {
  width: 36px;
  height: 36px;
  border: 1px solid #e7eefa;
  border-radius: 10px;
  background: #fff;
  color: #2b6fe8;
  font-size: 23px;
  line-height: 32px;
}

.t2-week-btn:hover {
  border-color: #bcd0ed;
  background: #f8fbff;
}

.t2-week-pick {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid #e7eefa;
  border-radius: 10px;
  background: #fff;
  color: #0f1a33;
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.5px;
}

.t2-week-pick select {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}

.t2-stats {
  color: #7a869c;
  font-size: 12.5px;
}

.t2-stats b {
  color: #0f1a33;
}

.t2-stats i {
  margin: 0 6px;
  font-style: normal;
  color: #c3ccda;
}

.t2-classbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border: 1px solid #d8e5fb;
  border-radius: 11px;
  background: #edf3fe;
}

.t2-class-label {
  flex: none;
  color: #6b7b99;
  font-size: 11px;
}

.t2-classbar b {
  color: #1b54c4;
  font-size: 13px;
}

.t2-class-hint {
  margin-left: auto;
  color: #93a0b4;
  font-size: 11px;
}

.t2-source {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-top: 10px;
  padding: 11px 14px;
  border: 1px solid #f3e0b8;
  border-radius: 11px;
  background: #fff8ec;
}

.t2-source-badge {
  flex: none;
  width: 19px;
  height: 19px;
  border-radius: 50%;
  background: #f0a32c;
  color: #fff;
  font-size: 12px;
  font-weight: 800;
  line-height: 19px;
  text-align: center;
}

.t2-source b {
  display: block;
  color: #8a5a05;
  font-size: 12px;
  line-height: 1.5;
}

.t2-source p {
  margin: 2px 0 0;
  color: #a5782a;
  font-size: 11px;
  line-height: 1.5;
}

.t2-ops {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-top: 14px;
}

.t2-op {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 11px 8px 10px;
  border: 1px solid #e7eefa;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 6px 18px rgba(30, 60, 120, 0.04);
  transition:
    border-color 0.15s,
    transform 0.15s,
    box-shadow 0.15s;
}

.t2-op-ic {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  margin-bottom: 2px;
  border-radius: 9px;
  background: #edf3fe;
  color: #2b6fe8;
  font-size: 18px;
  line-height: 1;
}

.t2-op b {
  color: #0f1a33;
  font-size: 12.5px;
}

.t2-op small {
  color: #93a0b4;
  font-size: 10.5px;
}

.t2-op:hover {
  transform: translateY(-1px);
}

.t2-op:disabled {
  cursor: wait;
  opacity: 0.65;
}

.t2-tip {
  margin-top: 10px;
  padding: 8px 11px;
  border: 1px solid #f5e2be;
  border-radius: 9px;
  background: #fff7e8;
  color: #8a5a00;
  font-size: 11.5px;
  line-height: 1.6;
}

.t2-board {
  margin-top: 14px;
  overflow: hidden;
  border: 1px solid #e7eefa;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 12px 28px -24px rgba(30, 60, 120, 0.35);
}

.t2-scroll {
  overflow-x: auto;
  overscroll-behavior-x: contain;
}

.t2-grid {
  --t2-time-w: clamp(70px, 6.8vw, 94px);
  --t2-col-w: clamp(104px, 9.2vw, 132px);
  --t2-row-h: clamp(126px, 9.8vw, 152px);
  position: relative;
  width: 100%;
  min-width: calc(var(--t2-time-w) + 7 * var(--t2-col-w));
}

.t2-head {
  display: flex;
  height: 50px;
  border-bottom: 1px solid #e1e8f4;
  background: #eef3fb;
}

.t2-corner {
  position: sticky;
  left: 0;
  z-index: 6;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--t2-time-w);
  border-right: 1px solid #e1e8f4;
  background: #eaf1fe;
  color: #2b6fe8;
  font-size: 12px;
  font-weight: 700;
}

.t2-day {
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  border-left: 1px solid #e6ecf7;
  color: #48546b;
  font-size: 12.5px;
}

.t2-day.on {
  background: #deeaff;
  color: #1b54c4;
  font-weight: 800;
}

.t2-body {
  display: flex;
  height: calc(5 * var(--t2-row-h));
  background: #fff;
}

.t2-slots {
  position: sticky;
  left: 0;
  z-index: 4;
  flex: none;
  width: var(--t2-time-w);
  background: #fafcff;
  border-right: 1px solid #e1e8f4;
  box-shadow: 1px 0 0 #e1e8f4;
}

.t2-slot {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: var(--t2-row-h);
  border-bottom: 1px solid #edf1f8;
  text-align: center;
}

.t2-slot b {
  color: #26334a;
  font-size: 11.5px;
  font-weight: 700;
}

.t2-slot span,
.t2-slot em {
  color: #93a0b4;
  font-size: 10px;
  font-style: normal;
  line-height: 1.3;
}

.t2-canvas {
  position: relative;
  flex: 1;
  min-width: 0;
  background: #fff;
}

.t2-cell {
  position: absolute;
  box-sizing: border-box;
  width: calc(100% / 7);
  height: var(--t2-row-h);
  border-right: 1px solid #edf1f8;
  border-bottom: 1px solid #edf1f8;
  background: transparent;
  cursor: pointer;
}

.t2-cell:hover {
  background: rgba(43, 111, 232, 0.035);
}

.t2-cell:focus-visible {
  outline: 2px solid #2b6fe8;
  outline-offset: -3px;
}

.t2-block {
  position: absolute;
  z-index: 2;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  padding: 8px 8px 7px;
  border: 1px solid transparent;
  border-radius: 8px;
  text-align: left;
  white-space: normal;
  word-break: break-word;
  transition:
    transform 0.15s,
    box-shadow 0.15s;
}

.t2-block:hover {
  z-index: 3;
  transform: translateY(-1px);
  box-shadow: 0 8px 18px -12px rgba(30, 45, 80, 0.5);
}

.t2-block:focus-visible {
  outline: 2px solid #173f7a;
  outline-offset: 1px;
}

.t2-block-n {
  display: -webkit-box;
  overflow: hidden;
  font-size: 13px;
  font-weight: 800;
  line-height: 1.35;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.t2-block-t,
.t2-block-m {
  display: block;
  overflow: hidden;
  margin-top: 2px;
  font-size: 10px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.t2-block-t {
  opacity: 0.92;
}

.t2-block-m {
  opacity: 0.84;
}

.t2-block.is-conflict {
  border-color: #b54a3c;
  background: #fdecea;
  box-shadow: inset 0 0 0 1px #b54a3c;
}

.c-purple {
  background: #e4e1fb;
  border-color: #cfc7f7;
  color: #4a3da6;
}

.c-pink {
  background: #fbdde0;
  border-color: #f6c6cc;
  color: #a33144;
}

.c-lavender {
  background: #ece0fb;
  border-color: #d8c8f2;
  color: #5b3d9a;
}

.c-rose {
  background: #f7dce8;
  border-color: #e9bfd3;
  color: #943b62;
}

.c-blue {
  background: #dbe8ff;
  border-color: #bfd5fb;
  color: #1b4fc0;
}

.c-mint {
  background: #dbf3ea;
  border-color: #b8e6d6;
  color: #0c7558;
}

.c-amber {
  background: #ffefd2;
  border-color: #f7dca5;
  color: #8e5b0a;
}

.t2-empty {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  pointer-events: none;
  color: #9aa5b8;
}

.t2-empty b {
  color: #6b7789;
  font-size: 13px;
}

.t2-empty span {
  font-size: 11.5px;
}

.t2-remark {
  display: flex;
  height: 64px;
  border-top: 1px solid #edf1f8;
  background: #fafcff;
}

.t2-remark span {
  position: sticky;
  left: 0;
  z-index: 4;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--t2-time-w);
  border-right: 1px solid #e1e8f4;
  background: #fafcff;
  color: #7a869c;
  font-size: 12px;
}

.t2-remark div {
  flex: 1;
}

.t2-foot {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-top: 14px;
}

.t2-foot p {
  margin: 0;
  color: #93a0b4;
  font-size: 11.5px;
  line-height: 1.65;
}

.t2-swipe {
  display: none;
}

.t2-foot-actions {
  display: flex;
  flex: none;
  gap: 12px;
}

.t2-link {
  color: #2b6fe8;
  font-size: 11.5px;
}

.t2-link:hover {
  text-decoration: underline;
}

.t2-link.danger {
  color: #b54a3c;
}

.t2-clear {
  display: block;
  width: 100%;
  margin-top: 14px;
  padding: 13px 0;
  border: 1px solid #e7eefa;
  border-radius: 12px;
  background: #fff;
  color: #8a93a3;
  font-size: 12px;
}

.t2-clear:hover {
  border-color: #f0c9c4;
  color: #b54a3c;
}

.t2-hidden {
  display: none;
}

/* ---------- 弹层 ---------- */
.t2-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(12, 22, 40, 0.46);
}

.t2-sheet {
  width: min(720px, calc(100vw - 32px));
  max-height: min(86vh, 820px);
  overflow-y: auto;
  padding: 22px;
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 30px 90px -30px rgba(10, 22, 45, 0.55);
}

.t2-import-sheet {
  width: min(760px, calc(100vw - 32px));
}

.t2-sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.t2-eyebrow {
  display: block;
  margin-bottom: 3px;
  color: #93a0b4;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 1.6px;
}

.t2-sheet-head h3 {
  margin: 0;
  color: #0f1a33;
  font-size: 20px;
  line-height: 1.3;
}

.t2-close {
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  color: #8c98aa;
  font-size: 24px;
  line-height: 28px;
}

.t2-close:hover {
  background: #f3f6fb;
  color: #0f1a33;
}

.t2-field {
  display: grid;
  gap: 5px;
  margin-bottom: 12px;
}

.t2-field > span {
  color: #6b7789;
  font-size: 11.5px;
}

.t2-field input,
.t2-field select {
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

.t2-field input:focus,
.t2-field select:focus {
  border-color: #b8cdf0;
  background: #fff;
  box-shadow: 0 0 0 3px rgba(43, 111, 232, 0.08);
}

.t2-form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 12px;
}

.t2-hint {
  margin: 2px 0 14px;
  color: #93a0b4;
  font-size: 10.5px;
  line-height: 1.7;
}

.t2-form-actions {
  display: flex;
  gap: 10px;
  margin-top: 16px;
}

.t2-btn {
  min-height: 38px;
  padding: 0 16px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 700;
}

.t2-btn.primary {
  background: linear-gradient(135deg, #2b6fe8, #1b54c4);
  color: #fff;
  box-shadow: 0 8px 18px -8px rgba(43, 111, 232, 0.65);
}

.t2-btn.ghost {
  border: 1px solid #e3e9f2;
  background: #f2f5fa;
  color: #48546b;
}

.t2-btn.danger {
  border: 1px solid #f5d4cf;
  background: #fdecea;
  color: #b54a3c;
}

.t2-btn.full {
  width: 100%;
  margin-top: 12px;
}

.t2-btn:disabled {
  cursor: wait;
  opacity: 0.6;
}

.t2-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 12px;
  padding: 3px;
  border-radius: 9px;
  background: #f4efe5;
}

.t2-tab {
  flex: 1;
  padding: 7px 8px;
  border-radius: 6px;
  color: #969184;
  font-size: 12px;
}

.t2-tab.on {
  background: #fffdf8;
  color: #173f7a;
  font-weight: 700;
  box-shadow: 0 1px 4px rgba(52, 43, 28, 0.12);
}

.t2-textarea {
  width: 100%;
  min-height: 170px;
  padding: 11px;
  border: 1px solid #e3e9f2;
  border-radius: 9px;
  outline: 0;
  resize: vertical;
  background: #f8fafd;
  color: #0f1a33;
  font: inherit;
  font-size: 12px;
  line-height: 1.7;
}

.t2-textarea:focus {
  border-color: #b8cdf0;
  background: #fff;
  box-shadow: 0 0 0 3px rgba(43, 111, 232, 0.08);
}

.t2-import-actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.t2-import-actions .t2-btn {
  flex: 1;
}

.t2-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 100%;
  min-height: 140px;
  border: 1px dashed #cfc4b0;
  border-radius: 11px;
  background: #fbf8f0;
  color: #2e3a4c;
}

.t2-drop:hover {
  border-color: #2b6fe8;
  background: #f3f7fd;
}

.t2-drop-ic {
  color: #2b6fe8;
  font-size: 24px;
  line-height: 1;
}

.t2-drop b {
  font-size: 12.5px;
}

.t2-drop span {
  color: #969184;
  font-size: 10.5px;
}

.t2-preview {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid #eef2f8;
}

.t2-preview-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.t2-preview-head b {
  color: #0e9c77;
  font-size: 12px;
}

.t2-preview-head span {
  color: #93a0b4;
  font-size: 10.5px;
}

.t2-preview-list {
  max-height: 290px;
  overflow-y: auto;
}

.t2-preview-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid #f2f5fa;
}

.t2-preview-day {
  flex: none;
  padding: 2px 6px;
  border-radius: 5px;
  background: #edf3fe;
  color: #2b6fe8;
  font-size: 10px;
}

.t2-preview-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.t2-preview-body b {
  overflow: hidden;
  color: #0f1a33;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.t2-preview-body span {
  color: #93a0b4;
  font-size: 10.5px;
}

.t2-preview-body .t2-preview-room {
  color: #5c6b84;
}

@media (max-width: 1100px) {
  :global(body.timetable-page .xq-fab) {
    display: none;
  }
}

@media (max-width: 760px) {
  .t2-shell {
    padding-top: 14px;
  }

  .t2-class-hint {
    display: none;
  }

  .t2-stats {
    font-size: 11.5px;
  }

  .t2-ops {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }

  .t2-form-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 12px;
  }

  .t2-form-actions .t2-btn {
    flex: 1;
    min-height: 46px;
    border-radius: 12px;
  }

  .t2-foot {
    display: block;
  }

  .t2-foot-actions {
    margin-top: 8px;
  }

  .t2-swipe {
    display: inline;
  }

  .t2-mask {
    align-items: flex-end;
    padding: 0;
  }

  .t2-sheet {
    width: 100%;
    max-height: 88vh;
    border-radius: 20px 20px 0 0;
    padding: 18px 16px calc(18px + env(safe-area-inset-bottom));
  }
}

@media (max-width: 520px) {
  .t2-grid {
    --t2-time-w: 58px;
    --t2-col-w: 76px;
    --t2-row-h: 118px;
  }

  .t2-head {
    height: 42px;
  }

  .t2-day {
    font-size: 11.5px;
  }

  .t2-slot b {
    font-size: 10.5px;
  }

  .t2-slot span,
  .t2-slot em {
    font-size: 9px;
  }

  .t2-block {
    padding: 7px 6px 6px;
    border-radius: 7px;
  }

  .t2-block-n {
    font-size: 12px;
  }

  .t2-block-t,
  .t2-block-m {
    margin-top: 1px;
    font-size: 9.5px;
  }
}
</style>
