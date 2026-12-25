// llm-direct.js —— 网页版直连 DeepSeek（把小程序完整版 LLM 代理搬过来）
//
// 小程序完整版的能力都在这一层：
//   - DeepSeek V4.1 Flash / V4 Pro
//   - 非流式 + SSE 真流式
//   - 联网搜索（服务端 tools，返回 url_citation）
//   - 看图（image_url data URL / https）
//   - 北京时间注入、消息清洗、40 条上下文上限
// 密钥只在服务端：优先 process.env.DS_KEY，其次同目录 .env.local。
// .env.local 不要打包、不要提交；静态服务也会拒绝点开它。
const fs = require('fs')
const path = require('path')
const https = require('https')
const http = require('http')

function loadEnv(file) {
  try {
    if (!fs.existsSync(file)) return
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    text.split(/\r?\n/).forEach((line) => {
      const s = line.trim()
      if (!s || s.charAt(0) === '#') return
      const i = s.indexOf('=')
      if (i < 1) return
      const k = s.slice(0, i).trim()
      let v = s.slice(i + 1).trim()
      if ((v.charAt(0) === '"' && v.charAt(v.length - 1) === '"') || (v.charAt(0) === "'" && v.charAt(v.length - 1) === "'")) {
        v = v.slice(1, -1)
      }
      if (k && !process.env[k]) process.env[k] = v
    })
  } catch (e) {}
}
loadEnv(path.join(__dirname, '.env.local'))

const DS_BASE = (process.env.DS_BASE || 'https://api.deepseek.com').replace(/\/$/, '')
const DS_KEY = process.env.DS_KEY || ''
const DS_MODELS = [
  { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', disabled: false },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', disabled: false },
]
const WEB_TOOL = { type: 'deepseek_web_search', name: 'deepseek_web_search' }

function ready() {
  return !!DS_KEY
}

function allowedModel(id) {
  return DS_MODELS.some((m) => m.id === id)
}

function todayCN() {
  const t = new Date(Date.now() + 8 * 3600 * 1000)
  const p = (n) => String(n).padStart(2, '0')
  return t.getUTCFullYear() + '-' + p(t.getUTCMonth() + 1) + '-' + p(t.getUTCDate()) + ' 星期' + '日一二三四五六'[t.getUTCDay()]
}

function injectToday(msgs, web) {
  if (!Array.isArray(msgs) || !msgs.length) return msgs
  const note =
    '【今天】' + todayCN() + '（北京时间）。凡说“今天/最近/最新”都以这个日期为基准。' +
    (web
      ? '搜索结果可能是网页快照：先核对页面上的发布日期，只有明确标注为今天或最近几天，才能当成“今天”讲；只翻到几个月前的旧页面就直说“没查到今天的，只找到 X 月 X 日的记录”，别拿旧闻冒充今天。'
      : '')
  const i = msgs.findIndex((m) => m && m.role === 'system' && typeof m.content === 'string')
  if (i >= 0) {
    if (msgs[i].content.indexOf('【今天】') < 0) {
      msgs[i] = Object.assign({}, msgs[i], { content: note + '\n\n' + msgs[i].content })
    }
    return msgs
  }
  return [{ role: 'system', content: note }].concat(msgs)
}

// 与小程序 server.js 的 cleanLLMContent 保持一致：
// 图片只收 data:image/(png|jpeg|webp) 或 https，单张 base64 封顶 1.5MB。
function cleanContent(c) {
  if (typeof c === 'string') return c.slice(0, 1000000)
  if (!Array.isArray(c)) return ''
  const parts = c
    .slice(0, 8)
    .map((p) => {
      if (!p || typeof p !== 'object') return null
      if (p.type === 'text') return { type: 'text', text: String(p.text || '').slice(0, 20000) }
      if (p.type === 'image_url' && p.image_url && typeof p.image_url.url === 'string') {
        const u = p.image_url.url
        if (!/^(data:image\/(png|jpe?g|webp);base64,|https:\/\/)/.test(u)) return null
        if (u.length > 1500000) return null
        return { type: 'image_url', image_url: { url: u } }
      }
      return null
    })
    .filter(Boolean)
  return parts.length ? parts : ''
}

