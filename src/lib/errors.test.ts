import { describe, expect, it } from 'vitest'
import { errorMessage } from './errors'

describe('errorMessage', () => {
  it('prefers the normalized Axios message', () => {
    expect(errorMessage({ userMessage: '接口不可用', message: 'raw' }, 'fallback')).toBe('接口不可用')
  })

  it('falls back to Error.message and then the default', () => {
    expect(errorMessage(new Error('boom'), 'fallback')).toBe('boom')
    expect(errorMessage(null, 'fallback')).toBe('fallback')
  })
})
