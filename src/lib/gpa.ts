export interface GpaCourseInput {
  credit: number
  score: number
}

export const GPA_STORAGE_KEY = 'xycg.gpa.rows.v1'

export interface GpaResult {
  /** 有效课程数 */
  courses: number
  /** 有效总学分 */
  credits: number
  /** 学分加权平均分 */
  weighted: number
  /** 4.0 制加权绩点 */
  gpa: number
}

interface ScoreBand {
  min: number
  point: number
}

/** 国内高校常见的 4.0 分段，仅作估算，具体以教务处规则为准。 */
const BANDS: ScoreBand[] = [
  { min: 90, point: 4.0 },
  { min: 85, point: 3.7 },
  { min: 82, point: 3.3 },
  { min: 78, point: 3.0 },
  { min: 75, point: 2.7 },
  { min: 72, point: 2.3 },
  { min: 68, point: 2.0 },
  { min: 64, point: 1.5 },
  { min: 60, point: 1.0 },
]

export function gradePoint4(score: number): number {
  if (!Number.isFinite(score)) return 0
  const value = Math.max(0, Math.min(100, score))
  return BANDS.find((band) => value >= band.min)?.point ?? 0
}

export function calcGpa(courses: GpaCourseInput[]): GpaResult {
  const valid = courses.filter(
    (course) =>
      Number.isFinite(course.credit) &&
      course.credit > 0 &&
      Number.isFinite(course.score) &&
      course.score >= 0 &&
      course.score <= 100,
  )
  const credits = valid.reduce((total, course) => total + course.credit, 0)
  if (!credits) return { courses: 0, credits: 0, weighted: 0, gpa: 0 }
  const weighted = valid.reduce((total, course) => total + course.credit * course.score, 0) / credits
  const points = valid.reduce((total, course) => total + course.credit * gradePoint4(course.score), 0)
  return {
    courses: valid.length,
    credits,
    weighted,
    gpa: points / credits,
  }
}
