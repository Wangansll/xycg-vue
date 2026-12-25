import schoolIntroRaw from '../data/kb-source/学校简介.txt?raw'
import schoolLeadersRaw from '../data/kb-source/学校领导.txt?raw'
import schoolHonorsRaw from '../data/kb-source/学校荣誉.txt?raw'
import collegesRaw from '../data/kb-source/学院设置.txt?raw'
import teachersRaw from '../data/kb-source/师资团队.txt?raw'
import identityRaw from '../data/kb-source/标识文化.txt?raw'
import calendarRaw from '../data/kb-source/最新校历.txt?raw'
import admissionRaw from '../data/kb-source/招生就业.txt?raw'
import mapRaw from '../data/kb-source/校园地图.txt?raw'
import orgRaw from '../data/kb-source/管理机构.txt?raw'
import noticesRaw from '../data/kb-source/通知公告.txt?raw'
import newsRaw from '../data/kb-source/学校要闻.txt?raw'
import sceneryRaw from '../data/kb-source/魅力校园.txt?raw'
import leaveRaw from '../data/kb-source/files/请假流程与材料.txt?raw'
import courseRaw from '../data/kb-source/files/通识通选选课通知.txt?raw'
import healthRaw from '../data/kb-source/files/新生体检须知.txt?raw'
import labRaw from '../data/kb-source/files/实验室安全准入.txt?raw'
import matchRaw from '../data/kb-source/files/学科竞赛通知.txt?raw'
import leagueRaw from '../data/kb-source/files/入团与社团.txt?raw'
import mindRaw from '../data/kb-source/files/心理普测操作说明.txt?raw'
import civilRaw from '../data/kb-source/files/校园文明行为规范.txt?raw'
import examRaw from '../data/kb-source/files/补缓考考试安排.txt?raw'
import bookRaw from '../data/kb-source/files/教材发放与订购.txt?raw'
import proofRaw from '../data/kb-source/files/在读证明模板.txt?raw'
import fraudRaw from '../data/kb-source/files/防范电信诈骗.txt?raw'
import scholarshipRaw from '../data/kb-source/files/校内奖学金评选方案.txt?raw'
import campusServicesRaw from '../data/kb-source/files/校园服务小贴士.txt?raw'
import campusArrivalRaw from '../data/kb-source/files/新生报到流程.txt?raw'
import libraryRaw from '../data/kb-source/files/图书馆入馆指南.txt?raw'
import schoolGuideRaw from '../data/kb-source/digests/school-guide.txt?raw'
import campusGuideRaw from '../data/kb-source/digests/campus-guide.txt?raw'
import docGuideRaw from '../data/kb-source/digests/doc-guide.txt?raw'
import aseanGuideRaw from '../data/kb-source/digests/asean-guide.txt?raw'
import geelyGuideRaw from '../data/kb-source/digests/geely-guide.txt?raw'
import learnGuideRaw from '../data/kb-source/digests/learn-guide.txt?raw'
import serviceGuideRaw from '../data/kb-source/digests/service-guide.txt?raw'
import kbDocIndex from '../data/kb-source/kb-doc-index.json'
import type { KbItem } from '../types/site'

export type KbDocBlock =
  | { kind: 'h2'; text: string }
  | { kind: 'h3'; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'note'; text: string }
  | { kind: 'contact'; name: string; lines: string[] }
  | { kind: 'image'; src: string; alt: string; caption?: string }

export interface KbDoc {
  id: string
  title: string
  url: string
  file: string
  kind: 'official' | 'file' | 'digest'
  source: string
  blocks: KbDocBlock[]
  text: string
}

export interface KbDocLink {
  doc: KbDoc
  /** 该条目对应的原文小节标题；为空表示从原文开头读。 */
  focus?: string
}

export interface KbTextBlock {
  kind: 'p' | 'h3' | 'note'
  text: string
}

const SOURCE_ROOT = `${import.meta.env.BASE_URL}img/wiki/`

