import { describe, expect, it } from 'vitest'
import { buildTimetableContext, isScheduleQuestion } from './xiaoqiTimetableContext'
import type { Course } from './timetable'

const NOW = new Date(2026, 10, 18, 9, 0, 0)

function course(overrides: Partial<Course> = {}): Course {
  return {
    id: 'course-1',
    n: '软件工程',
    t: '王老师',
    r: '吉芯楼202',
    day: 3,
    s: 2,
    span: 1,
    w: [12],
    c: 'blue',
    ...overrides,
  }
}

describe('小栖课表上下文 · 问题识别', () => {
  it('只把明确的课表/上课安排问题判为 true', () => {
    expect(isScheduleQuestion('今天上什么课')).toBe(true)
    expect(isScheduleQuestion('这周课表')).toBe(true)
    expect(isScheduleQuestion('明天有课吗')).toBe(true)
    expect(isScheduleQuestion('下周有什么课')).toBe(true)
    expect(isScheduleQuestion('今天食堂吃什么')).toBe(false)
    expect(isScheduleQuestion('图书馆几点开门')).toBe(false)
    expect(isScheduleQuestion('老师办公室在哪')).toBe(false)
    expect(isScheduleQuestion('')).toBe(false)
  })
})

describe('小栖课表上下文 · 快照生成', () => {
  it('非课表问题即使传入课表也不生成上下文', () => {
    expect(buildTimetableContext('图书馆几点开门', [course()], 12, NOW)).toBe('')
  })

  it('本机课表为空时明确说明，不编造课程', () => {
    const text = buildTimetableContext('今天上什么课', [], 12, NOW)
    expect(text).toContain('【本机课表 · 仅用于回答课表问题】')
    expect(text).toContain('本机课表是空的')
    expect(text).toContain('不要编造课程')
    expect(text).not.toContain('软件工程')
  })

  it('只输出当前周课程与必要字段，不带姓名、班级、学号等额外数据', () => {
    const withPrivateFields = {
      ...course(),
      name: '张三',
      klass: '23计科4班',
      studentId: '20230001',
      openid: 'o-private-openid',
    } as Course
    const otherWeek = course({ id: 'course-2', n: '下周才上的课', w: [13], day: 4 })
    const text = buildTimetableContext('这周课表', [withPrivateFields, otherWeek], 12, NOW)

    expect(text).toContain('软件工程')
    expect(text).toContain('王老师')
    expect(text).toContain('吉芯楼202')
    expect(text).toContain('第二大节 10:20-12:00')
    expect(text).toContain('今天（星期三）的课')
    expect(text).not.toContain('下周才上的课')
    expect(text).not.toContain('张三')
    expect(text).not.toContain('23计科4班')
    expect(text).not.toContain('20230001')
    expect(text).not.toContain('o-private-openid')
  })

  it('问明天/后天/下周时只追加对应日期，并正确跨周计算', () => {
    const tomorrow = course({ id: 'course-2', n: '明天的高数', day: 4, s: 1, r: '吉贤楼101' })
    const nextWeek = course({ id: 'course-3', n: '下周的英语', day: 1, s: 3, w: [13] })
    const text = buildTimetableContext('明天有课吗，下周呢', [course(), tomorrow, nextWeek], 12, NOW)

    expect(text).toContain('明天（2026年11月19日 星期四，第 12 周）')
    expect(text).toContain('明天的高数')
    expect(text).toContain('下周（第 13 周）的课')
    expect(text).toContain('下周的英语')
  })

  it('课表很长时限制课程数并提示去课表页看完整版', () => {
    const many = Array.from({ length: 70 }, (_, index) =>
      course({ id: `course-${index}`, n: `课程${index}`, day: (index % 7) + 1, s: 1 }),
    )
    const text = buildTimetableContext('这周课表', many, 12, NOW)
    expect(text.length).toBeLessThanOrEqual(7100)
    expect(text).toContain('只列前 40 门')
  })
})
