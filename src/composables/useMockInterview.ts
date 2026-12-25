import { computed, getCurrentInstance, onBeforeUnmount, ref } from 'vue'
import { parseMarkdown } from '../lib/markdown'
import type { BlockToken } from '../lib/markdown'
import { askCoach, friendlyAiError } from '../lib/coachAi'

export interface CoachMessage {
  role: 'assistant' | 'user'
  text: string
}

const MAX_QUESTIONS = 5

const INTERVIEW_SYSTEM = `你是校招模拟面试官，正在和一名学生做模拟面试。
规则：
1. 一次只问一个主问题，问完必须停，等学生回答；问题只写一句，不要用冒号、顿号或“比如”展开多个子项，不要自问自答。
2. 问题要贴合目标岗位和轮次，优先问项目深挖、基础能力、行为面；不要问隐私、家庭、婚育、外貌。
3. 学生每次回答后，先用 1-2 句给具体反馈：指出一个做得好的地方，再指出一个可以改进的地方，然后只问下一题。
4. 第 5 个回答之后不再提问，只输出“## 面试总评”，给 3 条改进和下一轮准备建议。
5. 不编造公司、岗位、薪资或录用结果；不承诺通过。
6. 中文，口语化，不要长清单；单次回复尽量不超过 220 字，最后的面试总评除外。
7. 如果一个问题包含多个点，只挑最关键的一个问，其余留到后续轮次。`

/**
 * 模拟面试业务层：五问一轮，答完即评，最后一次出总评。
 * 与页面 DOM 解耦，页面可以自由拼接输入区、对话区和操作区。
 */
export function useMockInterview(defaultRole = '前端开发实习生') {
  const role = ref(defaultRole)
  const round = ref('技术面')
  const messages = ref<CoachMessage[]>([])
  const started = ref(false)
  const finished = ref(false)
  const busy = ref(false)
  const error = ref('')
  const answer = ref('')
  const answered = ref(0)
  let controller: AbortController | null = null

  const canSubmit = computed(
    () => Boolean(answer.value.trim()) && !busy.value && started.value && !finished.value,
  )

  function blocksOf(text: string): BlockToken[] {
    return parseMarkdown(text)
  }

  async function start(): Promise<boolean> {
    if (busy.value) return false
    error.value = ''
    if (!role.value.trim()) {
      error.value = '先填目标岗位，面试官才知道该问什么。'
      return false
    }

    controller?.abort()
    controller = new AbortController()
    messages.value = []
    started.value = true
    finished.value = false
    answered.value = 0
    answer.value = ''
    busy.value = true
    try {
      const first = await askCoach(
        [
          { role: 'system', content: INTERVIEW_SYSTEM },
          {
            role: 'user',
            content: `目标岗位：${role.value.trim()}\n面试轮次：${round.value}\n请开始，先让我做 1 分钟自我介绍，只问这一句，不要展开子问题。`,
          },
        ],
        0.35,
        controller.signal,
      )
      messages.value.push({ role: 'assistant', text: first })
      return true
    } catch (reason) {
      if ((reason as Error)?.name !== 'AbortError') {
        error.value = friendlyAiError(reason)
        if (!messages.value.length) started.value = false
      }
      return false
    } finally {
      busy.value = false
    }
  }

  async function sendAnswer(): Promise<boolean> {
    const text = answer.value.trim()
    if (!text || busy.value || !started.value || finished.value) return false
    error.value = ''
    const wasAnswered = answered.value
    const nextAnswered = wasAnswered + 1
    messages.value.push({ role: 'user', text })
    answer.value = ''
    answered.value = nextAnswered
    busy.value = true

    try {
      const isFinal = nextAnswered >= MAX_QUESTIONS
      const transcript = messages.value.map((message) => ({
        role: message.role,
        content: message.text,
      }))
      const instruction = isFinal
        ? `这是第 ${nextAnswered} 个回答，也是最后一个回答。请只输出“## 面试总评”，给 3 条具体改进和下一轮准备建议，不要再提问。`
        : `这是第 ${nextAnswered} 个回答。请先用 1-2 句给具体反馈，再问下一个；只问一个主问题。`
      const response = await askCoach(
        [
          { role: 'system', content: INTERVIEW_SYSTEM },
          ...transcript,
          { role: 'user', content: instruction },
        ],
        0.35,
        controller?.signal || new AbortController().signal,
      )
      messages.value.push({ role: 'assistant', text: response })
      if (isFinal) finished.value = true
      return true
    } catch (reason) {
      if ((reason as Error)?.name === 'AbortError') return false
      messages.value.pop()
      answered.value = wasAnswered
      answer.value = text
      error.value = friendlyAiError(reason)
      return false
    } finally {
      busy.value = false
    }
  }

  function reset(): void {
    if (busy.value) return
    messages.value = []
    started.value = false
    finished.value = false
    error.value = ''
    answer.value = ''
    answered.value = 0
  }

  function abort(): void {
    controller?.abort()
    controller = null
  }

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      controller?.abort()
      controller = null
    })
  }

  return {
    role,
    round,
    messages,
    started,
    finished,
    busy,
    error,
    answer,
    answered,
    canSubmit,
    maxQuestions: MAX_QUESTIONS,
    blocksOf,
    start,
    sendAnswer,
    reset,
    abort,
  }
}
