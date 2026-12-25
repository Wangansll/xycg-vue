/**
 * 标准 .ics 日历导出：
 * - 课程按「开学日期 + 周次 + 节次」逐周展开成具体日期时间；
 * - 考试作为单条事件；
 * - VEVENT 含 UID / DTSTAMP / DTSTART / DTEND / SUMMARY / LOCATION / DESCRIPTION，
 *   时间用 UTC（Z 后缀），换行 CRLF，文本按 RFC 5545 转义。
 */
import { slotDate, slotRange, weeksText, type Course, type Exam } from './timetable'

export interface IcsEventInput {
  uid: string
  summary: string
  start: Date
  end: Date
  location?: string
  description?: string
}

/** RFC 5545 文本转义：反斜杠优先，再转义分号、逗号、换行。 */
export function escapeIcsText(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

/** Date → UTC 时间戳字符串 YYYYMMDDTHHMMSSZ。 */
export function formatIcsUtc(date: Date): string {
  const stamp = date.toISOString().replace(/[-:]/g, '').split('.')[0]
  return `${stamp}Z`
}

function at(date: Date, minute: number): Date {
  const copy = new Date(date)
  copy.setHours(Math.floor(minute / 60), minute % 60, 0, 0)
  return copy
}

/** 一门课按其周次逐周展开为多个 VEVENT 入参。 */
export function courseEvents(course: Course): IcsEventInput[] {
  const weeks = course.w?.length ? course.w : [1]
  return weeks.map((week) => {
    const date = slotDate(week, course.day)
    const range = slotRange(course.s, course.span)
    const descriptionParts: string[] = []
    if (course.t) descriptionParts.push(`教师：${course.t}`)
    descriptionParts.push(weeksText(course.w))
    return {
      uid: `xycg-course-${course.id}-w${week}@xycg.online`,
      summary: course.n,
      start: at(date, range.startMin),
      end: at(date, range.endMin),
      location: course.r || undefined,
      description: descriptionParts.join('；'),
    }
  })
}

/** 一条考试记录转为单条 VEVENT 入参；未填结束时间默认 90 分钟。 */
export function examEvent(exam: Exam): IcsEventInput {
  const start = new Date(`${exam.date}T${exam.time}:00`)
  const end = exam.endTime
    ? new Date(`${exam.date}T${exam.endTime}:00`)
    : new Date(start.getTime() + 90 * 60 * 1000)
  const descriptionParts: string[] = []
  if (exam.seat) descriptionParts.push(`座位号：${exam.seat}`)
  if (exam.note) descriptionParts.push(`备注：${exam.note}`)
  return {
    uid: `xycg-exam-${exam.id}@xycg.online`,
    summary: `考试：${exam.title}`,
    start,
    end,
    location: exam.room || undefined,
    description: descriptionParts.join('；') || undefined,
  }
}

/** 把事件序列拼成 VCALENDAR 文本；CRLF 换行，末尾留一个 CRLF。 */
export function serializeCalendar(events: IcsEventInput[], name = '数科云栖日程'): string {
  const stamp = formatIcsUtc(new Date())
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//xycg.online//timetable//CN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeIcsText(name)}`,
  ]
  events.forEach((event) => {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${formatIcsUtc(event.start)}`,
      `DTEND:${formatIcsUtc(event.end)}`,
      `SUMMARY:${escapeIcsText(event.summary)}`,
    )
    if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`)
    if (event.description) lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`)
    lines.push('END:VEVENT')
  })
  lines.push('END:VCALENDAR')
  return lines.join('\r\n') + '\r\n'
}

/** 课程 + 考试合并导出；两者都为空时返回空字符串，由页面提示「无可导出内容」。 */
export function buildIcs(courses: Course[], exams: Exam[]): string {
  const events = [...courses.flatMap(courseEvents), ...exams.map(examEvent)]
  if (!events.length) return ''
  return serializeCalendar(events)
}

/** 浏览器端触发 .ics 下载；环境不支持或失败返回 false。 */
export function downloadIcs(content: string, filename = '数科云栖日程.ics'): boolean {
  if (!content || typeof document === 'undefined') return false
  try {
    const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 1500)
    return true
  } catch {
    return false
  }
}
