import { describe, expect, it } from 'vitest'
import kbData from '../../public/data/kb.json'
import { KB_DOCS, docForKb, fallbackBlocks, kbSearchText, readingMinutes } from './kbDocs'
import type { KbItem } from '../types/site'

const items = kbData as KbItem[]

const schoolAi: KbItem = {
  id: 'school-ai',
  cat: 'school',
  line: 'school',
  t: 'AI 与大模型特色',
  c: '学校利用吉利星睿大模型基模算法开展语言科技与 AIGC 语料库建设。',
  tags: ['AI'],
  q: [],
}

describe('kbDocs', () => {
  it('keeps source metadata for official pages, internal files and digests', () => {
    expect(Object.keys(KB_DOCS)).toHaveLength(36)
    expect(KB_DOCS['school-intro']).toMatchObject({
      title: '学校简介',
      file: '学校简介.txt',
      kind: 'official',
    })
    expect(KB_DOCS['school-intro'].url).toContain('xxjj.htm')
    expect(KB_DOCS['leave']).toMatchObject({ kind: 'file', file: '请假流程与材料.txt' })
    expect(KB_DOCS['campus-guide']).toMatchObject({ kind: 'digest', file: '校园生活指南.txt' })
  })

  it('cleans html entities and dangling separator lines from copied pages', () => {
    expect(KB_DOCS['library'].kind).toBe('official')
    expect(KB_DOCS['library'].text).not.toMatch(/&nbsp;|\u00a0/)
    expect(KB_DOCS['library'].blocks.every((block) => block.kind !== 'p' || block.text.trim())).toBe(true)
    expect(KB_DOCS['leave'].text).not.toMatch(/^\.{6,}$/m)
  })

  it('keeps the leave document outline to five real sections', () => {
    const headings = KB_DOCS['leave'].blocks
      .filter((block) => block.kind === 'h2')
      .map((block) => (block.kind === 'h2' ? block.text : ''))
    expect(headings).toEqual([
      '一、考勤管理办法',
      '二、请假条填写说明',
      '三、个人请假申请书模板',
      '四、家长知情同意书模板',
      '五、周末请假家长知情同意书',
    ])
  })

  it('gives every encyclopedia entry a readable source document', () => {
    expect(items).toHaveLength(113)
    for (const item of items) {
      expect(docForKb(item.id), item.id).toBeTruthy()
    }
  })

  it('copies the whole school intro and repairs the missing section number', () => {
    const intro = KB_DOCS['school-intro']
    const headings = intro.blocks
      .filter((block) => block.kind === 'h2')
      .map((block) => (block.kind === 'h2' ? block.text : ''))

    expect(intro.text.length).toBeGreaterThan(2000)
    expect(headings).toContain('一、建设情况')
    expect(headings).toContain('四、AI算法与数字资源建设')
    expect(headings).toContain('六、东盟合作')
    expect(headings).not.toContain('、AI算法与数字资源建设')
  })

  it('points an entry at the matching original section', () => {
    const link = docForKb('school-ai')
    expect(link?.doc.id).toBe('school-intro')
    expect(link?.focus).toBe('四、AI算法与数字资源建设')
  })

  it('routes campus, document and digest entries to their own documents', () => {
    expect(docForKb('campus-shuttle')?.doc.id).toBe('campus-services')
    expect(docForKb('campus-shuttle')?.focus).toBe('一、校园观光车')
    expect(docForKb('library-borrow')?.doc.id).toBe('library')
    expect(docForKb('doc-xueji')?.doc.id).toBe('doc-guide')
    expect(docForKb('asean-th')?.doc.kind).toBe('digest')
  })

  it('groups the management offices into readable contacts', () => {
    const org = KB_DOCS['org']
    const contact = org.blocks.find((block) => block.kind === 'contact' && block.name === '教务处')
    expect(contact?.kind).toBe('contact')
    if (contact?.kind === 'contact') {
      expect(contact.lines.join(' ')).toContain('0771-4772509')
      expect(contact.lines.join(' ')).toContain('三教409、411')
    }
  })

  it('turns a one-paragraph entry into readable paragraphs without adding facts', () => {
    const blocks = fallbackBlocks('（据学校文件）第一句。第二句。第三句。\n\n另一段。')
    expect(blocks[0]).toEqual({ kind: 'note', text: '据学校文件' })
    expect(blocks.filter((block) => block.kind === 'p').length).toBeGreaterThanOrEqual(2)
    expect(blocks.map((block) => block.text).join('')).toContain('第三句。')
  })

  it('splits numbered clauses that were crammed into one paragraph', () => {
    const blocks = fallbackBlocks('前言。一、甲；二、乙；三）丙；四、丁。')
    expect(blocks.filter((block) => block.kind === 'p').length).toBeGreaterThanOrEqual(5)
    expect(blocks.map((block) => block.text).join('')).toContain('四、丁。')
  })

  it('includes the copied source in search and reading-time estimates', () => {
    expect(kbSearchText(schoolAi)).toContain('多模态语料库')
    expect(readingMinutes('字'.repeat(401))).toBe(2)
  })

  it('does not leak unrelated sections of the same document into search', () => {
    const offColleges: KbItem = {
      id: 'off-colleges',
      cat: 'official',
      line: 'official',
      t: '有哪些二级学院（含办公电话）',
      c: '官网「学院设置」列出 10 个学院及联系方式。',
      tags: [],
      q: [],
    }
    expect(kbSearchText(offColleges)).not.toContain('A100')
  })

  it('marks the outdated admission page as a 2022 snapshot', () => {
    const admission = KB_DOCS['admission']
    const note = admission.blocks[0]
    expect(note.kind).toBe('note')
    if (note.kind === 'note') expect(note.text).toContain('2022 年 5 月')
  })
})
