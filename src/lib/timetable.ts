/**
 * 课表数据层，按小程序版的架构移植：
 * 一门课是 { id, n 课名, t 教师, r 地点, day 1-7, s 起始大节, span 跨几个大节, w 周次数组, c 配色 }。
 * 页面只认这一份数据，添加、文本导入、文件导入、截图识别最后都落到这里。
 */

import { scopedStorageKey } from './personalScope'

export type CourseColor = 'purple' | 'pink' | 'lavender' | 'rose' | 'blue' | 'mint' | 'amber'

export interface Course {
  id: string
  n: string
  t: string
  r: string
  day: number
  s: number
  span: number
  w: number[]
  c: CourseColor
}

/** 兼容旧代码里的 Lesson 命名，新代码统一用 Course。 */
export type Lesson = Course

export interface Slot {
  k: number
  n: string
  sg: string
  time: string
}

export const SLOTS: Slot[] = [
  { k: 1, n: '第一大节', sg: '01,02小节', time: '08:20-10:00' },
  { k: 2, n: '第二大节', sg: '03,04小节', time: '10:20-12:00' },
  { k: 3, n: '第三大节', sg: '05,06小节', time: '14:00-15:40' },
  { k: 4, n: '第四大节', sg: '07,08小节', time: '16:00-17:40' },
  { k: 5, n: '第五大节', sg: '09,10,11小节', time: '19:00-21:35' },
]

export const SLOT_TIME = SLOTS.map((slot) => slot.time)
export const SLOT_CN = ['一', '二', '三', '四', '五']
export const SLOT_SECTIONS = SLOTS.map((slot) => slot.sg.replace('小节', ''))

export const DAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']
export const DAY_S = ['一', '二', '三', '四', '五', '六', '日']
export const DAYN = DAY_S

/** 2026-2027 学年第一学期开始上课日；按校历第 17-18 周为考试周。 */
const SEMESTER_START = new Date(2026, 8, 7)
export const TEACHING_WEEKS = 18
const DAY_MS = 24 * 60 * 60 * 1000

/** 按校历算当前教学周；周末仍算本周，开学前回到第 1 周。 */
export function currentTeachingWeek(now: Date = new Date()): number {
  const start = new Date(SEMESTER_START.getFullYear(), SEMESTER_START.getMonth(), SEMESTER_START.getDate())
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.floor((today.getTime() - start.getTime()) / DAY_MS)
  return clamp(Math.floor(days / 7) + 1, 1, TEACHING_WEEKS)
}

export const COLORS: Array<{ k: CourseColor; n: string }> = [
  { k: 'purple', n: '紫' },
  { k: 'pink', n: '粉' },
  { k: 'lavender', n: '浅紫' },
  { k: 'rose', n: '浅粉' },
]

export const BUILDINGS = [
  { n: '吉贤楼', old: '2 号教学楼' },
  { n: '吉智楼', old: '3 号教学楼' },
  { n: '吉芯楼', old: '6 号教学楼' },
  { n: '吉思楼', old: '7 号教学楼' },
  { n: '吉美楼', old: '综合楼' },
  { n: '吉星楼', old: '图书馆' },
]

export const B_NAMES = BUILDINGS.map((building) => `${building.n}（原${building.old.replace(/\s/g, '')}）`)
export const B_OTHER = '其它地点'
export const B_ALL = [...B_NAMES, B_OTHER]

const ROOM_ALIAS = [
  { re: /6\s*号?教学楼|六教|吉芯楼/g, n: '吉芯楼' },
  { re: /7\s*号?教学楼|七教|吉思楼/g, n: '吉思楼' },
  { re: /3\s*号?教学楼|三教|吉智楼/g, n: '吉智楼' },
  { re: /2\s*号?教学楼|二教|吉贤楼/g, n: '吉贤楼' },
  { re: /综合楼|吉美楼/g, n: '吉美楼' },
  { re: /图书馆|吉星楼/g, n: '吉星楼' },
]

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Number.isFinite(value) ? value : min))

const pad2 = (value: number): string => (value < 10 ? '0' : '') + value

export function range(from: number, to: number): number[] {
  const out: number[] = []
  for (let i = from; i <= to; i++) out.push(i)
  return out
}

let seq = 0
export function uid(): string {
  seq = (seq + 1) % 1296
  return `c${Date.now().toString(36)}${seq.toString(36)}`
}

const hashOf = (name: string): number => {
  let hash = 0
  const text = String(name || '')
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) % 997
  return hash
}

export function colorOf(name: string): CourseColor {
  return COLORS[hashOf(name) % COLORS.length].k
}

export function isCourseColor(value: unknown): value is CourseColor {
  return ['purple', 'pink', 'lavender', 'rose', 'blue', 'mint', 'amber'].includes(String(value))
}

export function normRoom(value: string): string {
  let text = String(value || '').trim()
  if (!text) return ''
  const abbr = text.match(/^([2367])\s*[-－]\s*(\d{2,4})$/)
  if (abbr) {
    const building = BUILDINGS.find((item) => item.old.indexOf(abbr[1] + ' 号') === 0)
    if (building) return building.n + abbr[2]
  }
  ROOM_ALIAS.forEach((alias) => {
    text = text.replace(alias.re, alias.n)
  })
  const hit = text.match(/^(吉[星美贤智芯思]楼)/)
  if (hit) {
    const building = hit[1]
    const rest = text
      .slice(building.length)
      .split(building)
      .join('')
      .replace(/[（(]\s*[）)]/g, '')
      .replace(/^[\s\-－—_·、,，]+/, '')
    text = building + rest
  }
  return text
}

