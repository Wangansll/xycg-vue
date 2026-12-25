// server/verify-send.cjs —— 邮箱验证码发送适配器
// 支持 SMTP（nodemailer）或 Resend HTTPS API。
// 本地联调可设置 EMAIL_DEV_PRINT=1，验证码会打印到服务端日志，不会真正发送。
let nodemailer
try {
  nodemailer = require('nodemailer')
} catch {
  nodemailer = null
}

function clean(value) {
  return String(value == null ? '' : value).trim()
}

function emailConfigured() {
  if (clean(process.env.EMAIL_DEV_PRINT) === '1') return true
  if (clean(process.env.RESEND_API_KEY)) return Boolean(clean(process.env.MAIL_FROM))
  return Boolean(
    clean(process.env.SMTP_HOST) &&
      clean(process.env.SMTP_USER) &&
      clean(process.env.SMTP_PASS) &&
      clean(process.env.MAIL_FROM || process.env.SMTP_USER),
  )
}

async function sendEmailCode(to, code) {
  if (!emailConfigured()) throw new Error('邮件服务未配置')
  const from = clean(process.env.MAIL_FROM || process.env.SMTP_USER || process.env.SMTP_FROM)
  const subject = '数科云栖校园 · 验证码'
  const text = `你的验证码是：${code}\n\n10 分钟内有效。如果不是你本人操作，请忽略这封邮件。`
  if (clean(process.env.EMAIL_DEV_PRINT) === '1') {
    console.log('[email:dev] ' + to + ' code=' + code)
    return
  }
  if (clean(process.env.RESEND_API_KEY)) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + clean(process.env.RESEND_API_KEY),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, text }),
    })
    if (!res.ok) throw new Error('Resend 发送失败：HTTP ' + res.status)
    return
  }
  if (!nodemailer) throw new Error('缺少 nodemailer 依赖')
  const port = Number(clean(process.env.SMTP_PORT) || 465)
  const secure =
    clean(process.env.SMTP_SECURE) === ''
      ? port === 465
      : clean(process.env.SMTP_SECURE) === 'true' || clean(process.env.SMTP_SECURE) === '1'
  const transporter = nodemailer.createTransport({
    host: clean(process.env.SMTP_HOST),
    port,
    secure,
    auth: {
      user: clean(process.env.SMTP_USER),
      pass: clean(process.env.SMTP_PASS),
    },
  })
  await transporter.sendMail({ from, to, subject, text })
}

const MAIL_TEXT_MAX = 20000
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function headerValue(value, max) {
  return clean(value)
    .replace(/[\r\n]+/g, ' ')
    .slice(0, max)
}

/**
 * 通用纯文本邮件发送（站内通知 / 反馈回复 / 评论审核结果等使用）。
 * - to 必须是字符串且看起来像合法邮箱；主题与正文禁止换行注入，正文只发纯文本；
 * - 未配置发信服务或发送失败时 reject，由调用方（notifications.cjs）自行 catch 并回退到站内通知；
 * - EMAIL_DEV_PRINT=1 时只输出一条不含收件人 / 正文 / 退订 token 的开发日志，不真正发送。
 * @param {{to: string, subject?: string, text?: string}} message
 * @returns {Promise<void>}
 */
async function sendMail(message) {
  const mail = message && typeof message === 'object' ? message : {}
  if (typeof mail.to !== 'string') throw new Error('收件人必须是字符串')
  const to = clean(mail.to)
  if (!to || to.length > 190 || /[\r\n]/.test(to) || !EMAIL_RE.test(to)) {
    throw new Error('收件人邮箱格式不正确')
  }
  if (!emailConfigured()) throw new Error('邮件服务未配置')
  const from = clean(process.env.MAIL_FROM || process.env.SMTP_USER || process.env.SMTP_FROM)
  const subject = headerValue(mail.subject, 200) || '数科云栖校园 · 通知'
  const text = String(mail.text == null ? '' : mail.text)
    .replace(/\r\n?/g, '\n')
    .slice(0, MAIL_TEXT_MAX)
  if (clean(process.env.EMAIL_DEV_PRINT) === '1') {
    // 开发模式不回显收件人、正文或退订 token，只提示有一条通知邮件被模拟发送。
    console.log('[email:dev] 通知邮件已模拟发送（未真正发信）')
    return
  }
  if (clean(process.env.RESEND_API_KEY)) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + clean(process.env.RESEND_API_KEY),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, text }),
    })
    if (!res.ok) throw new Error('Resend 发送失败：HTTP ' + res.status)
    return
  }
  if (!nodemailer) throw new Error('缺少 nodemailer 依赖')
  const port = Number(clean(process.env.SMTP_PORT) || 465)
  const secure =
    clean(process.env.SMTP_SECURE) === ''
      ? port === 465
      : clean(process.env.SMTP_SECURE) === 'true' || clean(process.env.SMTP_SECURE) === '1'
  const transporter = nodemailer.createTransport({
    host: clean(process.env.SMTP_HOST),
    port,
    secure,
    auth: {
      user: clean(process.env.SMTP_USER),
      pass: clean(process.env.SMTP_PASS),
    },
  })
  await transporter.sendMail({ from, to, subject, text })
}

module.exports = { emailConfigured, sendEmailCode, sendMail }
