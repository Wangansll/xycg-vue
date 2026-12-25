import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { buildSessionMarkdown, sanitizeFileName, useXiaoqiStore } from './xiaoqi'
import { streamAi } from '../api/llm'
import { useUserStore } from './user'
import { followUpFor } from '../types/xiaoqi'
import type { ChatMessage, ChatSession } from '../types/xiaoqi'

vi.mock('../api/llm', () => ({
  fetchModels: vi.fn(async () => ({ models: [], provider: 'cloud' })),
  fetchStatus: vi.fn(async () => ({ provider: 'cloud', configured: true })),
  requestAi: vi.fn(),
  streamAi: vi.fn(async () => ({
    content: '按这个顺序走就行。',
    provider: 'cloud',
    model: 'deepseek-flash',
  })),
}))

const SESSIONS_KEY = 'xycg_xq_sessions_v1'

const storage = new Map<string, string>()

function localStorageMock(): Storage {
  return {
    get length(): number {
      return storage.size
    },
    clear: () => storage.clear(),
    getItem: (key: string) => storage.get(key) ?? null,
    key: (index: number) => Array.from(storage.keys())[index] ?? null,
    removeItem: (key: string) => void storage.delete(key),
    setItem: (key: string, value: string) => void storage.set(key, value),
  }
}

const session: ChatSession = {
  id: 's1',
  title: '食堂几点开门',
  ts: 1730000000000,
  model: 'deepseek-flash',
  messages: [
    { id: 'm1', role: 'user', text: '食堂几点开门' },
    {
      id: 'm2',
      role: 'assistant',
      text: '七点开饭，去晚了自己看着办。',
      model: 'deepseek-flash',
      modelName: 'DeepSeek V4.1 Flash',
    },
  ],
}

