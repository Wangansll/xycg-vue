import { describe, expect, it } from 'vitest'
import { buildIcs, courseEvents, escapeIcsText, examEvent, formatIcsUtc, type IcsEventInput } from './ics'
import { slotDate, type Course, type Exam } from './timetable'

function course(partial: Partial<Course> & Pick<Course, 'n' | 'day' | 's'>): Course {
  return {
    id: partial.id || `${partial.n}-${partial.day}-${partial.s}`,
    n: partial.n,
    t: partial.t || '',
    r: partial.r || '',
    day: partial.day,
    s: partial.s,
    span: partial.span || 1,
    w: partial.w || [1],
    c: 'purple',
  }
}

function exam(partial: Partial<Exam> & Pick<Exam, 'title' | 'date' | 'time'>): Exam {
  return {
    id: partial.id || `exam-${partial.title}`,
    title: partial.title,
    date: partial.date,
    time: partial.time,
    endTime: partial.endTime || '',
    room: partial.room || '',
    seat: partial.seat || '',
    note: partial.note || '',
    createdAt: partial.createdAt || 1700000000000,
  }
}

describe('ICS 文本转义', () => {
  it('反斜杠、分号、逗号、换行都按 RFC 5545 转义', () => {
    expect(escapeIcsText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne')
  })

  it('空值返回空串', () => {
    expect(escapeIcsText('')).toBe('')
    expect(escapeIcsText(undefined as unknown as string)).toBe('')
  })
})

describe('ICS 结构', () => {
  const ics = buildIcs(
    [course({ n: '软件工程', day: 2, s: 3, r: '吉芯楼202', t: '王忠良', w: [1] })],
    [exam({ title: '软件工程期末', date: '2026-12-28', time: '10:00', room: '吉智楼301', seat: '12' })],
  )

  it('首尾是 VCALENDAR 包裹', () => {
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true)
    expect(ics).toContain('VERSION:2.0')
    expect(ics).toContain('CALSCALE:GREGORIAN')
  })

  it('每条 VEVENT 都有 UID / DTSTAMP / DTSTART / DTEND / SUMMARY', () => {
    const blocks = ics.split('BEGIN:VEVENT').slice(1)
    expect(blocks).toHaveLength(2)
    blocks.forEach((block) => {
      expect(block).toContain('UID:')
      expect(block).toContain('DTSTAMP:')
      expect(block).toMatch(/DTSTART:\d{8}T\d{6}Z/)
      expect(block).toMatch(/DTEND:\d{8}T\d{6}Z/)
      expect(block).toContain('SUMMARY:')
      expect(block).toContain('END:VEVENT')
    })
  })

  it('课程带地点与教师描述，考试带座位号描述', () => {
    expect(ics).toContain('LOCATION:吉芯楼202')
    expect(ics).toContain('DESCRIPTION:教师：王忠良')
    expect(ics).toContain('LOCATION:吉智楼301')
    expect(ics).toContain('DESCRIPTION:座位号：12')
  })

  it('时间统一用 UTC Z 后缀写法', () => {
    expect(ics).toMatch(/DTSTART:\d{8}T\d{6}Z/)
    expect(ics).not.toMatch(/DTSTART:[^\r]*T[^\r]*[^Z]\r/)
  })
})

describe('ICS 逐周展开', () => {
  it('课程按周次展开成对应数量的事件，相邻周相差 7 天', () => {
    const events = buildIcsEvents([course({ n: '软件工程', day: 1, s: 1, w: [1, 2, 3] })], [])
    expect(events).toHaveLength(3)
    const starts = events.map((event) => event.start.toISOString())
    expect(new Date(starts[1]).getTime() - new Date(starts[0]).getTime()).toBe(7 * 86400000)
    expect(new Date(starts[2]).getTime() - new Date(starts[1]).getTime()).toBe(7 * 86400000)
  })

  it('第 1 周周一第 1 大节换算到校历当天的 08:20', () => {
    const events = buildIcsEvents([course({ n: '软件工程', day: 1, s: 1, w: [1] })], [])
    const expected = new Date(slotDate(1, 1))
    expected.setHours(8, 20, 0, 0)
    expect(formatIcsUtc(events[0].start)).toBe(formatIcsUtc(expected))
  })
})

describe('ICS 换行与空数据', () => {
  it('整份文件只用 CRLF 换行，不出现孤立 LF', () => {
    const ics = buildIcs([course({ n: '数据结构', day: 3, s: 2, w: [1] })], [])
    expect(ics).toContain('\r\n')
    expect(ics).not.toMatch(/[^\r]\n/)
  })

  it('课程和考试都为空时返回空串', () => {
    expect(buildIcs([], [])).toBe('')
  })

  it('考试未填结束时间默认 90 分钟', () => {
    const event = examEvent(exam({ title: '补考', date: '2027-01-05', time: '14:00' }))
    expect(event.end.getTime() - event.start.getTime()).toBe(90 * 60 * 1000)
  })
})

function buildIcsEvents(courses: Course[], exams: Exam[]): IcsEventInput[] {
  return [...courses.flatMap(courseEvents), ...exams.map(examEvent)]
}