const RAW_DOCS: { id: string; file: string; raw: string }[] = [
  { id: 'school-intro', file: '学校简介.txt', raw: schoolIntroRaw },
  { id: 'school-leaders', file: '学校领导.txt', raw: schoolLeadersRaw },
  { id: 'school-honors', file: '学校荣誉.txt', raw: schoolHonorsRaw },
  { id: 'colleges', file: '学院设置.txt', raw: collegesRaw },
  { id: 'teachers', file: '师资团队.txt', raw: teachersRaw },
  { id: 'identity', file: '标识文化.txt', raw: identityRaw },
  { id: 'calendar', file: '最新校历.txt', raw: calendarRaw },
  { id: 'admission', file: '招生就业.txt', raw: admissionRaw },
  { id: 'map', file: '校园地图.txt', raw: mapRaw },
  { id: 'org', file: '管理机构.txt', raw: orgRaw },
  { id: 'notices', file: '通知公告.txt', raw: noticesRaw },
  { id: 'news', file: '学校要闻.txt', raw: newsRaw },
  { id: 'scenery', file: '魅力校园.txt', raw: sceneryRaw },
  { id: 'leave', file: '请假流程与材料.txt', raw: leaveRaw },
  { id: 'course', file: '通识通选选课通知.txt', raw: courseRaw },
  { id: 'health', file: '新生体检须知.txt', raw: healthRaw },
  { id: 'lab', file: '实验室安全准入.txt', raw: labRaw },
  { id: 'match', file: '学科竞赛通知.txt', raw: matchRaw },
  { id: 'league', file: '入团与社团.txt', raw: leagueRaw },
  { id: 'mind', file: '心理普测操作说明.txt', raw: mindRaw },
  { id: 'civil', file: '校园文明行为规范.txt', raw: civilRaw },
  { id: 'exam', file: '补缓考考试安排.txt', raw: examRaw },
  { id: 'book', file: '教材发放与订购.txt', raw: bookRaw },
  { id: 'proof', file: '在读证明模板.txt', raw: proofRaw },
  { id: 'fraud', file: '防范电信诈骗.txt', raw: fraudRaw },
  { id: 'scholarship', file: '校内奖学金评选方案.txt', raw: scholarshipRaw },
  { id: 'campus-services', file: '校园服务小贴士.txt', raw: campusServicesRaw },
  { id: 'campus-arrival', file: '新生报到流程.txt', raw: campusArrivalRaw },
  { id: 'library', file: '图书馆入馆指南.txt', raw: libraryRaw },
  { id: 'school-guide', file: '学校概况资料汇编.txt', raw: schoolGuideRaw },
  { id: 'campus-guide', file: '校园生活指南.txt', raw: campusGuideRaw },
  { id: 'doc-guide', file: '办事指南文件汇编.txt', raw: docGuideRaw },
  { id: 'asean-guide', file: '东盟国家资料汇编.txt', raw: aseanGuideRaw },
  { id: 'geely-guide', file: '吉利专区资料汇编.txt', raw: geelyGuideRaw },
  { id: 'learn-guide', file: '学习成长资料汇编.txt', raw: learnGuideRaw },
  { id: 'service-guide', file: '学生服务说明.txt', raw: serviceGuideRaw },
]

const DOC_IMAGES: Record<string, KbDocBlock[]> = {
  identity: [
    {
      kind: 'image',
      src: `${SOURCE_ROOT}xiaohui.jpg`,
      alt: '广西民族大学相思湖学院校徽',
      caption: '校徽：篆体「相思湖」与建校年份 2002',
    },
    {
      kind: 'image',
      src: `${SOURCE_ROOT}xiaohui-zuhe.jpg`,
      alt: '校徽组合规范',
      caption: '校徽组合规范（学校官网「标识文化」页）',
    },
  ],
  calendar: [
    {
      kind: 'image',
      src: `${SOURCE_ROOT}xiaoli.jpg`,
      alt: '2026-2027 学年校历',
      caption: '2026-2027 学年校历原图（学校官网「最新校历」页）',
    },
  ],
  map: [
    {
      kind: 'image',
      src: `${SOURCE_ROOT}niaokan.jpg`,
      alt: '新校区鸟瞰图',
      caption: '新校区鸟瞰图（学校官网「校园地图」页）',
    },
  ],
}