export function splitRoom(value: string): { bi: number; room: string } {
  const text = normRoom(value)
  for (let i = 0; i < BUILDINGS.length; i++) {
    if (text.indexOf(BUILDINGS[i].n) === 0) {
      return { bi: i, room: text.slice(BUILDINGS[i].n.length).trim() }
    }
  }
  return { bi: BUILDINGS.length, room: text }
}

export function joinRoom(bi: number, room: string): string {
  const number = String(room || '').trim()
  const building = BUILDINGS[bi]
  if (!building) return number
  return number ? building.n + number : building.n
}

const SLOT_OF_CODE: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 2,
  5: 3,
  6: 3,
  7: 4,
  8: 4,
  9: 5,
  10: 5,
  11: 5,
}

/** "1-16周" / "第13周" / "1-16周(单)" / "05~06小节 第13周" → [13] / [1..16]。 */
export function parseWeeks(value: string | number[]): number[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => Number(item))
      .filter((item) => Number.isInteger(item) && item >= 1 && item <= 30)
      .sort((a, b) => a - b)
  }
  const text = String(value || '').replace(/\s/g, '')
  if (!text) return []
  const odd = /单/.test(text) && !/双/.test(text)
  const even = /双/.test(text) && !/单/.test(text)
  const out: number[] = []
  // 只吃「数字 + 周」这一段，避免把前面的小节号（05~06）当成周次。
  const withWeek = text.match(/(\d{1,2}(?:[-–—~至]\d{1,2})?(?:[,，、]\d{1,2})*)(?=周)/g)
  const segments = withWeek && withWeek.length ? withWeek : /\d/.test(text) && !/周/.test(text) ? [text] : []
  segments.forEach((segment) => {
    const re = /(\d{1,2})(?:[-–—~至](\d{1,2}))?/g
    let match: RegExpExecArray | null
    while ((match = re.exec(segment))) {
      const from = Number(match[1])
      const to = match[2] ? Number(match[2]) : from
      for (let i = from; i <= to && i <= 30; i++) {
        if (odd && i % 2 === 0) continue
        if (even && i % 2 === 1) continue
        if (!out.includes(i)) out.push(i)
      }
    }
  })
  return out.sort((a, b) => a - b)
}

export function weeksText(weeks: number[]): string {
  if (!weeks || !weeks.length) return '未标周次'
  if (weeks.length === 1) return `第${weeks[0]}周`
  const parts: string[] = []
  let start = weeks[0]
  let end = weeks[0]
  for (let i = 1; i < weeks.length; i++) {
    if (weeks[i] === end + 1) {
      end = weeks[i]
      continue
    }
    parts.push(start === end ? String(start) : `${start}-${end}`)
    start = end = weeks[i]
  }
  parts.push(start === end ? String(start) : `${start}-${end}`)
  return parts.join(',') + '周'
}

/** "第3大节" / "05~06~07~08小节" → 起始大节 + 跨几个大节。 */
export function parseSlot(value: string): { s: number; span: number } | null {
  const text = String(value || '')
  const big = text.match(/第([一二三四五12345])\s*大?节/)
  if (big) {
    const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 }
    const slot = map[big[1]] || Number(big[1])
    if (slot >= 1 && slot <= 5) return { s: slot, span: 1 }
  }
  const segment = text.match(/(\d{1,2}(?:\s*[-–—~至,、]\s*\d{1,2})*)\s*小节/)
  if (!segment) return null
  const codes = (segment[1].match(/\d{1,2}/g) || []).map(Number).filter((n) => n >= 1 && n <= 11)
  if (!codes.length) return null
  const slots = codes.map((code) => SLOT_OF_CODE[code]).filter(Boolean)
  const low = Math.min(...slots)
  const high = Math.max(...slots)
  return { s: low, span: high - low + 1 }
}

export function parseDay(value: string): number {
  const text = String(value || '')
  const match = text.match(/(?:星期|周)\s*([一二三四五六日天1-7])/)
  if (!match) return 0
  const token = match[1]
  if (/^[1-7]$/.test(token)) return Number(token)
  if (token === '天') return 7
  return DAY_S.indexOf(token) + 1
}

export function cleanName(value: string): string {
  return String(value || '')
    .replace(/[（(]\s*[）)]/g, '')
    .replace(/^(课程|课名|名称)[:：]\s*/, '')
    .replace(/教师[:：].*$/, '')
    .replace(/老师[:：].*$/, '')
    .replace(/地点[:：].*$/, '')
    .replace(/教室[:：].*$/, '')
    .replace(/第?\s*\d{1,2}\s*[-–—~至]\s*\d{1,2}\s*小节.*$/, '')
    .replace(/星期.*$/, '')
    .replace(/周[一二三四五六日天].*$/, '')
    .replace(/[\s|｜]+$/, '')
    .trim()
    .slice(0, 80)
}

export function parseTeacher(value: string): string {
  const match = String(value || '').match(/(?:教师|老师|授课教师)\s*[:：]?\s*([^\s|｜,，、;；]{1,12})/)
  return match ? match[1] : ''
}

