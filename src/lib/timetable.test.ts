import { describe, expect, it } from 'vitest'
import {
  colorOf,
  currentTeachingWeek,
  detectConflicts,
  examCourseConflicts,
  examDaysUntil,
  findConflictsFor,
  freeRanges,
  joinRoom,
  layout,
  loadExams,
  mergeAdjacent,
  mergeImported,
  nextLesson,
  normRoom,
  normalizeCourse,
  normalizeExam,
  normalizeTimetableState,
  ofWeek,
  parseJsonLines,
  parseText,
  parseTimetableRows,
  parseWeeks,
  persistExams,
  prepareImportedCourses,
  slotRange,
  splitRoom,
  weeksOverlap,
  weeksText,
  type Course,
  type Exam,
} from './timetable'

function course(partial: Partial<Course> & Pick<Course, 'n' | 'day' | 's'>): Course {
  return {
    id: partial.id || `${partial.n}-${partial.day}-${partial.s}`,
    n: partial.n,
    t: partial.t || '',
    r: partial.r || '',
    day: partial.day,
    s: partial.s,
    span: partial.span || 1,
    w: partial.w || [13],
    c: partial.c || colorOf(partial.n),
  }
}

describe('周次 / 地点', () => {
  it('从第13周、带小节前缀的文本里只取周次', () => {
    expect(parseWeeks('第13周')).toEqual([13])
    expect(parseWeeks('05~06小节 第13周')).toEqual([13])
    expect(parseWeeks('1-4周,6周')).toEqual([1, 2, 3, 4, 6])
  })

  it('按校历算当前教学周，2026-12-05 是第 13 周', () => {
    expect(currentTeachingWeek(new Date(2026, 8, 7))).toBe(1)
    expect(currentTeachingWeek(new Date(2026, 10, 30))).toBe(13)
    expect(currentTeachingWeek(new Date(2026, 11, 5))).toBe(13)
    expect(currentTeachingWeek(new Date(2026, 8, 6))).toBe(1)
  })

  it('单双周只保留对应周次', () => {
    expect(parseWeeks('1-8周(单)')).toEqual([1, 3, 5, 7])
    expect(parseWeeks('1-8周(双)')).toEqual([2, 4, 6, 8])
  })

  it('把周次数组压回人话', () => {
    expect(weeksText([13])).toBe('第13周')
    expect(weeksText([1, 2, 3, 5])).toBe('1-3,5周')
  })

  it('旧楼名、重复楼名都归一成「吉芯楼103」这种写法', () => {
    expect(normRoom('吉芯楼-吉芯楼103')).toBe('吉芯楼103')
    expect(normRoom('6号教学楼202')).toBe('吉芯楼202')
    expect(normRoom('综合楼311')).toBe('吉美楼311')
    expect(normRoom('校内课程实践-思政课实践基地')).toBe('校内课程实践-思政课实践基地')
  })

  it('地点能拆成楼栋下标 + 房间号，再拼回去', () => {
    expect(splitRoom('吉芯楼-吉芯楼103')).toEqual({ bi: 2, room: '103' })
    expect(joinRoom(2, '103')).toBe('吉芯楼103')
    expect(splitRoom('思政课实践基地')).toEqual({ bi: 6, room: '思政课实践基地' })
    expect(joinRoom(6, '思政课实践基地')).toBe('思政课实践基地')
  })
})

