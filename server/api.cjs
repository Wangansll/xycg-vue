// server/api.cjs —— xycg-vue 内置 AI API
// 由 Vite 开发中间件和 server/index.cjs 共用；只在 Node 端运行，密钥不会进浏览器。
const http = require('http')
const https = require('https')
const path = require('path')
const fs = require('fs')
const os = require('os')
const crypto = require('crypto')
const { spawn } = require('child_process')
const direct = require('./llm-direct.cjs')
const { handleNews } = require('./news.cjs')
const mysqlDb = require('./mysql-db.cjs')
const { handleAuth } = require('./auth-mysql.cjs')
const { handleUserData } = require('./user-data.cjs')
const { handleFeedback } = require('./feedback.cjs')
const { handleAccount } = require('./account.cjs')
const { handleNewsMysql } = require('./news-mysql.cjs')
const session = require('./guard/session.cjs')
const rate = require('./guard/ratelimit.cjs')
const chatBuild = require('./chat/build.cjs')
const pdfParse = require('pdf-parse')
const mammoth = require('mammoth')

const CLOUD_BASE = (
  process.env.LLM_BASE || 'https://express-tmya-349409-13-1534701865.sh.run.tcloudbase.com'
).replace(/\/$/, '')
const CLOUD_ON = process.env.LLM_CLOUD !== '0'
const OLLAMA = process.env.OLLAMA_URL || 'http://127.0.0.1:11434'
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:7b'
const MAX_BODY = 12 * 1024 * 1024

const FALLBACK_MODELS = [
  { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', disabled: false },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', disabled: false },
]

const CORS_HEADERS = {
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, x-news-crawl-token',
  vary: 'Origin',
}

// 只允许本机页面跨端口调用，避免别的网站借浏览器使用本机 DeepSeek Key。
function corsFor(req) {
  const origin = String((req.headers && req.headers.origin) || '')
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return {}
  return Object.assign({}, CORS_HEADERS, { 'access-control-allow-origin': origin })
}

function sendJson(res, code, obj, extra) {
  const body = JSON.stringify(obj)
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    ...(res._cors || {}),
    ...(extra || {}),
  })
  res.end(body)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let buf = ''
    let size = 0
    let done = false
    const fail = (err) => {
      if (done) return
      done = true
      reject(err)
    }
    req.on('data', (c) => {
      if (done) return
      size += c.length
      if (size > MAX_BODY) {
        fail(
          Object.assign(new Error('请求体太大（图片请压到 1.5MB 以内，文件请压到 4MB 以内）'), {
            status: 413,
          }),
        )
        req.destroy()
        return
      }
      buf += c
    })
    req.on('end', () => {
      if (done) return
      done = true
      try {
        resolve(JSON.parse(buf || '{}'))
      } catch (e) {
        reject(Object.assign(new Error('请求不是 JSON'), { status: 400 }))
      }
    })
    req.on('error', (e) => fail(e))
  })
}

function hasImage(messages) {
  return (messages || []).some(
    (m) => Array.isArray(m && m.content) && m.content.some((p) => p && p.type === 'image_url'),
  )
}

function flattenMessages(messages) {
  return (messages || [])
    .map((m) => ({
      role: ['system', 'user', 'assistant'].indexOf(m && m.role) >= 0 ? m.role : 'user',
      content: Array.isArray(m && m.content)
        ? m.content
            .filter((p) => p && p.type === 'text')
            .map((p) => String(p.text || ''))
            .join('\n')
        : String((m && m.content) || ''),
    }))
    .filter((m) => m.content)
}