/** 源码里的标题缺了「四、」，搬运时补成统一层级，正文一个字不改。 */
function normalizeHeading(line: string): string {
  return line.replace(/^、AI算法与数字资源建设$/, '四、AI算法与数字资源建设')
}

function isNoise(line: string): boolean {
  return (
    !line ||
    /^----/.test(line) ||
    /^[.。·…\s]+$/.test(line) ||
    /^（点击下载高清版本）$/.test(line) ||
    /\.(?:rar|jpe?g|png|pdf)$/i.test(line) ||
    /^共\d+条\s*\d+\/\d+$/.test(line) ||
    /^(上页|下页|尾页)$/.test(line)
  )
}

const HTML_ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&mdash;': '—',
  '&ndash;': '–',
  '&hellip;': '…',
}

function cleanLine(line: string): string {
  let next = line.replace(/^\uFEFF/, '').replace(/\u00a0/g, ' ')
  next = next.replace(/&(nbsp|amp|quot|#39|apos|lt|gt|mdash|ndash|hellip);/gi, (entity) => {
    return HTML_ENTITIES[entity.toLowerCase()] ?? entity
  })
  return next.replace(/[ \t]+/g, ' ').trim()
}

function isSectionHeading(line: string): boolean {
  return (
    /^[一二三四五六七八九十]+、/.test(line) ||
    /^（[一二三四五六七八九十]+）/.test(line) ||
    /^(学校领导：|师资力量)$/.test(line) ||
    /^(校训|校风|办学使命|教风|学风|相思湖学院精神)：/.test(line)
  )
}

/** 请假文件里的「一、学生应……」是条款不是章节，只把五个真正的章节提到目录。 */
const LEAVE_SECTIONS = new Set([
  '一、考勤管理办法',
  '二、请假条填写说明',
  '三、个人请假申请书模板',
  '四、家长知情同意书模板',
  '五、周末请假家长知情同意书',
])

/** 校内文件里的条款常写成「一、学生应……」，只有短标题才提升为章节。 */
function isFileSectionHeading(line: string): boolean {
  return /^[一二三四五六七八九十]+、/.test(line) && line.length <= 28 && !/[：，。；]/.test(line)
}

function headingKind(line: string): 'h2' | 'h3' {
  if (/^[一二三四五六七八九十]+、/.test(line) || /^师资力量$/.test(line)) return 'h2'
  return 'h3'
}

function parseContacts(lines: string[]): KbDocBlock[] {
  const blocks: KbDocBlock[] = []
  let current: { name: string; lines: string[] } | null = null
  const flush = (): void => {
    if (!current) return
    blocks.push({ kind: 'contact', name: current.name, lines: current.lines })
    current = null
  }
  for (const line of lines) {
    if (!line) continue
    if (/^(电话|办公室地址|地址)[:：]/.test(line)) {
      if (!current) current = { name: '联系方式', lines: [] }
      current.lines.push(line)
      continue
    }
    flush()
    current = { name: line, lines: [] }
  }
  flush()
  return blocks
}

function blockText(block: KbDocBlock): string {
  if (block.kind === 'image') return block.caption || block.alt
  if (block.kind === 'contact') return `${block.name}\n${block.lines.join('\n')}`
  return block.text
}