describe('文本 / OCR 解析', () => {
  it('解析六列竖线文本，并保留教师、教室、周次', () => {
    const rows = parseTimetableRows(
      '星期二|第5大节|嵌入式综合项目实战|吉芯楼-吉芯楼103|唐婉莎|09~10小节 第13周',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      n: '嵌入式综合项目实战',
      day: 2,
      s: 5,
      span: 1,
      r: '吉芯楼103',
      t: '唐婉莎',
      w: [13],
    })
  })

  it('兼容教师被顶到第四列、教室用 - 占位', () => {
    const rows = parseTimetableRows(
      ['星期二|第5大节|嵌入式综合项目实战|-|唐婉莎|09~10小节 第13周'].join('\n'),
    )
    expect(rows[0]).toMatchObject({ r: '', t: '唐婉莎', w: [13] })
  })

  it('解析教务文本，连续小节合并为 span', () => {
    const result = parseText(
      [
        '嵌入式综合项目实战 教师：唐婉莎 星期三 01-02-03-04小节 第13周 6号教学楼103',
        '软件工程 教师：王忠良 星期四 05-06小节 第13周 6号教学楼202',
      ].join('\n'),
    )
    expect(result.bad).toEqual([])
    expect(result.list).toHaveLength(2)
    expect(result.list[0]).toMatchObject({
      n: '嵌入式综合项目实战',
      day: 3,
      s: 1,
      span: 2,
      r: '吉芯楼103',
      t: '唐婉莎',
      w: [13],
    })
    expect(result.list[1]).toMatchObject({ n: '软件工程', day: 4, s: 3, span: 1, r: '吉芯楼202' })
  })

  it('解析模型输出的 JSON 行，保留 span 和周次', () => {
    const result = parseJsonLines(
      JSON.stringify({
        n: '嵌入式综合项目实战',
        t: '唐婉莎',
        r: '吉芯楼-吉芯楼103',
        day: 3,
        s: 1,
        span: 2,
        w: '第13周',
      }),
    )
    expect(result.bad).toEqual([])
    expect(result.list[0]).toMatchObject({
      n: '嵌入式综合项目实战',
      r: '吉芯楼103',
      day: 3,
      s: 1,
      span: 2,
      w: [13],
    })
  })

  it('JSON 数组也能解析', () => {
    const result = parseJsonLines(
      JSON.stringify([
        { n: '软件工程', t: '王忠良', r: '吉芯楼202', day: 4, s: 3, span: 1, w: '1-16' },
        { n: '马克思主义基本原理', t: '聂聪', r: '思政课实践基地', day: 7, s: 3, span: 2, w: '13' },
      ]),
    )
    expect(result.list).toHaveLength(2)
    expect(result.list[1]).toMatchObject({ s: 3, span: 2, w: [13] })
  })

  it('旧版 web 课程对象能迁移成新模型', () => {
    const migrated = normalizeCourse({
      name: '软件工程',
      teacher: '王忠良',
      room: '吉芯楼-吉芯楼202',
      day: 4,
      slot: 3,
      weeks: '05~06小节 第13周',
    })
    expect(migrated).toMatchObject({
      n: '软件工程',
      t: '王忠良',
      r: '吉芯楼202',
      day: 4,
      s: 3,
      span: 1,
      w: [13],
    })
  })
})

