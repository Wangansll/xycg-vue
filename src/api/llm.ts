import type { AiModel, LlmPayload, LlmResponse, LlmStatus, WebRef } from '../types/xiaoqi'

const LLM_BASE = String(import.meta.env.VITE_LLM_BASE || '/api').replace(/\/+$/, '')

function llmUrl(path: string): string {
  return `${LLM_BASE}${path}`
}

// 服务端现在要求每个浏览器先领一张签名 Cookie 才允许调用模型接口。
// 这里只负责「一次领取 + 失效重领」，业务代码不需要关心。
let sessionReady = false
let sessionPending: Promise<void> | null = null

async function ensureSession(force = false): Promise<void> {
  if (sessionReady && !force) return
  if (sessionPending && !force) return sessionPending
  sessionPending = (async () => {
    const res = await fetch(`${LLM_BASE}/session`, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
    })
    sessionReady = res.ok
    if (!res.ok) throw new Error('会话初始化失败 HTTP ' + res.status)
  })().finally(() => {
    sessionPending = null
  })
  return sessionPending
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  await ensureSession()
  let response = await fetch(llmUrl(path), { ...options, cache: 'no-store', credentials: 'same-origin' })
  if (response.status === 401) {
    await ensureSession(true)
    response = await fetch(llmUrl(path), { ...options, cache: 'no-store', credentials: 'same-origin' })
  }
  return response
}

export async function fetchModels(): Promise<{ models: AiModel[]; provider?: string }> {
  const response = await apiFetch('/llm/models')
  if (!response.ok) throw new Error('HTTP ' + response.status)
  const data = (await response.json()) as { models?: AiModel[]; provider?: string }
  return { models: Array.isArray(data.models) ? data.models : [], provider: data.provider }
}

export async function fetchStatus(): Promise<LlmStatus> {
  const response = await apiFetch('/llm/status')
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return (await response.json()) as LlmStatus
}

export interface ChatRequest {
  scene: 'xiaoqi' | 'guide' | 'ocr.image' | 'ocr.text'
  input: { text: string; context?: string; image?: string | null }
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
  web?: boolean
  model?: string
}

/**
 * 老契约：调用方自带完整 messages。
 * 只剩求职面试/简历诊断在用，提示词待后续上收，接口本身仍有会话与限流护栏。
 */
export async function requestRaw(payload: LlmPayload, signal: AbortSignal): Promise<LlmResponse> {
  const response = await apiFetch('/llm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  const raw = await response.text()
  let data: LlmResponse
  try {
    data = JSON.parse(raw) as LlmResponse
  } catch (error) {
    throw new Error('接口返回不是 JSON', { cause: error })
  }
  if (!response.ok || !data.ok) throw new Error(data.error || 'HTTP ' + response.status)
  return data
}

export async function requestAi(payload: ChatRequest, signal: AbortSignal): Promise<LlmResponse> {
  const response = await apiFetch('/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  const raw = await response.text()
  let data: LlmResponse
  try {
    data = JSON.parse(raw) as LlmResponse
  } catch (error) {
    throw new Error('接口返回不是 JSON', { cause: error })
  }
  if (!response.ok || !data.ok) throw new Error(data.error || 'HTTP ' + response.status)
  return data
}

export interface StreamResult {
  content: string
  provider: string
  model: string
}

/** 一个 SSE 事件块里的 data 字段按规范用换行拼接，避免多行 JSON 被粘死。 */
export function parseSseData(block: string): string {
  return block
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
    .join('\n')
}

export async function streamAi(
  payload: ChatRequest,
  signal: AbortSignal,
  onDelta: (delta: string, meta: { provider?: string; model?: string }) => void,
): Promise<StreamResult> {
  const response = await apiFetch('/chat/stream', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })

  if (!response.ok) {
    let text = ''
    try {
      text = await response.text()
    } catch {
      /* 读取错误响应失败时使用状态码 */
    }
    let message = 'HTTP ' + response.status
    try {
      message = (JSON.parse(text) as { error?: string }).error || message
    } catch {
      /* 保留状态码 */
    }
    throw new Error(message)
  }
  if (!response.body?.getReader) throw new Error('浏览器不支持流式读取')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  let provider = 'cloud'
  let model = payload.model || ''

  const handleBlock = (block: string): void => {
    const data = parseSseData(block)
    if (!data || data === '[DONE]') return
    let event: LlmResponse
    try {
      event = JSON.parse(data) as LlmResponse
    } catch {
      return
    }
    if (event.ok === false) throw new Error(event.error || 'AI 返回失败')
    if (event.model) model = event.model
    if (event.provider) provider = event.provider
    if (event.delta) {
      full += event.delta
      onDelta(event.delta, { provider: event.provider, model: event.model })
    }
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const blocks = buffer.split(/\r?\n\r?\n/)
    buffer = blocks.pop() || ''
    for (const block of blocks) handleBlock(block)
  }
  if (buffer.trim()) handleBlock(buffer)

  if (!full) throw new Error('流式没有返回内容')
  return { content: full, provider, model }
}

export type { WebRef }