export function parseRoom(value: string): string {
  const text = String(value || '').replace(/\d{1,2}(?:\s*[-–—~至,、]\s*\d{1,2})*\s*小节/g, ' ')
  const labeled = text.match(/(?:地点|教室|上课地点)\s*[:：]?\s*([^\s|｜,，;；]{1,40})/)
  if (labeled) return normRoom(labeled[1])
  const short = text.match(/([A-Za-z]?\d{1,2}[-－]\d{3,4})/)
  if (short) return normRoom(short[1])
  const room = text.match(
    /((?:[2367]\s*号?教学楼|[二三六七]教|综合楼|图书馆|吉[星美贤智芯思]楼)(?:[\s\-－]*吉[星美贤智芯思]楼)?[\s\-－]*\d{2,4})/,
  )
  if (room) return normRoom(room[1])
  const place = text.match(/([^\s|｜,，;；]{2,24}?(?:基地|报告厅|会议室|实验室|实训室|场馆|体育馆|操场))/)
  return place ? normRoom(place[1]) : ''
}

function pickName(lines: string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^(教师|老师|授课教师|地点|教室|周次|学分|备注)[:：]/.test(lines[i])) continue
    const name = cleanName(lines[i])
    if (name) return name
  }
  return ''
}

/** 解析教务系统复制来的自然文本，支持「一门课一行」和「课名/教师/节次分多行」。 */
export function parseText(text: string): { list: Course[]; bad: string[] } {
  const lines = String(text || '')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const list: Course[] = []
  const bad: string[] = []
  let buffer: string[] = []

  lines.forEach((line) => {
    const hasDay = /(?:星期|周)[一二三四五六日天1-7]/.test(line)
    const hasSlot = /小节|第[一二三四五12345]大节/.test(line)
    if (hasDay && hasSlot) {
      const name = cleanName(line) || pickName(buffer)
      const slot = parseSlot(line)
      const day = parseDay(line)
      if (!name || !slot || !day) {
        bad.push(line)
        buffer = []
        return
      }
      const teacher = parseTeacher(line) || parseTeacher(buffer.join(' '))
      const weeks = parseWeeks(line)
      list.push({
        id: uid(),
        n: name,
        t: teacher,
        r: parseRoom(line),
        day,
        s: slot.s,
        span: slot.span,
        w: weeks.length ? weeks : range(1, 16),
        c: colorOf(name),
      })
      buffer = []
      return
    }
    if (hasDay && !hasSlot) {
      bad.push(line)
      buffer = []
      return
    }
    buffer.push(line)
    if (buffer.length > 4) buffer.shift()
  })

  buffer.forEach((line) => {
    if (!/^(教师|老师|授课教师|地点|教室|周次|学分|备注)[:：]/.test(line)) bad.push(line)
  })
  return { list, bad }
}

const cleanCell = (value: string, labels: string[]): string => {
  let text = String(value || '').trim()
  for (const label of labels) {
    text = text.replace(new RegExp('^' + label + '\\s*[：:]\\s*'), '')
  }
  text = text.replace(/^[：:]\s*/, '').trim()
  return /^(?:-|—|无|暂无|null|n\/a|未填|待定)$/i.test(text) ? '' : text
}

const looksLikeWeeks = (value: string): boolean =>
  /(?:第?\s*\d+\s*周|周次|小节|第?\s*\d+\s*[-~至]\s*\d+\s*周)/.test(value)

const looksLikeRoom = (value: string): boolean =>
  /(?:楼|馆|场|室|厅|机房|实验|校区|教室|教[0-9]|教[A-Za-z]|[A-Za-z]?[-]?\d{2,4})/.test(value)

const looksLikeTeacher = (value: string): boolean =>
  /^[\u3400-\u9fa5·]{2,4}$/.test(value) && !looksLikeRoom(value)

function readLessonFields(cells: string[]): { room: string; teacher: string; weeks: string } {
  const roomCell = cleanCell(cells[3] || '', ['教室地址', '教室', '地点'])
  const teacherCell = cleanCell(cells[4] || '', ['教师', '老师', '任课教师', '任课老师'])
  const weeksCell = cleanCell(cells.slice(5).join(' '), ['周次', '上课周次', '周数', '上课周数'])
  if (cells.length >= 6) {
    const shiftedTeacher =
      looksLikeTeacher(roomCell) &&
      !looksLikeRoom(roomCell) &&
      (looksLikeWeeks(teacherCell) || !teacherCell) &&
      (!weeksCell || looksLikeWeeks(weeksCell))
    if (shiftedTeacher) {
      return {
        room: '',
        teacher: roomCell,
        weeks: looksLikeWeeks(teacherCell) ? teacherCell : weeksCell,
      }
    }
    return { room: roomCell, teacher: teacherCell, weeks: weeksCell }
  }
  if (cells.length === 5) {
    if (!roomCell && looksLikeWeeks(teacherCell)) return { room: '', teacher: '', weeks: teacherCell }
    if (looksLikeRoom(roomCell)) {
      return {
        room: roomCell,
        teacher: looksLikeWeeks(teacherCell) ? '' : teacherCell,
        weeks: looksLikeWeeks(teacherCell) ? teacherCell : '',
      }
    }
    if (looksLikeTeacher(roomCell)) return { room: '', teacher: roomCell, weeks: teacherCell }
    return { room: roomCell, teacher: teacherCell, weeks: '' }
  }
  if (looksLikeTeacher(roomCell)) return { room: '', teacher: roomCell, weeks: '' }
  return { room: roomCell, teacher: '', weeks: '' }
}

