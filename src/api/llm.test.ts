import { describe, expect, it } from 'vitest'
import { parseSseData } from './llm'

describe('parseSseData', () => {
  it('joins multiple data lines with a newline', () => {
    const block = 'data:{"ok":true,\ndata:"delta":"你"}\ndata:{"done":true}'

    expect(parseSseData(block)).toBe('{"ok":true,\n"delta":"你"}\n{"done":true}')
  })

  it('handles CRLF and one optional space after data:', () => {
    const block = 'data: {"ok":true}\r\ndata: [DONE]\r\n'

    expect(parseSseData(block)).toBe('{"ok":true}\n[DONE]')
  })
})