function seed(): void {
  localStorage.setItem(SESSIONS_KEY, JSON.stringify([session]))
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', localStorageMock())
  vi.stubGlobal('window', { setTimeout, clearTimeout, setInterval, clearInterval })
  setActivePinia(createPinia())
  vi.mocked(streamAi).mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('xiaoqi store · renameSession', () => {
  it('重命名后标题 trim 并写入持久化', () => {
    seed()
    const store = useXiaoqiStore()
    store.renameSession('s1', '  周五的伙食调查  ')

    expect(store.sessions[0].title).toBe('周五的伙食调查')
    const persisted = JSON.parse(String(localStorage.getItem(SESSIONS_KEY))) as ChatSession[]
    expect(persisted[0].title).toBe('周五的伙食调查')
    expect(persisted[0].messages).toHaveLength(2)
  })

  it('空标题回退，保留原自动标题', () => {
    seed()
    const store = useXiaoqiStore()
    store.renameSession('s1', '   ')

    expect(store.sessions[0].title).toBe('食堂几点开门')
    const persisted = JSON.parse(String(localStorage.getItem(SESSIONS_KEY))) as ChatSession[]
    expect(persisted[0].title).toBe('食堂几点开门')
  })

  it('不存在的会话 id 不报错、不改列表', () => {
    seed()
    const store = useXiaoqiStore()
    store.renameSession('nope', '新标题')

    expect(store.sessions).toHaveLength(1)
    expect(store.sessions[0].title).toBe('食堂几点开门')
  })
})

describe('xiaoqi store · exportSession 的文本整理', () => {
  it('首行为标题，消息按角色分段，末尾附模型与导出时间', () => {
    const markdown = buildSessionMarkdown('食堂几点开门', session.messages, 'DeepSeek V4.1 Flash')

    expect(markdown.startsWith('# 食堂几点开门\n')).toBe(true)
    expect(markdown).toContain('**我**：食堂几点开门')
    expect(markdown).toContain('**小栖**：七点开饭，去晚了自己看着办。')
    expect(markdown).toContain('模型：DeepSeek V4.1 Flash')
    expect(markdown).toContain('导出时间：')
  })

  it('错误消息带标注，空文本消息跳过', () => {
    const list: ChatMessage[] = [
      { id: 'a', role: 'user', text: '帮我查成绩' },
      { id: 'b', role: 'assistant', text: '', pending: true },
      { id: 'c', role: 'assistant', text: 'AI 没接上', error: true },
    ]
    const markdown = buildSessionMarkdown('查成绩', list, 'DeepSeek V4 Pro')

    expect(markdown).not.toContain('**小栖**：\n')
    expect(markdown).toContain('**我**：帮我查成绩')
    expect(markdown).toContain('AI 没接上')
    expect(markdown).toContain('错误提示')
  })

  it('附图消息标注（附带图片）', () => {
    const markdown = buildSessionMarkdown(
      '看图说话',
      [{ id: 'a', role: 'user', text: '请看这张图', hasImage: true }],
      'DeepSeek V4 Pro',
    )

    expect(markdown).toContain('**我**：请看这张图（附带图片）')
  })
})

describe('xiaoqi store · 文件名清洗', () => {
  it('替换 Windows 非法字符并截断长度', () => {
    expect(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j')
    expect(sanitizeFileName('  标题  ')).toBe('标题')
    expect(sanitizeFileName('')).toBe('对话')
    expect(sanitizeFileName('很长的标题'.repeat(20))).toHaveLength(40)
  })
})

describe('xiaoqi store · 路线卡片', () => {
  it('问句里的站点和交通方式会挂到回答上', async () => {
    const store = useXiaoqiStore()
    await store.send('从3教骑共享电动车到3岭6栋怎么走')

    const answer = store.messages.find((message) => message.role === 'assistant')
    expect(answer?.mapStops).toEqual(['t3', 'd3-6'])
    expect(answer?.mapMode).toBe('ebike')
  })

  it('没提交通工具时按步行画路线', async () => {
    const store = useXiaoqiStore()
    await store.send('从图书馆到4岭食堂怎么走')

    const answer = store.messages.find((message) => message.role === 'assistant')
    expect(answer?.mapStops).toEqual(['lib', 'c4'])
    expect(answer?.mapMode).toBe('walk')
  })

  it('不是问路时不挂路线卡片', async () => {
    const store = useXiaoqiStore()
    await store.send('今天食堂吃什么')

    const answer = store.messages.find((message) => message.role === 'assistant')
    expect(answer?.mapStops).toEqual([])
  })
})

describe('xiaoqi · followUpFor 追问建议', () => {
  it('命中图书馆规则，给出续借与研讨间追问', () => {
    const ups = followUpFor('借书要在 30 天内归还，超期会限制续借。')
    expect(ups.map((item) => item.n)).toEqual(['续借规则', '研讨间预约'])
  })

  it('命中食堂与选课规则时去重且不超过 3 个', () => {
    const ups = followUpFor('食堂档口晚上七点关门，选课的话记得先看课表冲突。')
    expect(ups.length).toBeLessThanOrEqual(3)
    const names = ups.map((item) => item.n)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toContain('看今日菜单')
    expect(names).toContain('退改选边界')
  })

  it('报修与招聘分别命中对应追问', () => {
    expect(followUpFor('宿舍灯坏了可以在易校园里报修。').map((item) => item.n)).toEqual([
      '报修怎么提交',
      '急修场景',
    ])
    expect(followUpFor('吉利校招岗位要投简历，去 campus.geely.com。').map((item) => item.n)).toEqual([
      '简历怎么写',
      '截止时间管理',
    ])
  })

  it('无关键词命中时返回空数组（不渲染 chips）', () => {
    expect(followUpFor('今天天气不错，出去走走。')).toEqual([])
    expect(followUpFor('')).toEqual([])
  })
})

describe('xiaoqi store · 本机课表上下文', () => {
  function seedTimetable(): void {
    const user = useUserStore()
    user.saveProfile({ name: '张三', klass: '23计科4班' })
    user.setTimetable({
      list: [
        {
          id: 'course-1',
          n: '测试计量学',
          t: '王老师',
          r: '吉芯楼202',
          day: 4,
          s: 2,
          span: 1,
          w: [12],
          c: 'blue',
        },
      ],
      week: 12,
    })
  }

  it('聊天模式的明确课表问题才携带本机课表，且不写进会话', async () => {
    seedTimetable()
    const store = useXiaoqiStore()
    await store.send('这周课表')

    const payload = vi.mocked(streamAi).mock.calls[0][0]
    expect(payload.input.context).toContain('【本机课表 · 仅用于回答课表问题】')
    expect(payload.input.context).toContain('测试计量学')
    expect(payload.input.context).not.toContain('张三')
    expect(payload.input.context).not.toContain('23计科4班')

    const saved = String(localStorage.getItem(SESSIONS_KEY))
    expect(saved).not.toContain('测试计量学')
    expect(saved).not.toContain('【本机课表')
  })

  it('非课表问题和办事模式不携带本机课表', async () => {
    seedTimetable()
    const store = useXiaoqiStore()
    await store.send('图书馆几点开门')
    const normal = vi.mocked(streamAi).mock.calls[0][0]
    expect(normal.input.context || '').not.toContain('【本机课表')
    expect(normal.input.context || '').not.toContain('测试计量学')

    store.setMode('guide')
    await store.send('这周课表')
    const guide = vi.mocked(streamAi).mock.calls[1][0]
    expect(guide.scene).toBe('guide')
    expect(guide.input.context || '').not.toContain('【本机课表')
    expect(guide.input.context || '').not.toContain('测试计量学')
  })
})
