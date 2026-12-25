import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useXiaoqiStore } from './xiaoqi'
import { useUserStore } from './user'
import { recognizeTimetableImage } from '../api/timetable'
import { streamAi } from '../api/llm'

vi.mock('../api/llm', () => ({
  fetchModels: vi.fn(async () => ({ models: [], provider: 'local' })),
  fetchStatus: vi.fn(async () => ({ provider: 'local', configured: true })),
  requestAi: vi.fn(),
  streamAi: vi.fn(async () => ({
    content: '这是普通模型回答。',
    provider: 'local',
    model: 'deepseek-flash',
  })),
}))

vi.mock('../api/timetable', () => ({
  recognizeTimetableImage: vi.fn(async () =>
    [
      JSON.stringify({ n: '嵌入式综合设计', day: 3, s: '01-04小节', r: '吉芯楼202', w: '第17周' }),
      JSON.stringify({ n: '软件工程', day: 2, s: '01-02小节', r: '吉芯楼103', w: '第17周' }),
    ].join('\n'),
  ),
}))

const storage = new Map<string, string>()
function localStorageMock(): Storage {
  return {
    get length() {
      return storage.size
    },
    clear: () => storage.clear(),
    getItem: (key: string) => storage.get(key) ?? null,
    key: (index: number) => Array.from(storage.keys())[index] ?? null,
    removeItem: (key: string) => void storage.delete(key),
    setItem: (key: string, value: string) => void storage.set(key, value),
  }
}

const picture = {
  data: 'data:image/png;base64,AAAA',
  thumb: 'data:image/png;base64,AAAA',
  name: '课表.png',
  size: 16,
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', localStorageMock())
  vi.stubGlobal('window', { setTimeout, clearTimeout, setInterval, clearInterval })
  setActivePinia(createPinia())
  vi.mocked(recognizeTimetableImage).mockClear()
  vi.mocked(streamAi).mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('小栖 · 课表识别 Agent', () => {
  it('课表为空时，上传课表截图会直接识别并写入本机课表，而不是只回文字', async () => {
    const chat = useXiaoqiStore()
    const user = useUserStore()
    expect(user.timetable.list).toHaveLength(0)

    await chat.send('帮我把这张课表导进去', { image: picture })

    expect(recognizeTimetableImage).toHaveBeenCalledTimes(1)
    expect(streamAi).not.toHaveBeenCalled()
    expect(user.timetable.list.map((x) => x.n).sort()).toEqual(['嵌入式综合设计', '软件工程'].sort())
    expect(
      user.timetable.list.every(
        (x) => x.w.join(',') === Array.from({ length: 16 }, (_, i) => i + 1).join(','),
      ),
    ).toBe(true)
    const answer = chat.messages[chat.messages.length - 1]
    expect(answer.role).toBe('assistant')
    expect(answer.text).toContain('课表识别 Agent')
    expect(answer.text).toContain('共 2 门课')
    expect(answer.acts).toEqual([{ n: '打开课表核对', u: '/timetable' }])
    expect(answer.modelName).toBe('小栖 Agent')
    expect(answer.pending).toBe(false)
  })

  it('已有课表时不会自动覆盖，仍交给普通对话', async () => {
    const chat = useXiaoqiStore()
    const user = useUserStore()
    user.setTimetable({
      list: [{ id: 'old', n: '旧课', t: '', r: '', day: 1, s: 1, span: 1, w: [1], c: 'blue' }],
      week: 3,
    })

    await chat.send('看看这张课表', { image: picture })

    expect(recognizeTimetableImage).not.toHaveBeenCalled()
    expect(streamAi).toHaveBeenCalledTimes(1)
    expect(user.timetable.list.map((x) => x.n)).toEqual(['旧课'])
  })

  it('识别不到课程时会说明失败原因并给出课表页入口', async () => {
    vi.mocked(recognizeTimetableImage).mockResolvedValueOnce('这张图不是课表，看不清')
    const chat = useXiaoqiStore()

    await chat.send('这张课表帮我录入', { image: picture })

    const answer = chat.messages[chat.messages.length - 1]
    expect(answer.text).toContain('课表识别 Agent 没能导入')
    expect(answer.acts).toEqual([{ n: '去课表页导入', u: '/timetable' }])
    expect(answer.pending).toBe(false)
  })
})