/**
 * 解析模型/网页文本框里的竖线六列：
 * 星期X|第N大节|课程名|教室|教师|周次。兼容 4/5/7 列和字段错位。
 */
export function parseTimetableRows(input: string): Course[] {
  const rows: Course[] = []
  const seen = new Set<string>()
  String(input || '')
    .replace(/```[a-zA-Z]*|```/g, '')
    .split(/\r?\n/)
    .forEach((raw) => {
      const line = raw
        .trim()
        .replace(/^[-*•]\s*/, '')
        .replace(/^\|?\s*|\s*\|?$/g, '')
      if (!line) return
      const hasPipe = /[|｜]/.test(line)
      let cells = line.split(/\s*[|｜]\s*|\t+/).map((cell) => cell.trim())
      if (!hasPipe) cells = cells.filter(Boolean)
      if (cells.length < 3) {
        const fallback = parseText(line)
        fallback.list.forEach((course) => {
          const key = [course.day, course.s, course.n, course.r].join('|')
          if (seen.has(key)) return
          seen.add(key)
          rows.push(course)
        })
        return
      }
      if (/^(星期|周)$/.test(cells[0]) || /大节/.test(cells[0])) return
      const day = parseDay(cells[0])
      const slot = parseSlot(cells[1])
      if (!day || !slot) {
        const fallback = parseText(line)
        fallback.list.forEach((course) => {
          const key = [course.day, course.s, course.n, course.r].join('|')
          if (seen.has(key)) return
          seen.add(key)
          rows.push(course)
        })
        return
      }
      const name = cleanCell(cells[2], ['课程名', '课程'])
      if (!name) return
      const fields = readLessonFields(cells)
      const weeks = parseWeeks(fields.weeks)
      const key = [day, slot.s, name, fields.room, fields.teacher, weeks.join(',')].join('|')
      if (seen.has(key)) return
      seen.add(key)
      rows.push({
        id: uid(),
        n: name,
        t: fields.teacher,
        r: normRoom(fields.room),
        day,
        s: slot.s,
        span: /小节/.test(cells[1]) ? slot.span : 1,
        w: weeks.length ? weeks : range(1, 16),
        c: colorOf(name),
      })
    })
  return rows
}

/** 解析模型输出的 JSON 行/JSON 数组，字段 n/t/r/day/s/span/w。 */
export function parseJsonLines(text: string): { list: Course[]; bad: string[] } {
  const raw = String(text || '')
    .replace(/^```(?:json)?/gim, '')
    .replace(/```$/gm, '')
    .trim()
  const items: unknown[] = []
  const bad: string[] = []
  const push = (value: unknown): void => {
    if (Array.isArray(value)) items.push(...value)
    else items.push(value)
  }

  if (raw) {
    try {
      const whole = JSON.parse(raw) as unknown
      push(whole)
    } catch {
      const start = raw.indexOf('[')
      const end = raw.lastIndexOf(']')
      if (start >= 0 && end > start) {
        try {
          push(JSON.parse(raw.slice(start, end + 1)) as unknown)
        } catch {
          /* 继续逐行解析 */
        }
      }
      if (!items.length) {
        raw.split('\n').forEach((line) => {
          const value = line
            .trim()
            .replace(/^```(?:json)?/i, '')
            .replace(/```$/, '')
            .replace(/^[-*]\s*/, '')
            .replace(/,$/, '')
          if (!value || value === '[' || value === ']') return
          if (!value.startsWith('{') || !value.endsWith('}')) return
          try {
            push(JSON.parse(value) as unknown)
          } catch {
            bad.push(value.slice(0, 160))
          }
        })
      }
    }
  }

  const list: Course[] = []
  items.forEach((item) => {
    const course = normalizeCourse(item)
    if (course) list.push(course)
    else bad.push(JSON.stringify(item).slice(0, 160))
  })
  return { list, bad }
}

/** 旧版 web 课程 {name,day,slot,room,teacher,weeks} 和新版课程都能吃进来。 */
export function normalizeCourse(value: unknown): Course | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const name = cleanName(String(item.n ?? item.name ?? ''))
  if (!name) return null
  const field = (raw: unknown, max: number): string => {
    const text = String(raw ?? '').trim()
    return /^(?:-|—|无|暂无|未填|待定)$/i.test(text) ? '' : text.slice(0, max)
  }
  const day = clamp(Number(item.day) || parseDay(String(item.day || '')), 1, 7)
  let s = 1
  let span = 1
  const rawSlot = item.s ?? item.slot
  if (typeof rawSlot === 'string' && !/^\d+$/.test(rawSlot)) {
    const parsed = parseSlot(rawSlot)
    if (parsed) {
      s = parsed.s
      span = parsed.span
    }
  } else {
    s = clamp(Number(rawSlot) || 1, 1, 5)
  }
  span = clamp(Number(item.span) || span || 1, 1, 6 - s)
  const weeks = parseWeeks((item.w ?? item.weeks ?? '') as string | number[])
  const color = isCourseColor(item.c) ? item.c : colorOf(name)
  return {
    id: String(item.id || uid()),
    n: name,
    t: field(item.t ?? item.teacher, 40),
    r: normRoom(field(item.r ?? item.room, 60)),
    day,
    s,
    span,
    w: weeks.length ? weeks : range(1, 16),
    c: color,
  }
}

