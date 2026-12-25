export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; tokens: InlineToken[] }
  | { type: 'em'; tokens: InlineToken[] }
  | { type: 'link'; href: string; tokens: InlineToken[] }

export interface ListBlock {
  type: 'list'
  ordered: boolean
  items: InlineToken[][][]
}

export type BlockToken =
  | { type: 'paragraph'; tokens: InlineToken[] }
  | { type: 'heading'; level: number; tokens: InlineToken[] }
  | ListBlock
  | { type: 'blockquote'; tokens: InlineToken[] }
  | { type: 'code'; text: string }
  | { type: 'hr' }

export function parseInline(text: string): InlineToken[] {
  const pattern =
    /(`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))/g
  const tokens: InlineToken[] = []
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(text))) {
    if (match.index > cursor) tokens.push({ type: 'text', text: text.slice(cursor, match.index) })
    const raw = match[1]
    if (raw.startsWith('`')) {
      tokens.push({ type: 'code', text: match[2] })
    } else if (raw.startsWith('**') || raw.startsWith('__')) {
      tokens.push({ type: 'strong', tokens: parseInline(match[3] || match[4] || '') })
    } else if (raw.startsWith('*') || raw.startsWith('_')) {
      tokens.push({ type: 'em', tokens: parseInline(match[5] || match[6] || '') })
    } else {
      tokens.push({ type: 'link', href: match[8], tokens: parseInline(match[7]) })
    }
    cursor = match.index + raw.length
  }

  if (cursor < text.length) tokens.push({ type: 'text', text: text.slice(cursor) })
  return tokens
}

export function parseMarkdown(source: string): BlockToken[] {
  const lines = String(source || '').split(/\r?\n/)
  const blocks: BlockToken[] = []
  let index = 0

  const closeList = (list: ListBlock | null): void => {
    if (list) blocks.push(list)
  }

  while (index < lines.length) {
    const raw = lines[index]
    const trimmed = raw.trim()

    if (!trimmed) {
      index++
      continue
    }

    if (/^\s*```/.test(raw)) {
      const code: string[] = []
      index++
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        code.push(lines[index])
        index++
      }
      if (index < lines.length) index++
      blocks.push({ type: 'code', text: code.join('\n') })
      continue
    }

    const heading = raw.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, tokens: parseInline(heading[2]) })
      index++
      continue
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(raw)) {
      blocks.push({ type: 'hr' })
      index++
      continue
    }

    const quote = raw.match(/^>\s?(.*)$/)
    if (quote) {
      blocks.push({ type: 'blockquote', tokens: parseInline(quote[1]) })
      index++
      continue
    }

    const unordered = raw.match(/^\s*[-*+]\s+(.+)$/)
    const ordered = raw.match(/^\s*\d+[.)]\s+(.+)$/)
    if (unordered || ordered) {
      const list: ListBlock = { type: 'list', ordered: Boolean(ordered), items: [] }
      while (index < lines.length) {
        const current = lines[index]
        const item = current.match(ordered ? /^\s*\d+[.)]\s+(.+)$/ : /^\s*[-*+]\s+(.+)$/)
        if (item) {
          list.items.push([parseInline(item[1])])
          index++
          continue
        }
        if (list.items.length && /^\s{2,}\S/.test(current)) {
          list.items[list.items.length - 1].push(parseInline(current.trim()))
          index++
          continue
        }
        break
      }
      closeList(list)
      continue
    }

    blocks.push({ type: 'paragraph', tokens: parseInline(trimmed) })
    index++
  }

  return blocks
}
