import { computed, reactive, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useSiteStore } from './site'
import { useUiStore } from './ui'
import { useUserStore } from './user'
import { buildRagContext, retrieveRag, type RagInputs, type RagSource } from '../lib/xqRag'
import { routeStopsFromText, routeModeFromText, routeModesFromText } from '../lib/campusRoute'
import { buildTimetableContext } from '../lib/xiaoqiTimetableContext'
import { compressImage } from '../lib/image'
import { isTimetableImportIntent, readTimetableFromImage } from '../lib/timetableAgent'
import { personalScopeId, scopedStorageKey } from '../lib/personalScope'
import { fetchModels, fetchStatus, requestAi, streamAi, type ChatRequest } from '../api/llm'
import type { AiModel, ChatImage, ChatMessage, ChatSession } from '../types/xiaoqi'

const SESSIONS_KEY = 'xycg_xq_sessions_v1'
const MODEL_KEY = 'xycg_xq_model'
const WEB_KEY = 'xycg_xq_web'
const FALLBACK_MODELS: AiModel[] = [
  { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash' },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
]

export interface SendOptions {
  reuse?: boolean
  image?: ChatImage | null
}

function readSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(scopedStorageKey(SESSIONS_KEY))
    const list = raw ? (JSON.parse(raw) as ChatSession[]) : []
    if (!Array.isArray(list)) return []
    return list.filter((session) => session?.id && Array.isArray(session.messages)).slice(0, 12)
  } catch {
    return []
  }
}

function readModel(): string {
  try {
    return localStorage.getItem(scopedStorageKey(MODEL_KEY)) || FALLBACK_MODELS[0].id
  } catch {
    return FALLBACK_MODELS[0].id
  }
}

function readWeb(): boolean {
  try {
    return localStorage.getItem(scopedStorageKey(WEB_KEY)) === '1'
  } catch {
    return false
  }
}

function persistSessions(sessions: ChatSession[]): void {
  try {
    localStorage.setItem(scopedStorageKey(SESSIONS_KEY), JSON.stringify(sessions))
  } catch {
    try {
      const slim = sessions.slice(0, 6).map((session) => ({
        ...session,
        messages: session.messages.slice(-6).map((message) => ({
          ...message,
          text: String(message.text || '').slice(0, 3000),
          img: '',
          fullImg: '',
        })),
      }))
      localStorage.setItem(scopedStorageKey(SESSIONS_KEY), JSON.stringify(slim))
    } catch {
      /* 本机存储满了，当前会话仍保留在内存 */
    }
  }
}

function newId(prefix: string): string {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}

function providerText(provider: string): string {
  if (provider === 'direct') return 'DeepSeek · 直连'
  if (provider === 'cloud') return 'DeepSeek · 云端'
  return 'DeepSeek · 未连接'
}

export function sanitizeFileName(name: string): string {
  const safe = String(name || '')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
  return safe || '对话'
}

export function buildSessionMarkdown(title: string, list: ChatMessage[], modelLabel: string): string {
  const lines: string[] = [`# ${sanitizeFileName(title)}`, '']
  for (const message of list) {
    const who = message.role === 'user' ? '我' : '小栖'
    const text = String(message.text || '').trim()
    if (!text) continue
    lines.push(`**${who}**：${text}${message.hasImage ? '（附带图片）' : ''}`)
    if (message.error) lines.push('', '> （此条为错误提示，不代表小栖的正常回答）')
    lines.push('')
  }
  const time = new Date().toLocaleString('zh-CN', { hour12: false })
  lines.push('---', '', `模型：${modelLabel} · 导出时间：${time}`)
  return lines.join('\n')
}

