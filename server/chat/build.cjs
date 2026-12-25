// server/chat/build.cjs —— 把「场景 + 用户输入」组装成上游 messages
// 提示词只存在这一层：前端拿不到，也无法覆盖。
const fs = require('fs')
const path = require('path')

const SCENES = new Set(['xiaoqi', 'guide', 'ocr.image', 'ocr.text'])
const MODELS = new Set(['deepseek-flash', 'deepseek-v4-pro'])
const MAX_TEXT = 2000
const MAX_OCR_TEXT = 60000
const MAX_CONTEXT = 8000
const MAX_HISTORY = 10
const MAX_HISTORY_ITEM = 4000
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024

const cache = new Map()

function load(name) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(__dirname, 'prompts', name + '.md')
  const text = fs.readFileSync(file, 'utf8').trim()
  cache.set(name, text)
  return text
}

function today() {
  const now = new Date(Date.now() + 8 * 3600 * 1000)
  const p = (n) => String(n).padStart(2, '0')
  return `${now.getUTCFullYear()}-${p(now.getUTCMonth() + 1)}-${p(now.getUTCDate())}`
}

function bad(status, code, message) {
  const e = new Error(message)
  e.status = status
  e.code = code
  return e
}

function clampText(value, max, field) {
  if (value == null) return ''
  if (typeof value !== 'string') throw bad(422, 'BAD_INPUT', `${field} 必须是字符串`)
  const text = value.trim()
  if (text.length > max) throw bad(413, 'TOO_LARGE', `${field} 超过 ${max} 字`)
  return text
}

function imageUrl(input) {
  const raw = input && input.image
  if (!raw) return ''
  if (typeof raw !== 'string') throw bad(422, 'BAD_INPUT', 'image 必须是字符串')
  if (!/^(data:image\/(png|jpe?g|webp);base64,|https:\/\/)/.test(raw)) {
    throw bad(422, 'BAD_INPUT', '图片格式不支持')
  }
  if (raw.startsWith('data:')) {
    const base64 = raw.slice(raw.indexOf(',') + 1)
    if ((base64.length * 3) / 4 > MAX_IMAGE_BYTES) throw bad(413, 'TOO_LARGE', '图片超过 1.5MB')
  }
  return raw
}

function historyList(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value.slice(-MAX_HISTORY)) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue
    const text = typeof item.content === 'string' ? item.content.trim() : ''
    if (!text) continue
    out.push({ role: item.role, content: text.slice(0, MAX_HISTORY_ITEM) })
  }
  return out
}

/**
 * @param {{ scene?: string, input?: any, history?: any[], web?: boolean }} body
 * @returns {{ messages: any[], model: string, temperature: number, web: boolean }}
 */
function build(body) {
  const scene = String((body && body.scene) || 'xiaoqi')
  if (!SCENES.has(scene)) throw bad(422, 'BAD_INPUT', 'scene 不在白名单内')

  const input = (body && body.input) || {}
  const text = clampText(input.text, scene === 'ocr.text' ? MAX_OCR_TEXT : MAX_TEXT, 'input.text')
  const context = clampText(input.context, MAX_CONTEXT, 'input.context')
  const image = imageUrl(input)
  const web = scene === 'xiaoqi' && body.web === true
  const history = historyList(body.history)

  if (!text && !image) throw bad(422, 'BAD_INPUT', 'input.text 不能为空')

  let system
  if (scene === 'xiaoqi' || scene === 'guide') {
    system = load('xiaoqi')
    if (scene === 'guide') system += '\n' + load('guide')
    system += web
      ? '\n本轮已开启联网。可以回答实时问题；网页来源由页面在回答下方展示，不要编 URL，也不要把旧网页说成今天。'
      : '\n本轮没有联网。实时天气、新闻、汇率、比分查不了，直接说明，不要编。'
    system += context
      ? ''
      : scene === 'guide'
        ? '\n本次没有检索到办事指南：直接回答“办事指南里没收录这一条”，建议去办事指南页或问辅导员，不要编流程、材料、地点或截止时间。'
        : '\n本次没有检索到校内资料：涉及校内具体数字、电话、时间、价格、地点时，直接说“公开资料里没有这一条”并指路；通用问题正常回答，不要编校内细节。'
    if (image) system += '\n用户本轮上传了图片；先看图再回答，图片里的文字、物体、颜色按实际描述，看不清就说看不清。'
    system += `\n今天是 ${today()}（北京时间）。`
  } else {
    system = load(scene)
  }

  const textPart = context ? `【校内资料】\n${context}\n\n【问题】${text || '请看这张图'}` : text || '请看这张图'
  const userContent = image
    ? [
        { type: 'text', text: textPart },
        { type: 'image_url', image_url: { url: image } },
      ]
    : textPart

  return {
    model: MODELS.has(body && body.model) ? body.model : 'deepseek-flash',
    temperature: scene.startsWith('ocr') ? 0.1 : 0.7,
    web,
    messages: [{ role: 'system', content: system }, ...history, { role: 'user', content: userContent }],
  }
}

module.exports = { build, SCENES }
