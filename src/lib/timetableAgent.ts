import { recognizeTimetableImage } from '../api/timetable'
import {
  colorOf,
  parseJsonLines,
  parseText,
  parseTimetableRows,
  prepareImportedCourses,
  type Course,
} from './timetable'

export interface TimetableAgentResult {
  ok: boolean
  count: number
  courses: Course[]
  bad: number
  error?: string
}

const TIMETABLE_WORD = /课表|课程表|课程安排|上课安排/
const IMAGE_WORD = /导入|录入|识别|写入|保存|存下|添加|整理|截图|图片|这张图|课程/

/** 只有用户带了图、并且问题明确围绕课表/导入时才走课表 Agent，普通图片问答仍交给模型。 */
export function isTimetableImportIntent(text: string, hasImage: boolean): boolean {
  if (!hasImage) return false
  const query = String(text || '').trim()
  if (!query) return false
  if (TIMETABLE_WORD.test(query)) return true
  return IMAGE_WORD.test(query) && /导入|录入|识别/.test(query)
}

/** 与课表页的截图导入共用同一套解析口径：先 JSON 行，再表格行，最后文本兜底。 */
export function parseTimetableOcr(raw: string): { list: Course[]; bad: string[] } {
  const value = String(raw || '').trim()
  if (!value) return { list: [], bad: [] }
  try {
    const json = parseJsonLines(value)
    if (json.list.length) return json
  } catch {
    // 模型偶尔会夹解释文字，继续走下面的表格/文本兜底
  }
  const pipe = parseTimetableRows(value)
  if (pipe.length) return { list: pipe, bad: [] }
  return parseText(value)
}

export function decorateAgentCourses(rows: Course[]): Course[] {
  return prepareImportedCourses(rows).map((course) => ({ ...course, c: colorOf(course.n) }))
}

export async function readTimetableFromImage(dataUrl: string): Promise<TimetableAgentResult> {
  try {
    const raw = await recognizeTimetableImage(dataUrl)
    const parsed = parseTimetableOcr(raw)
    const courses = decorateAgentCourses(parsed.list)
    if (!courses.length) {
      return { ok: false, count: 0, courses: [], bad: parsed.bad.length, error: '这张图没读出可导入的课程' }
    }
    return { ok: true, count: courses.length, courses, bad: parsed.bad.length }
  } catch (error) {
    return {
      ok: false,
      count: 0,
      courses: [],
      bad: 0,
      error: error instanceof Error ? error.message : String(error || '识别失败'),
    }
  }
}