export const useXiaoqiStore = defineStore('xiaoqi', () => {
  const site = useSiteStore()
  const ui = useUiStore()
  const user = useUserStore()

  const sessions = ref<ChatSession[]>(readSessions())
  const messages = ref<ChatMessage[]>([])
  const currentSessionId = ref('')
  const busy = ref(false)
  const model = ref(readModel())
  const models = ref<AiModel[]>(FALLBACK_MODELS)
  const web = ref(readWeb())
  const provider = ref('cloud')
  const connectionError = ref('')
  const image = ref<ChatImage | null>(null)
  const initialized = ref(false)
  const mode = ref<'chat' | 'guide'>('chat')

  let abortController: AbortController | null = null
  let typeTimer: number | null = null
  let runCounter = 0

  /** 账号切换时中止旧账号请求、重载会话列表，避免旧回复写入新账号。 */
  function loadFromScope(): void {
    stop()
    runCounter += 1
    busy.value = false
    abortController = null
    sessions.value = readSessions()
    messages.value = []
    currentSessionId.value = ''
    image.value = null
    model.value = readModel()
    web.value = readWeb()
  }

  // 小栖 store 是懒加载的；只在它已存在时跟随账号作用域切换，避免 main.ts 静态引入整包 AI 代码。
  watch(personalScopeId, () => loadFromScope())

  const kbCount = computed(() => site.kbCount)
  const guideCount = computed(() => site.docs.length)
  const providerLabel = computed(() => providerText(provider.value))
  const statusText = computed(() =>
    mode.value === 'guide'
      ? `办事模式 · 只查 ${site.docs.length} 条指南 · 不接外部系统`
      : web.value
        ? '联网开着 · 校园事先查收录'
        : `校情 ${site.kbCount ?? '—'} 条 · 闲话也能接`,
  )
  const modelName = computed(() => {
    const found = models.value.find((item) => item.id === model.value)
    return found?.name || model.value || '模型'
  })

  function showToast(text: string): void {
    ui.showToast(text)
  }

  function setName(name: string): string {
    const found = models.value.find((item) => item.id === name)
    return found?.name || name || '模型'
  }

  function serializeMessage(message: ChatMessage): ChatMessage {
    return {
      role: message.role,
      text: String(message.text || '').slice(0, 20000),
      id: message.id,
      ts: message.ts,
      sources: message.sources || [],
      refs: message.refs || [],
      acts: message.acts || [],
      mapStops: message.mapStops || [],
      mapMode: message.mapMode || 'walk',
      error: Boolean(message.error),
      stopped: Boolean(message.stopped),
      model: message.model,
      modelName: message.modelName,
      provider: message.provider,
      web: Boolean(message.web),
      hasImage: Boolean(message.hasImage || message.img),
      img: String(message.img || ''),
    }
  }

  function saveCurrent(): void {
    if (!messages.value.length) return
    const id = currentSessionId.value || newId('x')
    currentSessionId.value = id
    // 已存在的会话保留用户改过的标题（重命名），只对全新会话自动取名
    const existed = sessions.value.find((session) => session.id === id)
    const firstUser = messages.value.find((message) => message.role === 'user')
    const autoTitle = String(firstUser?.text || '图片对话')
      .replace(/\s+/g, ' ')
      .slice(0, 28)
    const title = existed?.title || autoTitle
    const item: ChatSession = {
      id,
      title,
      ts: Date.now(),
      model: model.value,
      messages: messages.value.map(serializeMessage),
    }
    sessions.value = [item, ...sessions.value.filter((session) => session.id !== id)].slice(0, 12)
    persistSessions(sessions.value)
  }

  function fillActions(): void {
    for (let index = 0; index < messages.value.length; index++) {
      const message = messages.value[index]
      const previous = messages.value[index - 1]
      if (
        message.role === 'assistant' &&
        message.text &&
        !message.error &&
        !message.stopped &&
        (!message.acts || !message.acts.length) &&
        previous?.role === 'user'
      ) {
        message.acts = actionsFor(previous.text)
      }
    }
  }

  function loadSession(id: string): void {
    if (busy.value) {
      showToast('先停止当前回答，再切对话')
      return
    }
    const session = sessions.value.find((item) => item.id === id)
    if (!session) return
    currentSessionId.value = session.id
    messages.value = JSON.parse(JSON.stringify(session.messages || [])) as ChatMessage[]
    fillActions()
    model.value = session.model || model.value
  }

  function deleteSession(id: string): void {
    if (busy.value) {
      showToast('先停止当前回答，再删对话')
      return
    }
    sessions.value = sessions.value.filter((session) => session.id !== id)
    persistSessions(sessions.value)
    if (currentSessionId.value === id) {
      currentSessionId.value = ''
      messages.value = []
    }
  }

  function renameSession(id: string, title: string): void {
    const session = sessions.value.find((item) => item.id === id)
    if (!session) return
    const next = String(title || '')
      .trim()
      .slice(0, 40)
    if (!next || next === session.title) return
    session.title = next
    persistSessions(sessions.value)
    showToast('已重命名')
  }

  function exportSession(id?: string): void {
    const targetId = id || currentSessionId.value
    const session = targetId ? sessions.value.find((item) => item.id === targetId) : null
    if (!session && (id || !messages.value.length)) {
      showToast('没有可导出的对话')
      return
    }
    const title = session ? session.title : '未保存对话'
    const list: ChatMessage[] = session ? session.messages : messages.value
    const modelLabel = session ? setName(session.model || model.value) : modelName.value
    if (!list.length) {
      showToast('这个对话还没有内容')
      return
    }
    const markdown = buildSessionMarkdown(title, list, modelLabel)
    try {
      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `小栖对话-${sanitizeFileName(title)}.md`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      showToast('已导出 Markdown')
    } catch {
      showToast('导出失败，请重试')
    }
  }

  function stop(): void {
    if (typeTimer) {
      window.clearInterval(typeTimer)
      typeTimer = null
    }
    abortController?.abort()
  }

  function newChat(): void {
    stop()
    runCounter++
    busy.value = false
    abortController = null
    saveCurrent()
    messages.value = []
    currentSessionId.value = ''
    image.value = null
  }

  function toggleWeb(): void {
    if (busy.value) return
    web.value = !web.value
    try {
      localStorage.setItem(scopedStorageKey(WEB_KEY), web.value ? '1' : '0')
    } catch {
      /* ignore */
    }
    if (web.value) showToast('已开联网：实时问题会查网页，回答会慢一点')
  }

  function setModel(value: string): void {
    model.value = value
    try {
      localStorage.setItem(scopedStorageKey(MODEL_KEY), value)
    } catch {
      /* ignore */
    }
  }

  function setMode(value: 'chat' | 'guide'): void {
    mode.value = value === 'guide' ? 'guide' : 'chat'
    if (mode.value === 'guide') image.value = null
  }

  async function attachFile(file: File): Promise<void> {
    if (!file) return
    try {
      showToast('正在压缩图片…')
      image.value = await compressImage(file)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '图片处理失败')
    }
  }

  function removeImage(): void {
    image.value = null
  }

  function actionsFor(query: string): { n: string; u: string }[] {
    if (mode.value === 'guide') return [{ n: '查办事指南', u: '/campus?tab=guide' }]
    const source = String(query || '')
    const rules = [
      {
        re: /报修|维修|漏水|跳闸|没电|停电|插座|门锁|空调坏|不制冷|堵了/,
        acts: [{ n: '去服务大厅', u: '/service' }],
      },
      {
        re: /食堂|吃什么|好吃|档口|螺蛳粉|米粉|奶茶|咖啡|外卖|点餐/,
        acts: [{ n: '看食堂菜单', u: '/food' }],
      },
      {
        re: /怎么走|在哪|位置|导览|摆渡车|校车|医务室|超市|校门/,
        acts: [{ n: '打开校园导览', u: '/campus' }],
      },
      { re: /图书馆|借书|还书|续借|自习/, acts: [{ n: '查图书馆条目', u: '/campus' }] },
      { re: /教务|选课|成绩|考试|课表|学分/, acts: [{ n: '看课表工具', u: '/timetable' }] },
      { re: /校招|招聘|实习|求职|岗位/, acts: [{ n: '看吉利专区', u: '/geely' }] },
      { re: /东盟|泰国|越南|马来西亚|新加坡|印尼|汇率|签证|护照/, acts: [{ n: '去东盟专区', u: '/asean' }] },
      { re: /请假|补考|重修|医保|档案|证明|盖章|办事/, acts: [{ n: '查办事指南', u: '/campus?tab=guide' }] },
    ]
    const output: { n: string; u: string }[] = []
    const seen = new Set<string>()
    for (const rule of rules) {
      if (!rule.re.test(source)) continue
      for (const action of rule.acts) {
        if (seen.has(action.u) || output.length >= 2) continue
        seen.add(action.u)
        output.push(action)
      }
    }
    return output
  }

  // 系统提示词已上收到服务端：server/chat/prompts/xiaoqi.md 与 guide.md。
  // 这里不再保留任何 prompt 文本，前端只提交「场景 + 输入 + 最近几轮」。

  function friendly(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error || '请求失败')
    if (/429|频繁|额度|limit|too many/i.test(message))
      return '这一分钟问得有点密，等半分钟再试；联网和看图更占额度。'
    if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(message))
      return '网络断了，检查连接后重试。'
    return message
  }

  function connHint(): string {
    if (location.protocol === 'file:') {
      return '你现在是直接双击 HTML 打开的；请用 http://127.0.0.1:5174/xiaoqi 打开，不要双击文件。'
    }
    if (location.port && location.port !== '4173' && location.port !== '5174') {
      return `当前端口是 ${location.port}，不是 4173/5174；请改用开发服务器或 node server/index.cjs 的地址打开。`
    }
    return 'AI 服务没起来；请确认 npm run dev 或 npm start 正在运行，再刷新页面。'
  }

  function typeInto(message: ChatMessage, full: string, signal: AbortSignal, run: number): Promise<void> {
    return new Promise((resolve) => {
      let index = 0
      message.pending = true
      message.text = ''
      const finish = (stopped: boolean): void => {
        if (typeTimer) {
          window.clearInterval(typeTimer)
          typeTimer = null
        }
        message.pending = false
        if (stopped) message.stopped = true
        resolve()
      }
      if (signal.aborted || run !== runCounter) {
        finish(true)
        return
      }
      const timer = window.setInterval(() => {
        if (signal.aborted || run !== runCounter) {
          finish(true)
          return
        }
        index += 8
        message.text = full.slice(0, index)
        if (index >= full.length) {
          message.text = full
          finish(false)
        }
      }, 18)
      typeTimer = timer
      signal.addEventListener('abort', () => finish(true), { once: true })
    })
  }

  async function send(text: string, options: SendOptions = {}): Promise<boolean> {
    if (busy.value) return false
    const query = String(text ?? '').trim()
    const attached = options.image ?? image.value
    if (!query && !attached) {
      showToast('先输入问题，或者传张图')
      return false
    }

    const webSearch = mode.value === 'chat' && web.value
    const reuse = Boolean(options.reuse)
    const prior = messages.value.slice()
    if (reuse) prior.pop()
    const history = prior
      .filter(
        (message) =>
          (message.role === 'user' || message.role === 'assistant') && message.text && !message.error,
      )
      .slice(-12)
      .map((message): { role: 'user' | 'assistant'; content: string } => {
        if (message.role === 'user' && message.img) {
          return { role: 'user', content: `${message.text}（附图）` }
        }
        return { role: message.role === 'assistant' ? 'assistant' : 'user', content: message.text }
      })

    if (!reuse) {
      messages.value.push({
        id: newId('u'),
        role: 'user',
        text: query || '请看这张图',
        ts: Date.now(),
        img: attached?.thumb || '',
        fullImg: attached?.data || '',
        hasImage: Boolean(attached),
      })
    }

    // 课表识别 Agent：用户上传课表截图、本机课表还是空的，就直接读图并写入课表，
    // 不再只回一段“去课表页自己导”的文字。非空课表不自动覆盖，继续走普通对话。
    if (
      !reuse &&
      attached &&
      mode.value === 'chat' &&
      !(user.timetable.list || []).length &&
      isTimetableImportIntent(query, true)
    ) {
      image.value = null
      busy.value = true
      const controller = new AbortController()
      abortController = controller
      const run = ++runCounter
      const agentMessage = reactive<ChatMessage>({
        id: newId('a'),
        role: 'assistant',
        text: '',
        ts: Date.now(),
        pending: true,
        status: 'Agent 正在读取课表截图并整理课程…',
        sources: [],
        refs: [],
        acts: [],
        error: false,
        stopped: false,
        model: 'timetable-agent',
        modelName: '小栖 Agent',
        provider: 'local',
        web: false,
      })
      messages.value.push(agentMessage)
      try {
        const result = await readTimetableFromImage(attached.data)
        if (run !== runCounter) return false
        if (controller.signal.aborted) {
          agentMessage.stopped = true
          agentMessage.text = '已停止'
          return true
        }
        agentMessage.status = ''
        if (result.ok) {
          user.setTimetable({
            list: result.courses,
            week: Math.max(1, Math.min(16, user.timetable.week || 1)),
          })
          agentMessage.text =
            `已用「课表识别 Agent」读完截图并写入本机课表：共 ${result.count} 门课，按第 1–16 周导入。` +
            (result.bad ? `\n\n另有 ${result.bad} 行没认出来，建议打开课表核对一下。` : '') +
            '\n\n这是按截图识别出的课表，不是从教务系统同步的实时课表；调课、停课以教务通知为准。'
          agentMessage.acts = [{ n: '打开课表核对', u: '/timetable' }]
        } else {
          agentMessage.text =
            `课表识别 Agent 没能导入：${result.error || '没读出课程'}。\n\n` +
            '可以换一张更清晰的课表截图再试，或者去课表页用「导入」粘贴文字 / 选文件。'
          agentMessage.acts = [{ n: '去课表页导入', u: '/timetable' }]
        }
      } catch (error) {
        if (run !== runCounter) return false
        agentMessage.status = ''
        agentMessage.text =
          `课表识别 Agent 没能完成：${friendly(error)}。\n\n` +
          '可以稍后重试，或者去课表页用「导入」粘贴文字 / 选文件。'
        agentMessage.acts = [{ n: '去课表页导入', u: '/timetable' }]
      } finally {
        if (run === runCounter) {
          busy.value = false
          abortController = null
          agentMessage.pending = false
          agentMessage.status = ''
          saveCurrent()
        }
      }
      return true
    }

    // 办事模式只查办事指南；聊天模式跨百科、招聘、美食、地点全量检索。
    const guide = mode.value === 'guide'
    const ragInputs: RagInputs = guide
      ? { kb: site.docs, opportunities: [], dishes: [], shops: [], campus: null }
      : {
          kb: site.kb,
          opportunities: site.opportunities,
          dishes: site.dishes,
          shops: site.shops,
          campus: site.campus,
          foodSnapshot: site.snapshotDate,
        }
    const hits: RagSource[] = retrieveRag(ragInputs, query, { topK: 6, perType: 3 })
    const ragEmpty = hits.length === 0
    const mapStops = routeStopsFromText(query)
    const message = reactive<ChatMessage & { ragEmpty?: boolean }>({
      id: newId('a'),
      role: 'assistant',
      text: '',
      ts: Date.now(),
      pending: true,
      status: webSearch ? '联网检索中…' : '',
      sources: hits,
      refs: [],
      acts: [],
      mapStops: mapStops.length > 1 ? mapStops : [],
      mapMode: routeModeFromText(query),
      mapModes: routeModesFromText(query),
      error: false,
      stopped: false,
      model: model.value,
      modelName: setName(model.value),
      provider: provider.value,
      web: webSearch,
      ragEmpty,
    })
    messages.value.push(message)
    image.value = null
    busy.value = true
    const controller = new AbortController()
    abortController = controller
    const run = ++runCounter
    const signal = controller.signal

    try {
      const timetableContext = guide
        ? ''
        : buildTimetableContext(query, user.timetable.list || [], user.timetable.week || 1)
      const combinedContext = [timetableContext, hits.length ? buildRagContext(hits) : '']
        .filter(Boolean)
        .join('\n\n')
      // 服务端 build.cjs 限制 input.context ≤ 8000 字；课表优先保留，超出时截断尾部资料。
      const context =
        combinedContext.length > 7800
          ? combinedContext.slice(0, 7760) + '\n（上下文过长，已截断）'
          : combinedContext
      const payload: ChatRequest = {
        scene: guide ? 'guide' : 'xiaoqi',
        model: model.value,
        input: {
          text: query || '请看这张图',
          context,
          image: attached ? attached.data : null,
        },
        history,
        web: webSearch,
      }

      if (webSearch) {
        const result = await requestAi(payload, signal)
        if (run !== runCounter) return false
        message.status = ''
        message.refs = Array.isArray(result.refs) ? result.refs : []
        message.provider = result.provider || 'cloud'
        message.model = result.model || message.model
        message.modelName = setName(message.model || '')
        const full = String(result.content || '')
        if (!full) throw new Error('模型返回空内容')
        await typeInto(message, full, signal, run)
      } else {
        let streamed = null
        try {
          streamed = await streamAi(payload, signal, (delta, meta) => {
            if (run !== runCounter) return
            message.text += delta
            message.pending = true
            if (meta.provider) message.provider = meta.provider
          })
        } catch (error) {
          if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
          if (message.text) throw error
          const result = await requestAi(payload, signal)
          if (run !== runCounter) return false
          message.refs = Array.isArray(result.refs) ? result.refs : []
          message.provider = result.provider || 'cloud'
          message.model = result.model || message.model
          message.modelName = setName(message.model || '')
          const full = String(result.content || '')
          if (!full) throw new Error('模型返回空内容', { cause: error })
          await typeInto(message, full, signal, run)
        }
        if (streamed && run === runCounter) {
          message.text = streamed.content
          message.provider = streamed.provider || message.provider
          message.model = streamed.model || message.model
          message.modelName = setName(message.model || '')
          message.pending = false
        }
      }
    } catch (error) {
      if (run !== runCounter) return false
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        message.pending = false
        message.stopped = true
        if (!message.text) message.text = '已停止'
      } else {
        message.pending = false
        message.status = ''
        if (
          /Failed to fetch|NetworkError|Load failed|fetch failed/i.test(
            String(error instanceof Error ? error.message : ''),
          )
        ) {
          connectionError.value = '没有连上本地服务。' + connHint()
        }
        if (message.text) {
          message.text += '\n\n（回答中断：' + friendly(error) + '）'
        } else {
          message.error = true
          message.text =
            'AI 没接上：' + friendly(error) + '\n\n可以稍后重试；如果只是文字问题，把「联网」关掉再问也可以。'
        }
      }
    } finally {
      if (run === runCounter) {
        busy.value = false
        abortController = null
        if (!message.error && !message.stopped && message.text) message.acts = actionsFor(query)
        if (message.provider) provider.value = message.provider
        message.pending = false
        if (typeTimer) {
          window.clearInterval(typeTimer)
          typeTimer = null
        }
        saveCurrent()
      }
    }
    return true
  }

  async function regenerate(index: number): Promise<void> {
    if (busy.value) return
    let userIndex = index - 1
    while (userIndex >= 0 && messages.value[userIndex].role !== 'user') userIndex--
    if (userIndex < 0) return
    const user = messages.value[userIndex]
    const attached = user.fullImg
      ? { data: user.fullImg, thumb: user.img || user.fullImg, name: '图片', size: 0 }
      : null
    messages.value = messages.value.slice(0, userIndex + 1)
    currentSessionId.value = ''
    await send(user.text, { reuse: true, image: attached })
  }

  async function copyMessage(message: ChatMessage): Promise<void> {
    const text = String(message.text || '')
    if (!text) return
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text)
      } else {
        const textarea = document.createElement('textarea')
        textarea.value = text
        textarea.style.position = 'fixed'
        textarea.style.left = '-9999px'
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand('copy')
        textarea.remove()
      }
      showToast('已复制')
    } catch {
      showToast('复制失败')
    }
  }

  async function init(): Promise<void> {
    if (initialized.value) return
    initialized.value = true
    try {
      const result = await fetchModels()
      if (result.models.length) {
        models.value = result.models
        if (!models.value.some((item) => item.id === model.value)) {
          model.value = models.value[0].id
        }
      }
      if (result.provider) provider.value = result.provider
    } catch {
      models.value = FALLBACK_MODELS
    }

    try {
      const status = await fetchStatus()
      if (status.provider) provider.value = status.provider
      if (status.configured === false && status.provider !== 'cloud') {
        connectionError.value = 'DeepSeek Key 没配置：检查项目根目录 .env.local 里的 DS_KEY，再重启 AI 服务。'
      } else {
        connectionError.value = ''
      }
    } catch {
      provider.value = 'none'
      connectionError.value = '没有连上本地服务。' + connHint()
    }
  }

  async function retryConnection(): Promise<void> {
    connectionError.value = '正在重试…'
    initialized.value = false
    await init()
    if (!connectionError.value) showToast('连接正常')
  }

  return {
    sessions,
    messages,
    currentSessionId,
    busy,
    model,
    models,
    web,
    provider,
    connectionError,
    image,
    initialized,
    mode,
    kbCount,
    guideCount,
    providerLabel,
    statusText,
    modelName,
    init,
    loadFromScope,
    retryConnection,
    send,
    stop,
    newChat,
    loadSession,
    deleteSession,
    renameSession,
    exportSession,
    regenerate,
    toggleWeb,
    setModel,
    setMode,
    attachFile,
    removeImage,
    copyMessage,
    showToast,
  }
})
