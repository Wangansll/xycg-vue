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

module.exports = { emailConfigured, sendEmailCode }