/**
 * 把同一天、同一门课、同教师/地点的连续大节合并成一条课程数据。
 * 旧版 web 数据把「01~02」「03~04」拆成了两条；数据层合并，界面仍按每一大节拆格显示。
 */
export function mergeAdjacent(list: Course[]): Course[] {
  const groups = new Map<string, Course[]>()
  list.forEach((course) => {
    const key = [course.n, course.t, course.r, course.day, course.w.join(',')].join('|')
    const bucket = groups.get(key)
    if (bucket) bucket.push(course)
    else groups.set(key, [course])
  })
  const out: Course[] = []
  groups.forEach((bucket) => {
    const sorted = bucket.slice().sort((a, b) => a.s - b.s)
    let current: Course | null = null
    sorted.forEach((course) => {
      if (current && course.s <= current.s + current.span) {
        const end = Math.max(current.s + current.span, course.s + course.span)
        current.span = Math.min(5, end - current.s)
        return
      }
      if (current) out.push(current)
      current = { ...course, w: course.w.slice() }
    })
    if (current) out.push(current)
  })
  return out.sort((a, b) => a.day - b.day || a.s - b.s || a.n.localeCompare(b.n, 'zh'))
}

/**
 * 同一天、同一门课时间重叠的旧记录只留一条，周次取并集。
 * 导入时同一门课可能先有「第13周」、后来又有「1-16周」，不合并就会叠成两层。
 */
export function coalesceSameSlots(list: Course[]): Course[] {
  const sorted = list.slice().sort((a, b) => a.day - b.day || a.s - b.s || a.n.localeCompare(b.n, 'zh'))
  const out: Course[] = []
  sorted.forEach((course) => {
    const base = { ...course, w: course.w.slice() }
    let merged = false
    out.forEach((hit) => {
      if (
        hit.day !== base.day ||
        hit.n !== base.n ||
        hit.s > base.s + base.span - 1 ||
        base.s > hit.s + hit.span - 1
      ) {
        return
      }
      merged = true
      const start = Math.min(hit.s, base.s)
      const end = Math.max(hit.s + hit.span, base.s + base.span)
      hit.s = start
      hit.span = Math.min(5, end - start)
      hit.w = Array.from(new Set([...hit.w, ...base.w])).sort((a, b) => a - b)
      hit.t = hit.t || base.t
      hit.r = hit.r || base.r
    })
    if (!merged) out.push(base)
  })
  return mergeAdjacent(out)
}

/** 导入默认按整学期显示：不再沿用文件里的「第13周」这类单周限制。 */
export const IMPORT_WEEKS: number[] = range(1, 16)

/**
 * 导入课程统一铺到 1-16 周，并合并同名同天的重复记录。
 * 页面确认导入时直接用它替换整份课表，不保留旧记录。
 */
export function prepareImportedCourses(list: Course[]): Course[] {
  return coalesceSameSlots(list.map((course) => ({ ...course, w: IMPORT_WEEKS.slice() })))
}

/** 导入时同名、同一天、时间重叠的旧课直接换成新课，避免叠两层。 */
export function mergeImported(existing: Course[], incoming: Course[]): Course[] {
  const next = existing.slice()
  incoming.forEach((course) => {
    const end = course.s + course.span - 1
    for (let i = next.length - 1; i >= 0; i--) {
      const old = next[i]
      const oldEnd = old.s + old.span - 1
      if (old.day === course.day && old.n === course.n && old.s <= end && course.s <= oldEnd) {
        next.splice(i, 1)
      }
    }
    next.push(course)
  })
  return coalesceSameSlots(next)
}

export interface TimetableState {
  list: Course[]
  week: number
}

/** 读取旧 localStorage 或备份 JSON 时统一迁移，保留原来的 7 门课。 */
export function normalizeTimetableState(value: unknown): TimetableState {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const list = Array.isArray(raw.list)
    ? coalesceSameSlots(raw.list.map(normalizeCourse).filter((course): course is Course => Boolean(course)))
    : []
  let week = clamp(Number(raw.week) || 0, 1, 30)
  if (!week) week = currentTeachingWeek()
  if (list.length && week === 1 && !list.some((course) => course.w.includes(week))) {
    const firstWeek = list.flatMap((course) => course.w).sort((a, b) => a - b)[0]
    if (firstWeek) week = firstWeek
  }
  return { list, week }
}

export interface LaidCourse extends Course {
  row: number
  col: number
  /** 原课程跨几个大节；显示时每格一张卡，编辑时仍按原跨度回填。 */
  baseSpan: number
  wTxt: string
  sgTxt: string
  sectionsText: string
}

export function ofWeek(list: Course[], week: number): Course[] {
  return (list || []).filter((course) => !course.w?.length || course.w.includes(week))
}

export function sectionText(course: Pick<Course, 's' | 'span'>): string {
  const start = SLOTS[clamp(course.s, 1, 5) - 1]
  const end = SLOTS[clamp(course.s + Math.max(1, course.span) - 1, 1, 5) - 1]
  if (start.k === end.k) return start.sg
  return `${start.sg.replace('小节', '')}~${end.sg.replace('小节', '')}小节`
}