function normalize(body) {
  const b = body || {}
  if (!Array.isArray(b.messages) || !b.messages.length) {
    const e = new Error('缺少 messages')
    e.status = 400
    throw e
  }
  const model = allowedModel(b.model) ? b.model : DS_MODELS[0].id
  const messages = injectToday(
    b.messages.slice(0, 40).map((m) => ({
      role: ['system', 'user', 'assistant'].indexOf(m && m.role) >= 0 ? m.role : 'user',
      content: cleanContent(m && m.content),
    })),
    b.web === true
  ).filter((m) => m.content && (typeof m.content === 'string' ? m.content.trim() : true))
  if (!messages.length) {
    const e = new Error('消息内容为空')
    e.status = 400
    throw e
  }
  return { model, messages, web: b.web === true }
}

function post(pathname, payload, timeout) {
  return new Promise((resolve, reject) => {
    const u = new URL(DS_BASE + pathname)
    const lib = u.protocol === 'https:' ? https : http
    const data = Buffer.from(JSON.stringify(payload), 'utf8')
    const req = lib.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method: 'POST',
        family: 4,
        headers: {
          'content-type': 'application/json',
          'content-length': data.length,
          authorization: 'Bearer ' + DS_KEY,
          accept: 'application/json',
          'accept-encoding': 'identity',
          'user-agent': 'xycg-vue/1',
        },
      },
      (up) => {
        const chunks = []
        up.on('data', (c) => chunks.push(c))
        up.on('end', () => {
          resolve({ status: up.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') })
        })
        up.on('error', reject)
        up.on('aborted', () => reject(new Error('DeepSeek 连接中断')))
      }
    )
    req.setTimeout(timeout || 90000, () => req.destroy(new Error('DeepSeek 超时')))
    req.on('error', reject)
    req.write(data)
    req.end()
  })
}