function parseDoc(id: string, file: string, raw: string): KbDoc {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n').map(cleanLine)
  let title = ''
  let url = ''
  let kind: KbDoc['kind'] = 'official'
  let source = ''
  const body: string[] = []
  for (const line of lines) {
    if (/^URL[:：]/.test(line)) {
      url = line.replace(/^URL[:：]\s*/, '').trim()
      continue
    }
    if (/^TITLE[:：]/.test(line)) {
      title = line.replace(/^TITLE[:：]\s*/, '').trim()
      continue
    }
    if (/^KIND[:：]/.test(line)) {
      const rawKind = line.replace(/^KIND[:：]\s*/, '').trim()
      if (rawKind === 'file' || rawKind === 'digest') kind = rawKind
      continue
    }
    if (/^SOURCE[:：]/.test(line)) {
      source = line.replace(/^SOURCE[:：]\s*/, '').trim()
      continue
    }
    body.push(normalizeHeading(line))
  }
  while (body.length && !body[0]) body.shift()
  while (body.length && !body[body.length - 1]) body.pop()

  const blocks: KbDocBlock[] = id === 'org' ? parseContacts(body) : []
  if (id !== 'org') {
    for (const line of body) {
      if (isNoise(line)) continue
      const isHeading =
        id === 'leave'
          ? LEAVE_SECTIONS.has(line)
          : kind === 'file'
            ? isFileSectionHeading(line)
            : isSectionHeading(line)
      if (isHeading) {
        blocks.push({ kind: headingKind(line), text: line })
      } else {
        blocks.push({ kind: 'p', text: line })
      }
    }
  }
  blocks.push(...(DOC_IMAGES[id] ?? []))
  if (id === 'admission') {
    blocks.unshift({
      kind: 'note',
      text: '该页仍写「8 个二级学院、42 个本科专业；截至 2022 年 5 月」，与《学校简介》的 13 个学院、49 个专业不是同一时点，引用时注意区分。',
    })
  }

  const text = blocks.map(blockText).join('\n\n')

  return { id, title, url, file, kind, source, blocks, text }
}

export const KB_DOCS: Record<string, KbDoc> = Object.fromEntries(
  RAW_DOCS.map((entry) => [entry.id, parseDoc(entry.id, entry.file, entry.raw)]),
)

/**
 * 条目 → 原文。只有确实能从官网源文件里找到对应内容时才挂原文，
 * 不拿新闻、招生页等不同口径的页面来冒充该条目的出处。
 */
const ENTRY_DOCS: Record<string, { doc: string; focus?: string }> = {
  'school-identity': { doc: 'school-intro' },
  'school-history': { doc: 'school-intro' },
  'school-location': { doc: 'school-intro', focus: '一、建设情况' },
  'school-scale': { doc: 'school-intro', focus: '一、建设情况' },
  'school-colleges': { doc: 'school-intro', focus: '二、学科专业' },
  'school-library': { doc: 'school-intro', focus: '一、建设情况' },
  'school-lab': { doc: 'school-intro', focus: '三、数字科技平台建设' },
  'school-research': { doc: 'school-intro', focus: '一、建设情况' },
  'school-ai': { doc: 'school-intro', focus: '四、AI算法与数字资源建设' },
  'school-talent': { doc: 'school-intro', focus: '五、产教融合特色人才培养' },
  'school-honor': { doc: 'school-honors' },
  'school-admission': { doc: 'admission' },
  'school-employment': { doc: 'school-intro', focus: '一、建设情况' },
  'school-contact': { doc: 'org' },
  'off-motto': { doc: 'identity' },
  'off-leaders': { doc: 'school-leaders' },
  'off-colleges': { doc: 'school-intro', focus: '二、学科专业' },
  'off-teachers': { doc: 'teachers' },
  'off-honors': { doc: 'school-honors' },
  'off-admission': { doc: 'admission' },
  'off-calendar': { doc: 'calendar' },
  'off-map': { doc: 'map' },
  'asean-school': { doc: 'school-intro', focus: '六、东盟合作' },
  'geely-rel': { doc: 'school-intro' },
  'doc-leave': { doc: 'leave' },
  'doc-course': { doc: 'course' },
  'doc-health': { doc: 'health' },
  'doc-lab': { doc: 'lab' },
  'doc-match': { doc: 'match' },
  'doc-league': { doc: 'league' },
  'doc-mind': { doc: 'mind' },
  'doc-civil': { doc: 'civil' },
  'doc-exam': { doc: 'exam' },
  'doc-book': { doc: 'book' },
  'doc-stamp': { doc: 'proof' },
  'doc-transcript': { doc: 'proof' },
  'school-anti-fraud': { doc: 'fraud' },
  'school-scholarship': { doc: 'scholarship' },
  'campus-shuttle': { doc: 'campus-services', focus: '一、校园观光车' },
  'campus-bus-stop': { doc: 'campus-services', focus: '一、校园观光车' },
  'campus-store': { doc: 'campus-services', focus: '三、天猫校园超市' },
  'svc-express': { doc: 'campus-services', focus: '二、温馨提示' },
  'campus-gate': { doc: 'campus-arrival' },
  'campus-transit': { doc: 'campus-arrival' },
  'library-borrow': { doc: 'library', focus: '二、资源宝藏：不止是纸质书！' },
}