export function layout(list: Course[], week: number): LaidCourse[] {
  return ofWeek(list, week)
    .flatMap((course) => {
      const start = clamp(course.s, 1, 5) - 1
      const span = clamp(course.span, 1, 5 - start)
      return Array.from({ length: span }, (_, offset) => {
        const row = start + offset
        return {
          ...course,
          row,
          col: clamp(course.day, 1, 7) - 1,
          // 2026-12 用户要求：每一大节单独一格，跨节课拆成多张独立卡片，
          // 但卡片仍保留原课程的 id 和 s，点任意一张编辑的都是同一门课。
          span: 1,
          baseSpan: span,
          wTxt: weeksText(course.w),
          sgTxt: SLOTS[row].sg,
          sectionsText: SLOTS[row].sg,
        }
      })
    })
    .sort((a, b) => a.col - b.col || a.row - b.row)
}

export interface ConflictGroup {
  day: number
  slot: number
  courses: Course[]
}

/** 同一天、时间区间有重叠的课程算冲突；跨节课程按覆盖的格子判断。 */
export function detectConflicts(list: Course[]): ConflictGroup[] {
  const groups: ConflictGroup[] = []
  const seen = new Set<string>()
  const all = list.map((course) => ({ course, start: course.s, end: course.s + course.span - 1 }))
  all.forEach((left, index) => {
    all.slice(index + 1).forEach((right) => {
      if (left.course.id === right.course.id) return
      // 同名同教师的记录属于同一门课重复导入，不算真冲突。
      if (left.course.n === right.course.n && left.course.t === right.course.t) return
      if (left.course.day !== right.course.day) return
      if (left.start > right.end || right.start > left.end) return
      const slot = Math.max(left.start, right.start)
      const key = [left.course.day, slot].join('-')
      if (seen.has(key)) return
      seen.add(key)
      groups.push({
        day: left.course.day,
        slot,
        courses: [left.course, right.course],
      })
    })
  })
  return groups.sort((a, b) => a.day - b.day || a.slot - b.slot)
}

export function todayCol(): number {
  const day = new Date().getDay()
  return day === 0 ? 6 : day - 1
}

