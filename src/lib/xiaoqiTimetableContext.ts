import { DAY_S, DAYS, SLOTS, ofWeek, type Course } from './timetable'

const MAX_WEEK = 30
const MAX_COURSES = 40
const MAX_CONTEXT_CHARS = 7000

function clamp(value: number, min: number, max: number): number {
  const number = Number(value)
  return Math.max(min, Math.min(max, Number.isFinite(number) ? Math.trunc(number) : min))
}

function dayNumber(date: Date): number {
  const day = date.getDay()
  return day === 0 ? 7 : day
}

function dateText(date: Date): string {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${DAYS[dayNumber(date) - 1]}`
}

function weekNumber(week: number): number {
  return clamp(week, 1, MAX_WEEK)
}

function sortCourses(a: Course, b: Course): number {
  return (
    Number(a.day) - Number(b.day) ||
    Number(a.s) - Number(b.s) ||
    String(a.n || '').localeCompare(String(b.n || ''), 'zh')
  )
}

function slotText(course: Course): string {
  const start = clamp(course.s, 1, SLOTS.length)
  const span = clamp(course.span, 1, SLOTS.length - start + 1)
  const end = start + span - 1
  const first = SLOTS[start - 1]
  const last = SLOTS[end - 1]
  const name = end === start ? first.n : `${first.n}到${last.n}`
  const startTime = first.time.split('-')[0] || ''
  const endTime = last.time.split('-')[1] || ''
  return `${name} ${startTime}-${endTime}`.trim()
}

function courseLine(course: Course, index: number): string {
  const bits = [`${index + 1}. ${course.n || '未命名课程'}`]
  if (course.t) bits.push(`教师 ${course.t}`)
  bits.push(slotText(course))
  if (course.r) bits.push(`地点 ${course.r}`)
  return bits.join('｜')
}

function dayCourses(list: Course[], week: number, day: number): Course[] {
  return ofWeek(list, week)
    .filter((course) => Number(course.day) === day)
    .sort(sortCourses)
}

function weekLines(list: Course[], week: number, title: string): string[] {
  const all = ofWeek(list, week).slice().sort(sortCourses)
  if (!all.length) return [`${title}没有课。`]
  const groups: Record<number, Course[]> = {}
  all.slice(0, MAX_COURSES).forEach((course) => {
    const day = clamp(course.day, 1, 7)
    if (!groups[day]) groups[day] = []
    groups[day].push(course)
  })
  const lines: string[] = []
  for (let day = 1; day <= 7; day++) {
    const courses = groups[day] || []
    if (!courses.length) continue
    lines.push(
      `周${DAY_S[day - 1]}：` +
        courses
          .map((course) => {
            const bits = [`${course.n || '未命名课程'}（${slotText(course)}`]
            if (course.r) bits.push(`，${course.r}`)
            if (course.t) bits.push(`，${course.t}`)
            bits.push('）')
            return bits.join('')
          })
          .join('；'),
    )
  }
  if (all.length > MAX_COURSES) lines.push(`（本周课程较多，只列前 ${MAX_COURSES} 门）`)
  return lines
}

function offsetDate(now: Date, offset: number): Date {
  const date = new Date(now.getTime())
  date.setDate(date.getDate() + offset)
  return date
}

function offsetWeek(now: Date, baseWeek: number, offset: number): number {
  return baseWeek + Math.floor((dayNumber(now) - 1 + offset) / 7)
}

function nextDayLine(now: Date, baseWeek: number, list: Course[], offset: number, label: string): string {
  const date = offsetDate(now, offset)
  const day = dayNumber(date)
  const week = offsetWeek(now, baseWeek, offset)
  const courses = dayCourses(list, week, day)
  const head = `${label}（${dateText(date)}，第 ${week} 周）`
  if (!courses.length) return `${head}没有课。`
  return (
    head +
    '：' +
    courses
      .slice(0, 20)
      .map((course) => `${course.n || '未命名课程'}（${slotText(course)}${course.r ? `，${course.r}` : ''}）`)
      .join('；')
  )
}

function fitLines(lines: string[]): string {
  let output = ''
  for (const line of lines) {
    const next = output ? `${output}\n${line}` : line
    if (next.length > MAX_CONTEXT_CHARS) {
      output += '\n（课表较长，只发送能放下的部分；更多请到课表页查看）'
      break
    }
    output = next
  }
  return output
}

/** 只有明确在问课表/上课安排时，才值得把本机课表发给模型。 */
export function isScheduleQuestion(q: string): boolean {
  const text = String(q || '').replace(/\s+/g, '')
  if (!text) return false
  if (
    /(课表|课程|上课|有课|没课|上啥|啥课|哪些课|第[一二三四五1-5]?大?节|第几节|第几周|几点(?:上课|下课)|调课|代课|补课|停课|本周|这周|下周|周末|这学期)/.test(
      text,
    )
  ) {
    return true
  }
  return /(今天|明天|后天|周[一二三四五六日天]).*(课|上什么|有空|安排|忙不忙|教室|老师|教师)/.test(text)
}

/**
 * 把本机课表压成一段只含课程安排的上下文。
 * 只读取课程名、教师、地点、星期、节次、跨节和周次，不带姓名、班级、学号等个人字段。
 */
export function buildTimetableContext(
  query: string,
  list: Course[],
  week: number,
  now: Date = new Date(),
): string {
  if (!isScheduleQuestion(query)) return ''
  const current = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const currentWeek = weekNumber(week)
  const courses = Array.isArray(list) ? list.filter((course) => course && typeof course === 'object') : []
  const lines = [
    '【本机课表 · 仅用于回答课表问题】',
    `现在：${dateText(current)}；课表页当前选择第 ${currentWeek} 周。`,
  ]

  if (!courses.length) {
    lines.push(
      '本机课表是空的（用户尚未添加或导入）。回答时直接说课表为空，并引导去课表页添加或导入；不要编造课程。',
    )
    return fitLines(lines)
  }

  const day = dayNumber(current)
  const today = dayCourses(courses, currentWeek, day)
  lines.push(`今天（${DAYS[day - 1]}）的课：`)
  if (!today.length) lines.push('今天没有课。')
  else today.forEach((course, index) => lines.push(courseLine(course, index)))

  lines.push(`本周（第 ${currentWeek} 周）的课：`)
  lines.push(...weekLines(courses, currentWeek, '本周'))

  if (/明天|后天|周末/.test(query)) {
    lines.push('接下来两天：')
    lines.push(nextDayLine(current, currentWeek, courses, 1, '明天'))
    lines.push(nextDayLine(current, currentWeek, courses, 2, '后天'))
  }
  if (/下周/.test(query)) {
    lines.push(`下周（第 ${currentWeek + 1} 周）的课：`)
    lines.push(...weekLines(courses, currentWeek + 1, '下周'))
  }

  lines.push(
    '回答规则：只依据这份本机课表回答课程名、教师、教室、节次和时间；课表没有的不要编。课表不是教务实时数据，调课、停课和考试安排以教务通知为准。用户没问课表时不要主动提这份课表。',
  )
  return fitLines(lines)
}