const KB_DOC_INDEX = kbDocIndex as Record<string, { doc: string; focus?: string }>

export function docForKb(id: string): KbDocLink | undefined {
  const link = ENTRY_DOCS[id] ?? KB_DOC_INDEX[id]
  if (!link) return undefined
  const doc = KB_DOCS[link.doc]
  if (!doc) return undefined
  return { doc, focus: link.focus }
}

/** 只取条目对应的原文小节，避免同文档其他章节污染搜索结果。 */
function sectionText(doc: KbDoc, focus?: string): string {
  if (!focus) return doc.text
  const start = doc.blocks.findIndex(
    (block) => block.kind === 'h2' && (block.text === focus || block.text.startsWith(focus)),
  )
  if (start < 0) return doc.text
  let end = doc.blocks.length
  for (let index = start + 1; index < doc.blocks.length; index += 1) {
    if (doc.blocks[index].kind === 'h2') {
      end = index
      break
    }
  }
  return doc.blocks.slice(start, end).map(blockText).join('\n\n')
}

/** 搜索时把条目正文和对应原文小节一起算进去，避免只在摘要里找。 */
export function kbSearchText(item: KbItem): string {
  const link = docForKb(item.id)
  if (!link?.focus) return item.c
  return `${item.c}\n${sectionText(link.doc, link.focus)}`
}

function splitSentences(text: string): string[] {
  const matches = text.match(/[^。！？]+[。！？]?/g)
  return (matches ?? [text]).map((part) => part.trim()).filter(Boolean)
}

function groupSentences(text: string): string[] {
  const sentences = splitSentences(text)
  const paragraphs: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > 110) {
      paragraphs.push(current)
      current = sentence
    } else {
      current += sentence
    }
  }
  if (current) paragraphs.push(current)
  return paragraphs
}

/** 把「；一、」「；二）」这类挤在一段里的条款拆开，只断句，不改字。 */
function splitClauses(text: string): string[] {
  return text.split(
    /(?<=[；。])(?=(?:[一二三四五六七八九十]+、|[一二三四五六七八九十]+）|[（(][一二三四五六七八九十]+[）)]))/g,
  )
}

function paragraphize(text: string): string[] {
  const clauses = splitClauses(text)
  if (clauses.length > 1) return clauses.flatMap((clause) => groupSentences(clause))
  return groupSentences(text)
}

/**
 * 没有独立官网原文的条目，至少把摘要整理成可读段落；
 * 只做断句与分段，不补写事实。
 */
export function fallbackBlocks(input: string): KbTextBlock[] {
  let text = String(input || '').trim()
  const blocks: KbTextBlock[] = []
  const note = text.match(/^（据([^）]+)）/)
  if (note) {
    blocks.push({ kind: 'note', text: `据${note[1]}` })
    text = text.slice(note[0].length).trim()
  }

  const chunks = text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
  for (const chunk of chunks) {
    const lines = chunk
      .split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    if (lines.length > 1) {
      for (const line of lines) {
        if (isSectionHeading(line)) {
          blocks.push({ kind: 'h3', text: line })
        } else {
          for (const paragraph of paragraphize(line)) blocks.push({ kind: 'p', text: paragraph })
        }
      }
      continue
    }
    if (isSectionHeading(chunk)) {
      blocks.push({ kind: 'h3', text: chunk })
      continue
    }
    for (const paragraph of paragraphize(chunk)) blocks.push({ kind: 'p', text: paragraph })
  }
  return blocks
}

/** 阅读时长按中文 400 字/分钟粗算，仅作阅读预期，不参与事实判断。 */
export function readingMinutes(text: string): number {
  const length = text.replace(/\s/g, '').length
  return Math.max(1, Math.ceil(length / 400))
}