export function exportCSV(list: Course[], filename = '数科云栖课表.csv'): boolean {
  if (!list.length) return false
  const escape = (value: string | number): string => {
    const text = String(value ?? '')
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const rows = [['课程名称', '教师', '地点', '星期', '起始大节', '跨节', '周次']]
  list.forEach((course) => {
    rows.push([
      course.n,
      course.t,
      course.r,
      DAYS[course.day - 1] || '',
      String(course.s),
      String(course.span),
      weeksText(course.w),
    ])
  })
  const blob = new Blob(['\ufeff' + rows.map((row) => row.map(escape).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  })
  downloadBlob(blob, filename)
  return true
}

const icsEsc = (value: string): string =>
  String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')

const icsDt = (date: Date): string =>
  date.getFullYear() +
  pad2(date.getMonth() + 1) +
  pad2(date.getDate()) +
  'T' +
  pad2(date.getHours()) +
  pad2(date.getMinutes()) +
  '00'

/** 导出 .ics；跨节课程用起止时间包住整块。 */
export function exportTT(list: Course[]): boolean {
  if (!list.length) return false
  const monday = new Date()
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  monday.setHours(0, 0, 0, 0)
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//xycg.online//timetable//CN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:数科云栖课表',
  ]
  list.forEach((course, index) => {
    const startTime = SLOT_TIME[course.s - 1].split('-')[0]
    const endSlot = Math.min(5, course.s + course.span - 1)
    const endTime = SLOT_TIME[endSlot - 1].split('-')[1]
    const date = new Date(monday)
    date.setDate(monday.getDate() + course.day - 1)
    const [sh, sm] = startTime.split(':').map(Number)
    const [eh, em] = endTime.split(':').map(Number)
    const start = new Date(date)
    start.setHours(sh, sm, 0, 0)
    const end = new Date(date)
    end.setHours(eh, em, 0, 0)
    lines.push(
      'BEGIN:VEVENT',
      `UID:xycg-${course.day}-${course.s}-${index}@xycg.online`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDt(start)}`,
      `DTEND:${icsDt(end)}`,
      'RRULE:FREQ=WEEKLY;COUNT=16',
      `SUMMARY:${icsEsc(course.n)}`,
      course.r ? `LOCATION:${icsEsc(course.r)}` : '',
      course.t ? `DESCRIPTION:${icsEsc('教师：' + course.t)}` : '',
      'END:VEVENT',
    )
  })
  lines.push('END:VCALENDAR')
  const blob = new Blob([lines.filter(Boolean).join('\r\n')], { type: 'text/calendar;charset=utf-8' })
  downloadBlob(blob, '数科云栖课表.ics')
  return true
}

function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') return
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 1500)
}

/* ==================== 增量：节次时间 / 下一节 / 空闲时段 ==================== */

const parseClock = (text: string): number => {
  const [hour, minute] = String(text || '')
    .split(':')
    .map(Number)
  return (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(minute) ? minute : 0)
}

const clockText = (minute: number): string => `${pad2(Math.floor(minute / 60))}:${pad2(minute % 60)}`

export interface SlotRange {
  start: string
  end: string
  startMin: number
  endMin: number
}

/** 按起始大节 + 跨节数取整块上课时间（沿用 SLOTS 里的既有节次常量）。 */
export function slotRange(s: number, span = 1): SlotRange {
  const startSlot = SLOTS[clamp(s, 1, 5) - 1]
  const endSlot = SLOTS[clamp(s + Math.max(1, span) - 1, 1, 5) - 1]
  const [start] = startSlot.time.split('-')
  const [, end] = endSlot.time.split('-')
  return { start, end, startMin: parseClock(start), endMin: parseClock(end) }
}

/** 未标周次的老课程视为每周都上。 */
export function activeInWeek(course: Course, week: number): boolean {
  return !course.w?.length || course.w.includes(week)
}

/** 第 week 周周一的自然日（周次从 1 开始，锚定 SEMESTER_START）。 */
export function semesterMonday(week: number): Date {
  const base = new Date(SEMESTER_START.getFullYear(), SEMESTER_START.getMonth(), SEMESTER_START.getDate())
  base.setDate(base.getDate() + (clamp(week, 1, TEACHING_WEEKS) - 1) * 7)
  return base
}

/** 教学周 week、星期 day(1=周一) 对应的自然日。 */
export function slotDate(week: number, day: number): Date {
  const date = semesterMonday(week)
  date.setDate(date.getDate() + clamp(day, 1, 7) - 1)
  return date
}

/** 自然日落在第几教学周；学期外返回 0。 */
export function teachingWeekOf(date: Date): number {
  const start = new Date(SEMESTER_START.getFullYear(), SEMESTER_START.getMonth(), SEMESTER_START.getDate())
  const today = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const days = Math.floor((today.getTime() - start.getTime()) / DAY_MS)
  if (days < 0 || days >= TEACHING_WEEKS * 7) return 0
  return clamp(Math.floor(days / 7) + 1, 1, TEACHING_WEEKS)
}

export type NextLessonStatus = 'ongoing' | 'upcoming' | 'later'

export interface NextLesson {
  status: NextLessonStatus
  course: Course
  /** ongoing：距下课分钟；upcoming：距上课分钟；later：距当天上课分钟。 */
  minutes: number
  /** status=later 时对应的星期序号 1-7。 */
  day?: number
  dayLabel?: string
}

/**
 * 按当前时间算下一节课：正在上课 / 今天稍后 / 今天没课看下一天；
 * 课表为空或学期内再无课程返回 null（页面不渲染）。
 */
export function nextLesson(list: Course[], now: Date = new Date()): NextLesson | null {
  if (!list.length) return null
  const week = currentTeachingWeek(now)
  const today = now.getDay() === 0 ? 7 : now.getDay()
  const nowMin = now.getHours() * 60 + now.getMinutes()

  const todayCourses = list.filter((course) => course.day === today && activeInWeek(course, week))

  for (const course of todayCourses) {
    const range = slotRange(course.s, course.span)
    if (nowMin >= range.startMin && nowMin < range.endMin) {
      return { status: 'ongoing', course, minutes: Math.max(0, range.endMin - nowMin) }
    }
  }

  const upcoming = todayCourses
    .map((course) => ({ course, range: slotRange(course.s, course.span) }))
    .filter((item) => item.range.startMin > nowMin)
    .sort((a, b) => a.range.startMin - b.range.startMin)
  if (upcoming.length) {
    const { course, range } = upcoming[0]
    return { status: 'upcoming', course, minutes: range.startMin - nowMin }
  }

  for (let offset = 1; offset <= 13; offset += 1) {
    const date = new Date(now)
    date.setDate(date.getDate() + offset)
    const day = date.getDay() === 0 ? 7 : date.getDay()
    const targetWeek = teachingWeekOf(date)
    if (!targetWeek) continue
    const hits = list.filter((course) => course.day === day && activeInWeek(course, targetWeek))
    if (!hits.length) continue
    const range = slotRange(hits[0].s, hits[0].span)
    const target = new Date(date)
    target.setHours(Math.floor(range.startMin / 60), range.startMin % 60, 0, 0)
    return {
      status: 'later',
      course: hits[0],
      minutes: Math.max(0, Math.round((target.getTime() - now.getTime()) / 60000)),
      day,
      dayLabel: DAYS[day - 1],
    }
  }
  return null
}

export interface FreeRange {
  start: string
  end: string
  minutes: number
}

export interface DayFree {
  day: number
  ranges: FreeRange[]
}

/** 自习时段的默认起止（早 8 点到晚 9 点 40）。 */
export const FREE_DAY_OPEN_MIN = 8 * 60
export const FREE_DAY_CLOSE_MIN = 21 * 60 + 40

/** 按指定周课表算每天无课区间；当天全空则给出整天可自习。 */
export function freeRanges(list: Course[], week: number): DayFree[] {
  const active = ofWeek(list, week)
  const days: DayFree[] = []
  for (let day = 1; day <= 7; day += 1) {
    const occupied = active
      .filter((course) => course.day === day)
      .map((course) => slotRange(course.s, course.span))
      .sort((a, b) => a.startMin - b.startMin)
    const ranges: FreeRange[] = []
    let cursor = FREE_DAY_OPEN_MIN
    occupied.forEach((item) => {
      if (item.startMin > cursor) {
        ranges.push({
          start: clockText(cursor),
          end: clockText(item.startMin),
          minutes: item.startMin - cursor,
        })
      }
      cursor = Math.max(cursor, item.endMin)
    })
    if (cursor < FREE_DAY_CLOSE_MIN) {
      ranges.push({
        start: clockText(cursor),
        end: clockText(FREE_DAY_CLOSE_MIN),
        minutes: FREE_DAY_CLOSE_MIN - cursor,
      })
    }
    days.push({ day, ranges })
  }
  return days
}

/* ==================== 增量：周次感知的课程冲突 ==================== */

/** 两份周次是否相交；任一未标周次视为每周都上。 */
export function weeksOverlap(a: number[], b: number[]): boolean {
  if (!a.length || !b.length) return true
  return a.some((week) => b.includes(week))
}

export function slotsOverlap(a: Course, b: Course): boolean {
  return a.s <= b.s + b.span - 1 && b.s <= a.s + a.span - 1
}

/** 与 target 同星期、节次重叠、周次相交的其他课程；同名同教师视为重复导入，不算冲突。 */
export function findConflictsFor(list: Course[], target: Course, excludeId: string = target.id): Course[] {
  return list.filter((other) => {
    if (other.id === excludeId) return false
    if (other.day !== target.day) return false
    if (!slotsOverlap(other, target)) return false
    if (other.n === target.n && other.t === target.t) return false
    return weeksOverlap(other.w, target.w)
  })
}

/** 课表内所有卷入时间冲突的课程 id，用于格子标红。 */
export function conflictCourseIds(list: Course[]): Set<string> {
  const ids = new Set<string>()
  list.forEach((course) => {
    findConflictsFor(list, course, course.id).forEach((other) => {
      ids.add(course.id)
      ids.add(other.id)
    })
  })
  return ids
}

/* ==================== 增量：考试安排（本机 localStorage） ==================== */

export interface Exam {
  id: string
  title: string
  /** YYYY-MM-DD */
  date: string
  /** HH:mm */
  time: string
  /** HH:mm，可空 */
  endTime: string
  room: string
  seat: string
  note: string
  createdAt: number
}

const EXAM_KEY = 'xycg_timetable_exams_v1'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}:\d{2}$/

function validDate(text: string): boolean {
  if (!DATE_RE.test(text)) return false
  const date = new Date(`${text}T00:00:00`)
  return !Number.isNaN(date.getTime())
}

function validTime(text: string): boolean {
  if (!TIME_RE.test(text)) return false
  const [hour, minute] = text.split(':').map(Number)
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
}

/** 容错迁移一条考试记录；字段不全或日期非法返回 null。 */
export function normalizeExam(value: unknown): Exam | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const title = String(item.title ?? item.n ?? '')
    .trim()
    .slice(0, 60)
  const date = String(item.date ?? '').trim()
  const time = String(item.time ?? '').trim()
  if (!title || !validDate(date) || !validTime(time)) return null
  const endTime = String(item.endTime ?? '').trim()
  return {
    id: String(item.id || uid()),
    title,
    date,
    time,
    endTime: validTime(endTime) ? endTime : '',
    room: String(item.room ?? '')
      .trim()
      .slice(0, 60),
    seat: String(item.seat ?? '')
      .trim()
      .slice(0, 20),
    note: String(item.note ?? '')
      .trim()
      .slice(0, 120),
    createdAt: Number(item.createdAt) || Date.now(),
  }
}

const examSort = (a: Exam, b: Exam): number =>
  a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date)

/** 读取本机考试安排；存储损坏时回退空列表，不抛错。 */
export function loadExams(): Exam[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(scopedStorageKey(EXAM_KEY))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((entry) => normalizeExam(entry))
      .filter((entry): entry is Exam => Boolean(entry))
      .sort(examSort)
  } catch {
    return []
  }
}

/** 写回本机考试安排；配额满 / 被禁用时返回 { ok: false }，由页面提示。 */
export function persistExams(list: Exam[]): { ok: boolean; error: string } {
  if (typeof localStorage === 'undefined') return { ok: false, error: '当前环境不支持本地存储' }
  try {
    localStorage.setItem(scopedStorageKey(EXAM_KEY), JSON.stringify(list.slice().sort(examSort)))
    return { ok: true, error: '' }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '本地存储写入失败' }
  }
}

/** 距考试天数（今天为 0，已过期为负数）。 */
export function examDaysUntil(date: string, now: Date = new Date()): number {
  const target = new Date(`${date}T00:00:00`)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target.getTime() - today.getTime()) / DAY_MS)
}

export interface ExamCourseConflict {
  exam: Exam
  course: Course
  date: string
}

/** 考试与当天课程时间段重叠（按自然日换算教学周 / 星期）即记为冲突。 */
export function examCourseConflicts(exams: Exam[], courses: Course[]): ExamCourseConflict[] {
  const out: ExamCourseConflict[] = []
  exams.forEach((exam) => {
    const date = new Date(`${exam.date}T00:00:00`)
    if (Number.isNaN(date.getTime())) return
    const targetWeek = teachingWeekOf(date)
    const day = date.getDay() === 0 ? 7 : date.getDay()
    const startMin = parseClock(exam.time)
    const endMin = exam.endTime ? parseClock(exam.endTime) : startMin + 90
    courses.forEach((course) => {
      if (course.day !== day) return
      if (targetWeek && !activeInWeek(course, targetWeek)) return
      const range = slotRange(course.s, course.span)
      if (startMin < range.endMin && endMin > range.startMin) {
        out.push({ exam, course, date: exam.date })
      }
    })
  })
  return out
}
