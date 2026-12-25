import { apiFetch, requestAi, type ChatRequest } from './llm'

interface ExtractResponse {
  ok?: boolean
  text?: string
  error?: string
}

export interface TimetableImportResult {
  list: unknown[]
  bad: unknown[]
}

/** CSV / XLSX / XLS / ICS / TXT 交给本机服务端的 Python 课表解析器。 */
export async function importTimetableFile(file: File): Promise<TimetableImportResult> {
  const data = await readAsBase64(file)
  const response = await apiFetch('/timetable/import', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: file.name, data }),
  })
  const raw = await response.text()
  let body: { ok?: boolean; list?: unknown[]; bad?: unknown[]; error?: string }
  try {
    body = JSON.parse(raw) as typeof body
  } catch {
    throw new Error('文件解析接口返回不是 JSON')
  }
  if (!response.ok || !body.ok) {
    throw new Error(body.error || `文件解析失败（HTTP ${response.status}）`)
  }
  return {
    list: Array.isArray(body.list) ? body.list : [],
    bad: Array.isArray(body.bad) ? body.bad : [],
  }
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error || new Error('文件读取失败'))
    reader.readAsDataURL(file)
  })
}

/** 把 PDF / DOCX 交给本机服务端抽文字，扫描版 PDF 会明确提示改用图片识别。 */
export async function extractTimetableFile(file: File): Promise<string> {
  const data = await readAsBase64(file)
  const response = await apiFetch('/timetable/extract', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: file.name, data }),
  })
  const raw = await response.text()
  let body: ExtractResponse
  try {
    body = JSON.parse(raw) as ExtractResponse
  } catch {
    throw new Error('文件解析接口返回不是 JSON')
  }
  if (!response.ok || !body.ok || !body.text) {
    throw new Error(body.error || `文件解析失败（HTTP ${response.status}）`)
  }
  return body.text
}

/** 走本机已配置的视觉模型识别课表截图，返回模型原始 JSON 行，交给前端解析。 */
export async function recognizeTimetableImage(dataUrl: string): Promise<string> {
  return requestVision({
    scene: 'ocr.image',
    input: {
      text: '识别这张课表图片，按约定逐行输出 JSON，不要解释，不要合并相邻大节以外的课。',
      image: dataUrl,
    },
  })
}

/** PDF / DOCX 抽出的文字如果列顺序被拆散，让模型按同一格式重新整理。 */
export async function structureTimetableText(text: string): Promise<string> {
  return requestVision({
    scene: 'ocr.text',
    input: { text: text.slice(0, 60000) },
  })
}

async function requestVision(payload: ChatRequest): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 90000)
  try {
    const result = await requestAi(payload, controller.signal)
    if (!result.content?.trim()) throw new Error('模型没有返回识别内容')
    return result.content.trim()
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('识别超时，换一张更小的截图或更短的文字再试', { cause: error })
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}