describe('合并 / 周视图', () => {
  it('同一门课连续大节合并成一块', () => {
    const merged = mergeAdjacent([
      course({ n: '嵌入式综合项目实战', day: 3, s: 1, r: '吉芯楼103', t: '唐婉莎' }),
      course({ n: '嵌入式综合项目实战', day: 3, s: 2, r: '吉芯楼103', t: '唐婉莎' }),
      course({ n: '软件工程', day: 4, s: 3 }),
    ])
    expect(merged).toHaveLength(2)
    expect(merged.find((item) => item.n === '嵌入式综合项目实战')?.span).toBe(2)
  })

  it('不连续的两段不会硬合并', () => {
    const merged = mergeAdjacent([
      course({ n: '嵌入式综合项目实战', day: 3, s: 1 }),
      course({ n: '嵌入式综合项目实战', day: 3, s: 4 }),
    ])
    expect(merged).toHaveLength(2)
  })

  it('按周过滤并给出网格坐标，跨节课拆成每一格一张卡', () => {
    const laid = layout(
      [
        course({ n: '本周课', day: 3, s: 1, span: 2, w: [13] }),
        course({ n: '下周课', day: 4, s: 3, w: [14] }),
      ],
      13,
    )
    expect(laid).toHaveLength(2)
    expect(laid[0]).toMatchObject({ row: 0, col: 2, span: 1, wTxt: '第13周' })
    expect(laid[0].sectionsText).toBe('01,02小节')
    expect(laid[1]).toMatchObject({ row: 1, col: 2, span: 1 })
    expect(laid[1].sectionsText).toBe('03,04小节')
  })

  it('默认导入统一铺到 1-16 周，同名连续节次合并成一条', () => {
    const imported = prepareImportedCourses([
      course({ n: '嵌入式综合项目实战', day: 2, s: 1, span: 2, w: [13] }),
      course({ n: '嵌入式综合项目实战', day: 2, s: 3, span: 2, w: [14] }),
    ])
    expect(imported).toHaveLength(1)
    expect(imported[0].w).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
    expect(imported[0].span).toBe(4)
  })

  it('同一门课不同周次重复导入时会合并周次，而不是叠两层', () => {
    const old = course({ n: '马克思主义基本原理', day: 7, s: 3, span: 2, w: [13] })
    const next = course({ n: '马克思主义基本原理', day: 7, s: 3, span: 2, w: [1, 16] })
    next.w = Array.from({ length: 16 }, (_, i) => i + 1)
    const merged = mergeImported([old], [next])
    expect(merged).toHaveLength(1)
    expect(merged[0].w).toHaveLength(16)
  })

  it('老数据里同一门课同一天同节重复时，加载会自动并成一条', () => {
    const old = course({ n: '马克思主义基本原理', day: 7, s: 3, span: 2, w: [13], t: '聂聪' })
    const imported = course({
      n: '马克思主义基本原理',
      day: 7,
      s: 3,
      span: 2,
      w: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
      t: '聂聪',
    })
    const state = normalizeTimetableState({ list: [old, imported], week: 13 })
    expect(state.list).toHaveLength(1)
    expect(state.list[0].w).toHaveLength(16)
    expect(detectConflicts(state.list)).toHaveLength(0)
  })

  it('没有周次的老课程默认每周都显示', () => {
    const item = course({ n: '未标周次', day: 1, s: 1 })
    item.w = []
    expect(ofWeek([item], 8)).toHaveLength(1)
  })

  it('同一天时间区间重叠的课算冲突', () => {
    const conflicts = detectConflicts([
      course({ n: 'A', day: 3, s: 1, span: 2 }),
      course({ n: 'B', day: 3, s: 2 }),
      course({ n: 'C', day: 4, s: 3 }),
    ])
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].courses.map((item) => item.n)).toEqual(['A', 'B'])
  })

  it('旧 state 会被迁移、合并并选到有课的周次', () => {
    const state = normalizeTimetableState({
      week: 1,
      list: [
        {
          name: '嵌入式综合项目实战',
          room: '吉芯楼-吉芯楼103',
          teacher: '唐婉莎',
          day: 3,
          slot: 1,
          weeks: '第13周',
        },
        {
          name: '嵌入式综合项目实战',
          room: '吉芯楼-吉芯楼103',
          teacher: '唐婉莎',
          day: 3,
          slot: 2,
          weeks: '第13周',
        },
      ],
    })
    expect(state.list).toHaveLength(1)
    expect(state.list[0]).toMatchObject({ n: '嵌入式综合项目实战', s: 1, span: 2, r: '吉芯楼103' })
    expect(state.week).toBe(13)
  })
})

describe('节次时间 / 下一节课 / 空闲时段', () => {
  it('跨节课程按整块取起止时间', () => {
    expect(slotRange(1, 1)).toMatchObject({ start: '08:20', end: '10:00' })
    expect(slotRange(1, 2)).toMatchObject({ start: '08:20', end: '12:00' })
    expect(slotRange(3, 1)).toMatchObject({ start: '14:00', end: '15:40' })
  })

  it('正在上课返回剩余分钟', () => {
    const list = [course({ n: '软件工程', day: 1, s: 1, w: [1] })]
    const now = new Date(2026, 8, 7, 9, 0) // 周一 09:00
    const next = nextLesson(list, now)
    expect(next?.status).toBe('ongoing')
    expect(next?.minutes).toBe(60)
  })

  it('今天稍后上课返回距上课分钟', () => {
    const list = [course({ n: '软件工程', day: 1, s: 1, w: [1] })]
    const now = new Date(2026, 8, 7, 7, 50) // 周一 07:50
    const next = nextLesson(list, now)
    expect(next?.status).toBe('upcoming')
    expect(next?.minutes).toBe(30)
  })

  it('今天没课往后找，给出下一天的星期', () => {
    const list = [course({ n: '软件工程', day: 2, s: 1, w: [1] })]
    const now = new Date(2026, 8, 7, 19, 0) // 周一 19:00
    const next = nextLesson(list, now)
    expect(next?.status).toBe('later')
    expect(next?.day).toBe(2)
    expect(next?.dayLabel).toBe('星期二')
  })

  it('课表为空返回 null，页面不渲染', () => {
    expect(nextLesson([], new Date())).toBeNull()
  })

  it('按周课表算出每天无课区间', () => {
    const list = [course({ n: '软件工程', day: 1, s: 1, w: [1] })]
    const days = freeRanges(list, 1)
    const monday = days[0]
    expect(monday.ranges).toHaveLength(2)
    expect(monday.ranges[0]).toMatchObject({ start: '08:00', end: '08:20' })
    expect(monday.ranges[1]).toMatchObject({ start: '10:00', end: '21:40' })
    expect(days[1].ranges[0]).toMatchObject({ start: '08:00', end: '21:40' })
  })
})

