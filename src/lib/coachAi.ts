import { requestRaw } from '../api/llm'

const MODEL_IDS = ['deepseek-flash', 'deepseek-v4-pro']

/**
 * 求职助手统一走这里：先试主模型，失败再试备用模型。
 * 页面只负责布局，具体请求、错误文案都在业务层处理。
 */
export async function askCoach(
  messages: Array<{ role: string; content: string }>,
  temperature: number,
  signal: AbortSignal,
): Promise<string> {
  let lastError: unknown = null
  for (const model of MODEL_IDS) {
    try {
      const result = await requestRaw({ model, messages, temperature, web: false }, signal)
      if (result.content?.trim()) return result.content.trim()
      lastError = new Error('模型没有返回内容')
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error
      lastError = error
    }
  }
  throw lastError || new Error('AI 服务暂时不可用')
}

export function friendlyAiError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || '请求失败')
  if (/429|频繁|额度|limit|too many/i.test(message)) return '这一分钟问得有点密，等半分钟再试。'
  if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(message))
    return '网络断了，检查连接后重试。'
  return message
}
