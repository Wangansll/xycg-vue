import { describe, expect, it } from 'vitest'
import { calcGpa, gradePoint4 } from './gpa'

describe('gpa', () => {
  it('maps scores to the common 4.0 bands', () => {
    expect(gradePoint4(96)).toBe(4)
    expect(gradePoint4(90)).toBe(4)
    expect(gradePoint4(89)).toBe(3.7)
    expect(gradePoint4(80)).toBe(3)
    expect(gradePoint4(60)).toBe(1)
    expect(gradePoint4(59.9)).toBe(0)
    expect(gradePoint4(Number.NaN)).toBe(0)
  })

  it('calculates credit-weighted average and GPA', () => {
    const result = calcGpa([
      { credit: 3, score: 90 },
      { credit: 1, score: 80 },
    ])
    expect(result.courses).toBe(2)
    expect(result.credits).toBe(4)
    expect(result.weighted).toBe(87.5)
    expect(result.gpa).toBe(3.75)
  })

  it('ignores courses with invalid credits or scores', () => {
    const result = calcGpa([
      { credit: 3, score: 90 },
      { credit: 0, score: 100 },
      { credit: 2, score: -1 },
      { credit: 2, score: 101 },
      { credit: Number.NaN, score: 80 },
    ])
    expect(result.courses).toBe(1)
    expect(result.credits).toBe(3)
    expect(result.weighted).toBe(90)
    expect(result.gpa).toBe(4)
  })

  it('returns zeroes when there are no valid courses', () => {
    expect(calcGpa([])).toEqual({ courses: 0, credits: 0, weighted: 0, gpa: 0 })
  })
})
