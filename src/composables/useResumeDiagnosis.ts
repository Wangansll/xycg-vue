import { computed, getCurrentInstance, onBeforeUnmount, ref } from 'vue'
import { parseMarkdown } from '../lib/markdown'
import type { BlockToken } from '../lib/markdown'
import { askCoach, friendlyAiError } from '../lib/coachAi'

const RESUME_SYSTEM = `你是校招简历教练，只诊断用户贴出的简历，不编造经历、项目、证书或数字。
规则：
1. 先给一句总评，再给一个 0-100 的“岗位匹配分”。这个分数只是诊断参考，不是录用概率。
2. 严格按这些 Markdown 小节输出：## 总评、## 匹配点、## 优先修改、## 改写示例、## 缺证据、## 下一步。
3. “优先修改”按重要性列 3 条，每条写成“问题 → 怎么改”，要能直接动手。
4. “改写示例”只改写简历里已有的内容，用结果导向和 STAR 结构；没有数字就写“建议补充真实数据”，禁止虚构。
5. “缺证据”只列目标岗位要求但简历没有证明的能力。
6. 不写“加强沟通能力”“提升综合素质”这类空话；不承诺面试或录用。
7. 中文，600-900 字，不要客套。`

/**
 * 简历诊断业务层：输入、校验、请求、结果、错误都在这里。
 * 页面只拿 state 和 action，不需要关心 Prompt 和模型回退。
 */
export function useResumeDiagnosis(defaultRole = '前端开发实习生') {
  const role = ref(defaultRole)
  const resumeText = ref('')
  const result = ref('')
  const error = ref('')
  const busy = ref(false)
  let controller: AbortController | null = null

  const chars = computed(() => resumeText.value.trim().length)
  const blocks = computed<BlockToken[]>(() => parseMarkdown(result.value))

  async function diagnose(): Promise<boolean> {
    if (busy.value) return false
    error.value = ''
    if (!role.value.trim()) {
      error.value = '先写目标岗位，不然没法判断匹配度。'
      return false
    }
    if (chars.value < 80) {
      error.value = '简历太短了，至少贴 80 个字：教育经历、项目、实习、技能都可以。'
      return false
    }

    controller?.abort()
    controller = new AbortController()
    busy.value = true
    result.value = ''
    try {
      result.value = await askCoach(
        [
          { role: 'system', content: RESUME_SYSTEM },
          {
            role: 'user',
            content: `目标岗位：${role.value.trim()}\n\n简历正文：\n${resumeText.value.trim()}`,
          },
        ],
        0.45,
        controller.signal,
      )
      return true
    } catch (reason) {
      if ((reason as Error)?.name !== 'AbortError') error.value = friendlyAiError(reason)
      return false
    } finally {
      busy.value = false
    }
  }

  function clear(): void {
    result.value = ''
    error.value = ''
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

  return { role, resumeText, result, error, busy, chars, blocks, diagnose, clear, abort }
}