function transient(e) {
  return /超时|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|socket hang up|network|连接中断/i.test(String((e && e.message) || ''))
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function parseRefs(msg) {
  const out = []
  const seen = {}
  ;((msg && msg.annotations) || []).forEach((a) => {
    const c = a && a.url_citation
    if (!c || !c.url || seen[c.url]) return
    seen[c.url] = 1
    let host = ''
    try { host = new URL(c.url).host.replace(/^www\./, '') } catch (e) {}
    out.push({ t: String(c.title || host || '网页').slice(0, 80), src: host, u: c.url })
  })
  return out.slice(0, 8)
}

async function complete(body) {
  if (!ready()) {
    const e = new Error('AI 服务未配置 DS_KEY')
    e.status = 503
    throw e
  }
  const n = normalize(body)
  const payload = {
    model: n.model,
    messages: n.messages,
    stream: false,
    temperature: typeof body.temperature === 'number' ? Math.max(0, Math.min(2, body.temperature)) : 0.7,
    max_tokens: 4096,
  }
  if (n.web) payload.tools = [WEB_TOOL]
  let r
  try {
    r = await post('/chat/completions', payload, 90000)
  } catch (e) {
    if (!transient(e)) throw e
    await wait(350)
    r = await post('/chat/completions', payload, 90000)
  }
  if (r.status !== 200) {
    let msg = 'DeepSeek HTTP ' + r.status
    try {
      const j = JSON.parse(r.body)
      msg = (j && j.error && j.error.message) || msg
    } catch (e) {}
    const e = new Error(msg)
    e.status = r.status === 429 ? 429 : 502
    throw e
  }
  let j
  try { j = JSON.parse(r.body) } catch (e) {
    const er = new Error('DeepSeek 返回不是 JSON')
    er.status = 502
    throw er
  }
  const msg = (j.choices && j.choices[0] && j.choices[0].message) || {}
  const content = String(msg.content || '')
  if (!content) {
    const er = new Error('DeepSeek 返回空内容')
    er.status = 502
    throw er
  }
  return {
    ok: true,
    content,
    model: j.model || n.model,
    provider: 'direct',
    web: n.web,
    refs: parseRefs(msg),
  }
}

// SSE：DeepSeek 的 data 行逐段解析，只把 delta.content 交给网页。
// reasoning_content 是模型内部推理，不直接展示。
function stream(body, onDelta, signal) {
  return new Promise((resolve, reject) => {
    if (!ready()) {
      const e = new Error('AI 服务未配置 DS_KEY')
      e.status = 503
      reject(e)
      return
    }
    let n
    try { n = normalize(body) } catch (e) { reject(e); return }
    if (n.web) {
      const e = new Error('联网问答走非流式')
      e.status = 400
      reject(e)
      return
    }
    const payload = {
      model: n.model,
      messages: n.messages,
      stream: true,
      temperature: typeof body.temperature === 'number' ? Math.max(0, Math.min(2, body.temperature)) : 0.7,
      max_tokens: 4096,
    }
    const u = new URL(DS_BASE + '/chat/completions')
    const lib = u.protocol === 'https:' ? https : http
    const data = Buffer.from(JSON.stringify(payload), 'utf8')
    let settled = false
    const done = (fn, arg) => {
      if (settled) return
      settled = true
      fn(arg)
    }
    const req = lib.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method: 'POST',
        family: 4,
        headers: {
          'content-type': 'application/json',
          'content-length': data.length,
          authorization: 'Bearer ' + DS_KEY,
          accept: 'text/event-stream',
          'accept-encoding': 'identity',
          'user-agent': 'xycg-vue/1',
        },
      },
      (up) => {
        if (up.statusCode !== 200) {
          const chunks = []
          up.on('data', (c) => chunks.push(c))
          up.on('end', () => {
            let msg = 'DeepSeek HTTP ' + up.statusCode
            try {
              const j = JSON.parse(Buffer.concat(chunks).toString('utf8'))
              msg = (j && j.error && j.error.message) || msg
            } catch (e) {}
            const er = new Error(msg)
            er.status = up.statusCode === 429 ? 429 : 502
            done(reject, er)
          })
          return
        }
        let buf = ''
        let model = n.model
        let got = false
        up.setEncoding('utf8')
        up.on('data', (chunk) => {
          buf += chunk
          const lines = buf.split(/\r?\n/)
          buf = lines.pop() || ''
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]
            if (line.indexOf('data:') !== 0) continue
            const raw = line.slice(5).trim()
            if (!raw || raw === '[DONE]') continue
            let j
            try { j = JSON.parse(raw) } catch (e) { continue }
            if (j.model) model = j.model
            const d = j.choices && j.choices[0] && j.choices[0].delta
            const txt = d && d.content
            if (txt) {
              got = true
              onDelta(String(txt), model)
            }
          }
        })
        up.on('end', () => {
          if (!got) {
            const er = new Error('DeepSeek 流式返回空内容')
            er.status = 502
            done(reject, er)
            return
          }
          done(resolve, { model })
        })
        up.on('error', (e) => done(reject, e))
      }
    )
    req.setTimeout(45000, () => req.destroy(new Error('DeepSeek 流式超时')))
    req.on('error', (e) => done(reject, e))
    if (signal) {
      if (signal.aborted) {
        req.destroy(new Error('已停止'))
      } else {
        signal.addEventListener('abort', () => { try { req.destroy(new Error('已停止')) } catch (e) {} }, { once: true })
      }
    }
    req.write(data)
    req.end()
  })
}

function status() {
  return {
    provider: ready() ? 'direct' : 'none',
    base: DS_BASE,
    configured: ready(),
    models: DS_MODELS.map((m) => Object.assign({}, m)),
  }
}

function models() {
  return DS_MODELS.map((m) => Object.assign({}, m))
}

module.exports = { ready, complete, stream, status, models, DS_MODELS, normalize, cleanContent, injectToday }