function cloudRequest(pathname, opt) {
  const o = opt || {}
  return new Promise((resolve, reject) => {
    const u = new URL(CLOUD_BASE + pathname)
    const lib = u.protocol === 'https:' ? https : http
    const payload = o.body == null ? null : Buffer.from(JSON.stringify(o.body), 'utf8')
    const req = lib.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method: o.method || 'POST',
        headers: Object.assign(
          {
            accept: 'application/json',
            'accept-encoding': 'identity',
            'user-agent': 'xycg-vue/1',
          },
          payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {},
          o.headers || {},
        ),
      },
      (up) => {
        const chunks = []
        up.on('data', (c) => chunks.push(c))
        up.on('end', () => {
          resolve({
            status: up.statusCode || 0,
            headers: up.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )
    req.setTimeout(o.timeout || 120000, () => req.destroy(new Error('云端 LLM 超时')))
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

async function cloudJson(pathname, body, timeout) {
  const r = await cloudRequest(pathname, { method: body == null ? 'GET' : 'POST', body, timeout })
  let j
  try {
    j = JSON.parse(r.body || '{}')
  } catch (e) {
    throw Object.assign(new Error('云端返回不是 JSON'), { status: r.status, body: r.body.slice(0, 200) })
  }
  if (r.status >= 400 || !j || j.ok === false) {
    const msg = (j && j.error) || '云端 HTTP ' + r.status
    throw Object.assign(new Error(msg), { status: r.status, cloud: j })
  }
  return j
}

function chatWithOllama(messages) {
  return new Promise((resolve, reject) => {
    const u = new URL('/api/chat', OLLAMA)
    const payload = JSON.stringify({
      model: OLLAMA_MODEL,
      messages,
      stream: false,
      options: { temperature: 0.6, num_ctx: 8192 },
    })
    const lib = u.protocol === 'https:' ? https : http
    const r = lib.request(
      {
        hostname: u.hostname,
        port: u.port || 80,
        path: u.pathname,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
        timeout: 120000,
      },
      (up) => {
        let body = ''
        up.setEncoding('utf8')
        up.on('data', (c) => (body += c))
        up.on('end', () => {
          if (up.statusCode >= 400) {
            reject(new Error('Ollama HTTP ' + up.statusCode + ' ' + body.slice(0, 160)))
            return
          }
          try {
            const j = JSON.parse(body)
            const content = (j && j.message && j.message.content) || ''
            if (!content) {
              reject(new Error('模型返回空内容'))
              return
            }
            resolve({ content, model: j.model || OLLAMA_MODEL })
          } catch (e) {
            reject(new Error('模型返回不是 JSON'))
          }
        })
      },
    )
    r.on('timeout', () => r.destroy(new Error('模型超时')))
    r.on('error', (e) => {
      if (e && (e.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(e.message || ''))) {
        reject(new Error('本地 Ollama 没启动，先运行 ollama serve'))
      } else {
        reject(e)
      }
    })
    r.write(payload)
    r.end()
  })
}

async function localAnswer(body, fallback) {
  if (hasImage(body.messages)) throw new Error('本地模型不支持看图，切回云端模型再试')
  const out = await chatWithOllama(flattenMessages(body.messages))
  return {
    ok: true,
    content: out.content,
    model: out.model,
    provider: 'local',
    fallback: !!fallback,
    refs: [],
    web: false,
  }
}

/** 老契约 /api/llm 的兜底护栏：调用方自带 messages，至少要挡住塞爆上下文和乱填模型。 */
const RAW_MODELS = new Set(['deepseek-flash', 'deepseek-v4-pro'])

function rawBodyError(body) {
  const list = body && body.messages
  if (!Array.isArray(list) || !list.length) return { status: 400, error: '缺少 messages' }
  if (list.length > 30) return { status: 413, error: '消息条数过多' }
  let total = 0
  for (const item of list) {
    const text = typeof item.content === 'string' ? item.content : JSON.stringify(item.content || '')
    if (text.length > 120000) return { status: 413, error: '单条消息过长' }
    total += text.length
  }
  if (total > 240000) return { status: 413, error: '消息总长度超限' }
  return null
}

function rawModel(body) {
  const name = String((body && body.model) || '')
  return RAW_MODELS.has(name) ? name : 'deepseek-flash'
}

async function handleLLM(req, res, preset) {
  let body
  if (preset) {
    body = preset
  } else {
    try {
      body = await readJson(req)
    } catch (e) {
      sendJson(res, e.status || 400, { ok: false, error: e.message })
      return
    }
  }
  const bodyError = rawBodyError(body)
  if (bodyError) {
    sendJson(res, bodyError.status, { ok: false, code: 'BAD_INPUT', error: bodyError.error })
    return
  }
  const model = rawModel(body)

  if (direct.ready()) {
    try {
      const j = await direct.complete(body)
      sendJson(res, 200, {
        ok: true,
        content: j.content,
        model: j.model || model,
        provider: 'direct',
        refs: j.refs || [],
        web: !!j.web,
      })
    } catch (e) {
      console.error('[llm]', e && (e.message || e))
      sendJson(res, e.status === 429 ? 429 : 502, { ok: false, error: e.message || 'DeepSeek 暂时不可用' })
    }
    return
  }

  if (!CLOUD_ON) {
    sendJson(res, 503, { ok: false, error: '没有配置 DS_KEY，云托管代理也已关闭' })
    return
  }
  try {
    const j = await cloudJson('/api/llm', body, 120000)
    sendJson(res, 200, {
      ok: true,
      content: String(j.content || ''),
      model: j.model || model,
      provider: 'cloud',
      refs: Array.isArray(j.refs) ? j.refs : [],
      web: !!j.web,
    })
  } catch (e) {
    sendJson(res, e.status === 429 ? 429 : 503, { ok: false, error: e.message || 'AI 服务不可用' })
  }
}

function sseHead(res) {
  res.statusCode = 200
  res.setHeader('content-type', 'text/event-stream; charset=utf-8')
  res.setHeader('cache-control', 'no-cache, no-transform')
  res.setHeader('connection', 'keep-alive')
  res.setHeader('x-accel-buffering', 'no')
  Object.entries(res._cors || {}).forEach(([k, v]) => res.setHeader(k, v))
  if (res.flushHeaders) res.flushHeaders()
}

function sendSSE(res, obj) {
  if (res.writableEnded || res.destroyed) return
  try {
    res.write('data:' + JSON.stringify(obj) + '\n\n')
  } catch (e) {
    /* client disconnected */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function writeChunks(res, content, meta) {
  const s = String(content || '')
  const step = 14
  for (let i = 0; i < s.length; i += step) {
    sendSSE(res, {
      ok: true,
      delta: s.slice(i, i + step),
      model: meta.model,
      provider: meta.provider || 'cloud',
    })
    await sleep(12)
  }
  sendSSE(res, { ok: true, delta: '', done: true, model: meta.model, provider: meta.provider || 'cloud' })
  sendSSE(res, { done: true, signal: '[DONE]' })
}

async function directNonStream(res, body) {
  try {
    const j = await direct.complete(body)
    sseHead(res)
    await writeChunks(res, j.content, { model: j.model, provider: 'direct', refs: j.refs || [] })
  } catch (e) {
    sseHead(res)
    sendSSE(res, { ok: false, error: e.message || 'DeepSeek 暂时不可用' })
  }
  try {
    res.end()
  } catch (e) {}
}

async function streamFallback(res, body, err) {
  try {
    if (!CLOUD_ON) throw err
    const j = await cloudJson('/api/llm', body, 120000)
    sseHead(res)
    await writeChunks(res, j.content, { model: j.model || body.model, provider: 'cloud', refs: j.refs || [] })
  } catch (e) {
    sseHead(res)
    sendSSE(res, { ok: false, error: e.message || 'AI 服务暂时不可用' })
  }
  try {
    res.end()
  } catch (e) {}
}

async function handleStream(req, res, preset) {
  let body
  if (preset) {
    body = preset
  } else {
    try {
      body = await readJson(req)
    } catch (e) {
      sendJson(res, e.status || 400, { ok: false, error: e.message })
      return
    }
  }
  const streamBodyError = rawBodyError(body)
  if (streamBodyError) {
    sendJson(res, streamBodyError.status, { ok: false, code: 'BAD_INPUT', error: streamBodyError.error })
    return
  }

  if (direct.ready()) {
    if (body.web || hasImage(body.messages)) {
      await directNonStream(res, body)
      return
    }
    try {
      sseHead(res)
      const ac = new AbortController()
      res.on('close', () => {
        if (!res.writableEnded) {
          try {
            ac.abort()
          } catch (e) {}
        }
      })
      const meta = await direct.stream(
        body,
        (delta, model) => {
          sendSSE(res, { ok: true, delta, model, provider: 'direct' })
        },
        ac.signal,
      )
      sendSSE(res, { ok: true, delta: '', done: true, model: meta.model, provider: 'direct' })
      sendSSE(res, { done: true, signal: '[DONE]' })
    } catch (e) {
      console.error('[stream]', e && (e.message || e))
      sendSSE(res, { ok: false, error: e.message || 'DeepSeek 流式失败' })
    }
    try {
      res.end()
    } catch (e) {}
    return
  }

  if (!CLOUD_ON) {
    sendJson(res, 503, { ok: false, error: '没有配置 DS_KEY，云托管代理也已关闭' })
    return
  }

  if (body.web || hasImage(body.messages)) {
    await streamFallback(res, body, new Error('走非流式'))
    return
  }

  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  const u = new URL(CLOUD_BASE + '/api/llm/stream')
  const lib = u.protocol === 'https:' ? https : http
  let settled = false
  let upReq = null

  const fail = (e) => {
    if (settled) return
    settled = true
    if (upReq) {
      try {
        upReq.destroy()
      } catch (x) {}
    }
    streamFallback(res, body, e)
  }

  upReq = lib.request(
    {
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': payload.length,
        accept: 'text/event-stream',
        'accept-encoding': 'identity',
        'user-agent': 'xycg-vue/1',
      },
    },
    (up) => {
      const ct = String(up.headers['content-type'] || '')
      if (up.statusCode !== 200 || !/event-stream/i.test(ct)) {
        const chunks = []
        up.on('data', (c) => chunks.push(c))
        up.on('end', () => {
          let msg = '云端流式连接失败'
          try {
            msg = JSON.parse(Buffer.concat(chunks).toString('utf8')).error || msg
          } catch (e) {}
          fail(new Error(msg))
        })
        return
      }
      settled = true
      sseHead(res)
      up.pipe(res)
      up.on('error', (e) => {
        sendSSE(res, { ok: false, error: e.message || 'AI 流中断' })
        try {
          res.end()
        } catch (x) {}
      })
      up.on('end', () => {
        try {
          res.end()
        } catch (e) {}
      })
    },
  )
  upReq.setTimeout(120000, () => upReq.destroy(new Error('云端流式超时')))
  upReq.on('error', fail)
  res.on('close', () => {
    if (!res.writableEnded && upReq) {
      try {
        upReq.destroy()
      } catch (e) {}
    }
  })
  upReq.write(payload)
  upReq.end()
}

async function handleTimetableExtract(req, res) {
  let body
  try {
    body = await readJson(req)
  } catch (e) {
    sendJson(res, e.status || 400, { ok: false, error: e.message })
    return
  }
  const name = String(body.name || '').slice(0, 120)
  const data = String(body.data || '').replace(/^data:[^;]+;base64,/, '')
  const ext = path.extname(name).toLowerCase()
  if (!data) {
    sendJson(res, 400, { ok: false, error: '文件内容为空' })
    return
  }
  let buffer
  try {
    buffer = Buffer.from(data, 'base64')
  } catch (e) {
    sendJson(res, 400, { ok: false, error: '文件编码不对' })
    return
  }
  if (buffer.length > 6 * 1024 * 1024) {
    sendJson(res, 413, { ok: false, error: '文件太大，请压到 6MB 以内' })
    return
  }
  try {
    let text = ''
    if (ext === '.pdf') {
      const parsed = await pdfParse(buffer)
      text = String(parsed.text || '')
    } else if (ext === '.docx') {
      const parsed = await mammoth.extractRawText({ buffer })
      text = String(parsed.value || '')
    } else {
      sendJson(res, 400, { ok: false, error: '只支持 PDF / DOCX 文件；其他文件请直接粘贴文本' })
      return
    }
    text = text.replace(/\r\n/g, '\n').trim()
    if (!text) {
      sendJson(res, 422, {
        ok: false,
        error:
          ext === '.pdf' ? '这份 PDF 没有文字层，可能是扫描件；请截图后用图片识别' : '没有从 DOCX 里读到文字',
      })
      return
    }
    sendJson(res, 200, { ok: true, text: text.slice(0, 120000), chars: text.length })
  } catch (e) {
    console.error('[timetable/extract]', e && (e.message || e))
    sendJson(res, 500, { ok: false, error: '文件解析失败：' + (e.message || '未知错误') })
  }
}

const TIMETABLE_FILE_EXTS = new Set(['.csv', '.xlsx', '.xls', '.ics', '.txt'])

function runTimetableParser(filePath) {
  return new Promise((resolve, reject) => {
    const python = process.env.TIMETABLE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
    const script = path.join(__dirname, 'timetable_parser.py')
    const child = spawn(python, [script, '--file', filePath], {
      cwd: __dirname,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(value)
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch (e) {}
      finish(new Error('文件解析超时，请换小一点的文件'))
    }, 60000)
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      finish(new Error('Python 启动失败：' + error.message))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0 && !stdout.trim()) {
        finish(new Error(stderr.trim() || '课表解析器退出码 ' + code))
        return
      }
      finish(null, { stdout, stderr })
    })
  })
}

async function handleTimetableImport(req, res) {
  let body
  try {
    body = await readJson(req)
  } catch (e) {
    sendJson(res, e.status || 400, { ok: false, error: e.message })
    return
  }
  const name = String(body.name || '').slice(0, 160)
  const ext = path.extname(name).toLowerCase()
  if (!TIMETABLE_FILE_EXTS.has(ext)) {
    sendJson(res, 400, {
      ok: false,
      error: '只支持 CSV / XLSX / XLS / ICS / TXT；PDF / DOCX 请用文件识别入口',
    })
    return
  }
  const data = String(body.data || '').replace(/^data:[^;]+;base64,/, '')
  if (!data) {
    sendJson(res, 400, { ok: false, error: '文件内容为空' })
    return
  }
  let buffer
  try {
    buffer = Buffer.from(data, 'base64')
  } catch (e) {
    sendJson(res, 400, { ok: false, error: '文件编码不对' })
    return
  }
  if (buffer.length > 8 * 1024 * 1024) {
    sendJson(res, 413, { ok: false, error: '文件超过 8MB' })
    return
  }
  const temp = path.join(
    os.tmpdir(),
    `xycg-timetable-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}${ext}`,
  )
  try {
    fs.writeFileSync(temp, buffer)
    const result = await runTimetableParser(temp)
    let parsed
    try {
      parsed = JSON.parse(result.stdout.trim())
    } catch (e) {
      throw new Error('解析器没有返回 JSON：' + (result.stderr.trim() || result.stdout.slice(0, 200)), {
        cause: e,
      })
    }
    if (!parsed || parsed.ok === false) {
      sendJson(res, 422, {
        ok: false,
        error: (parsed && parsed.error) || '没有识别到课程',
        bad: (parsed && parsed.bad) || [],
      })
      return
    }
    sendJson(res, 200, {
      ok: true,
      list: Array.isArray(parsed.list) ? parsed.list.slice(0, 500) : [],
      bad: Array.isArray(parsed.bad) ? parsed.bad.slice(0, 20) : [],
      meta: parsed.meta || {},
    })
  } catch (e) {
    console.error('[timetable/import]', e && (e.message || e))
    sendJson(res, 500, { ok: false, error: (e && e.message) || '文件解析失败' })
  } finally {
    try {
      fs.unlinkSync(temp)
    } catch (e) {}
  }
}

async function handleModels(res) {
  if (direct.ready()) {
    sendJson(res, 200, { ok: true, provider: 'direct', models: direct.models() })
    return
  }
  let models = FALLBACK_MODELS
  let provider = 'cloud'
  if (CLOUD_ON) {
    try {
      const j = await cloudJson('/api/llm/models', null, 8000)
      if (Array.isArray(j.models) && j.models.length) {
        models = j.models
        provider = 'cloud'
      }
    } catch (e) {
      console.error('[models]', e && (e.message || e))
    }
  }
  sendJson(res, 200, { ok: true, provider, models })
}

async function handleStatus(res) {
  if (direct.ready()) {
    sendJson(res, 200, Object.assign({ ok: true }, direct.status()))
    return
  }
  let provider = 'cloud'
  let models = FALLBACK_MODELS
  if (CLOUD_ON) {
    try {
      const j = await cloudJson('/api/llm/models', null, 6000)
      if (Array.isArray(j.models) && j.models.length) {
        models = j.models
        provider = 'cloud'
      }
    } catch (e) {}
  }
  sendJson(res, 200, {
    ok: true,
    provider,
    base: CLOUD_BASE,
    models,
    configured: false,
  })
}

/**
 * 会话 + 限流闸门。放在所有要花 token 的路由前面。
 * 返回会话对象表示放行，返回 null 表示已经写好响应、调用方直接 return true。
 */
const SID_RATE = 20 // 单会话每分钟
const SID_BURST = 8
const IP_RATE = 60 // 单 IP 每分钟
const IP_BURST = 20

function guardChat(req, res) {
  const sess = session.verify(req)
  if (!sess) {
    sendJson(res, 401, {
      ok: false,
      code: 'NO_SESSION',
      error: '会话已失效，请刷新页面后重试',
    })
    return null
  }
  const bySid = rate.take('s:' + sess.id, SID_RATE, SID_BURST)
  if (!bySid.ok) {
    sendJson(
      res,
      429,
      {
        ok: false,
        code: 'RATE_LIMITED',
        error: '这一分钟问得有点密，等十几秒再试',
        retryAfter: bySid.retryAfter,
      },
      { 'retry-after': String(bySid.retryAfter) },
    )
    return null
  }
  const byIp = rate.take('ip:' + session.clientIp(req), IP_RATE, IP_BURST)
  if (!byIp.ok) {
    sendJson(
      res,
      429,
      {
        ok: false,
        code: 'RATE_LIMITED',
        error: '当前网络请求过于频繁，稍后再试',
        retryAfter: byIp.retryAfter,
      },
      { 'retry-after': String(byIp.retryAfter) },
    )
    return null
  }
  return sess
}

function handleSession(req, res) {
  const s = session.create(req)
  const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket && req.socket.encrypted)
  sendJson(
    res,
    200,
    {
      ok: true,
      quota: { perMin: SID_RATE, burst: SID_BURST, ipPerMin: IP_RATE },
    },
    { 'set-cookie': session.cookieHeader(s.token, s.maxAge, secure) },
  )
}

/**
 * 新契约：前端只说「哪个场景、问了什么」，system 由服务端拼。
 * 老契约 /api/llm 里前端可以自带 messages，那条路径保留到阶段 C 结束。
 */
async function handleChat(req, res, stream) {
  let raw
  try {
    raw = await readJson(req)
  } catch (e) {
    sendJson(res, e.status || 400, { ok: false, code: 'BAD_INPUT', error: e.message })
    return
  }
  let built
  try {
    built = chatBuild.build(raw)
  } catch (e) {
    sendJson(res, e.status || 422, { ok: false, code: e.code || 'BAD_INPUT', error: e.message })
    return
  }
  if (stream) return handleStream(req, res, built)
  return handleLLM(req, res, built)
}

function handleHealth(res) {
  let upstream = 'down'
  if (direct.ready()) upstream = 'direct'
  else if (CLOUD_ON) upstream = 'cloud'
  else if (OLLAMA) upstream = 'ollama'
  let version = process.env.APP_VERSION || 'dev'
  try {
    version = require('../package.json').version || version
  } catch (e) {
    /* package.json 读不到就用默认值 */
  }
  let commit = process.env.XYCG_GIT_SHA || ''
  let release = process.env.XYCG_RELEASE || ''
  if (!commit || !release) {
    try {
      const revision = fs.readFileSync(path.resolve(__dirname, '../REVISION'), 'utf8').trim().split(/\s+/)
      if (!commit) commit = revision[0] || ''
      if (!release) release = revision[1] || ''
    } catch (e) {
      /* 无 REVISION 文件时为 unknown，不代表任意提交 */
    }
  }
  sendJson(res, 200, {
    ok: true,
    version,
    commit: commit || 'unknown',
    release,
    upstream,
    queue: 0,
    uptime: Math.round(process.uptime()),
  })
}

/**
 * 处理 /api/* 请求。返回 true 表示已接管，false 表示交给 Vite / 静态服务器。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @returns {boolean}
 */
function hasControlChars(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function handleApi(req, res) {
  let p
  try {
    p = decodeURIComponent((req.url || '/').split('?')[0])
  } catch (e) {
    sendJson(res, 400, { ok: false, error: '请求路径不合法' })
    return true
  }
  if (hasControlChars(p)) {
    sendJson(res, 400, { ok: false, error: '请求路径不合法' })
    return true
  }
  if (!p.startsWith('/api/')) return false
  res._cors = corsFor(req)
  if (req.method === 'OPTIONS') {
    res.writeHead(204, res._cors)
    res.end()
    return true
  }
  if (p === '/api/auth' || p.startsWith('/api/auth/')) {
    void handleAuth(req, res, p)
    return true
  }
  if (p === '/api/user-data' || p.startsWith('/api/user-data/')) {
    void handleUserData(req, res, p)
    return true
  }
  if (p === '/api/feedback' || p.startsWith('/api/feedback/')) {
    void handleFeedback(req, res, p)
    return true
  }
  if (p === '/api/account' || p.startsWith('/api/account/')) {
    void handleAccount(req, res, p)
    return true
  }
  if (
    p === '/api/subscriptions' ||
    p.startsWith('/api/subscriptions/') ||
    p === '/api/notifications' ||
    p.startsWith('/api/notifications/')
  ) {
    const { handleNotifications } = require('./notifications.cjs')
    void handleNotifications(req, res, p)
    return true
  }
  if (p === '/api/admin/stats') {
    const { handleAdminStats } = require('./admin-stats.cjs')
    void handleAdminStats(req, res, p)
    return true
  }
  if (p === '/api/newsletter' || p.startsWith('/api/newsletter/')) {
    const { handleNewsletter } = require('./newsletter.cjs')
    void handleNewsletter(req, res, p)
    return true
  }
  if (p === '/api/admin/emails' || p.startsWith('/api/admin/emails/')) {
    const { handleEmailAdmin } = require('./email-outbox.cjs')
    void handleEmailAdmin(req, res, p)
    return true
  }
  if (p === '/api/news' || p.startsWith('/api/news/')) {
    if (mysqlDb.enabled()) void handleNewsMysql(req, res, p)
    else void handleNews(req, res, p)
    return true
  }
  if (p === '/api/session') {
    if (req.method !== 'POST' && req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: '只支持 POST' })
      return true
    }
    handleSession(req, res)
    return true
  }
  if (req.method === 'GET' && p === '/api/health') {
    handleHealth(res)
    return true
  }
  if (req.method === 'POST' && p === '/api/chat') {
    if (!guardChat(req, res)) return true
    void handleChat(req, res, false)
    return true
  }
  if (req.method === 'POST' && p === '/api/chat/stream') {
    if (!guardChat(req, res)) return true
    void handleChat(req, res, true)
    return true
  }
  if (req.method === 'POST' && p === '/api/llm') {
    if (!guardChat(req, res)) return true
    void handleLLM(req, res)
    return true
  }
  if (req.method === 'POST' && p === '/api/llm/stream') {
    if (!guardChat(req, res)) return true
    void handleStream(req, res)
    return true
  }
  if (req.method === 'POST' && p === '/api/timetable/extract') {
    void handleTimetableExtract(req, res)
    return true
  }
  if (req.method === 'POST' && p === '/api/timetable/import') {
    void handleTimetableImport(req, res)
    return true
  }
  if (req.method === 'GET' && p === '/api/llm/models') {
    void handleModels(res)
    return true
  }
  if (req.method === 'GET' && p === '/api/llm/status') {
    void handleStatus(res)
    return true
  }
  sendJson(res, 404, { ok: false, error: 'API 不存在' })
  return true
}

module.exports = { handleApi }
