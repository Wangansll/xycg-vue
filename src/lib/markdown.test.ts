import { describe, expect, it } from 'vitest'
import { parseInline } from './markdown'

describe('parseInline', () => {
  it('parses strong text without stalling the event loop', () => {
    const tokens = parseInline('这是 **加粗** 测试')

    expect(tokens).toEqual([
      { type: 'text', text: '这是 ' },
      { type: 'strong', tokens: [{ type: 'text', text: '加粗' }] },
      { type: 'text', text: ' 测试' },
    ])
  })

  it('parses multiple inline forms in one string', () => {
    const tokens = parseInline('看 *斜体*、`代码` 和 [官网](https://example.com)')

    expect(tokens.map((token) => token.type)).toEqual(['text', 'em', 'text', 'code', 'text', 'link'])
    expect(tokens[5]).toEqual({
      type: 'link',
      href: 'https://example.com',
      tokens: [{ type: 'text', text: '官网' }],
    })
  })
})