describe('周次感知的课程冲突', () => {
  it('周次相交且节次重叠才算冲突', () => {
    const a = course({ n: 'A', day: 3, s: 1, w: [1, 2] })
    const b = course({ n: 'B', day: 3, s: 1, w: [2, 3] })
    const c = course({ n: 'C', day: 3, s: 1, w: [3] })
    expect(weeksOverlap(a.w, b.w)).toBe(true)
    expect(findConflictsFor([b, c], a)).toHaveLength(1)
    expect(findConflictsFor([c], a)).toHaveLength(0)
  })

  it('同名同教师的重复记录不算冲突', () => {
    const a = course({ n: '重复课', day: 3, s: 1, t: '老师', w: [1] })
    const b = course({ n: '重复课', day: 3, s: 1, t: '老师', w: [1] })
    expect(findConflictsFor([b], a)).toHaveLength(0)
  })
})

describe('考试安排', () => {
  function examItem(partial: Partial<Exam> = {}): Exam {
    return normalizeExam({
      title: '软件工程期末',
      date: '2026-12-28',
      time: '10:00',
      endTime: '',
      room: '吉智楼301',
      seat: '12',
      note: '带学生证',
      ...partial,
    }) as Exam
  }

  it('合法记录能迁移，日期 / 时间非法返回 null', () => {
    expect(examItem().title).toBe('软件工程期末')
    expect(normalizeExam({ title: 'x', date: '2026-13-40', time: '10:00' })).toBeNull()
    expect(normalizeExam({ title: 'x', date: '2026-12-28', time: '25:99' })).toBeNull()
  })

  it('距考试天数按自然日计算', () => {
    const now = new Date(2026, 11, 27, 9, 0)
    expect(examDaysUntil('2026-12-28', now)).toBe(1)
    expect(examDaysUntil('2026-12-27', now)).toBe(0)
  })

  it('考试与当天课程时间重叠记为冲突，课间不冲突', () => {
    const exams = [
      examItem({ date: '2026-09-07', time: '09:00', endTime: '10:30' }),
      examItem({ id: 'e2', title: '晚间考', date: '2026-09-07', time: '13:00', endTime: '14:00' }),
    ]
    const courses = [course({ n: '软件工程', day: 1, s: 1, w: [1] })]
    const conflicts = examCourseConflicts(exams, courses)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].course.n).toBe('软件工程')
  })

  it('localStorage 读写往返；环境不可用时持久化返回失败而不抛错', () => {
    const memory = new Map<string, string>()
    const fakeStorage = {
      getItem: (key: string) => (memory.has(key) ? memory.get(key)! : null),
      setItem: (key: string, value: string) => void memory.set(key, value),
      removeItem: (key: string) => void memory.delete(key),
    }
    const previous = (globalThis as Record<string, unknown>).localStorage
    ;(globalThis as Record<string, unknown>).localStorage = fakeStorage
    try {
      const saved = persistExams([examItem()])
      expect(saved.ok).toBe(true)
      expect(loadExams()).toHaveLength(1)
    } finally {
      if (previous === undefined) delete (globalThis as Record<string, unknown>).localStorage
      else (globalThis as Record<string, unknown>).localStorage = previous
    }
  })
})
