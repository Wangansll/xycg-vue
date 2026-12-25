// server/oauth-providers.cjs —— QQ / 支付宝 OAuth 客户端
// 凭据全部来自环境变量；未配置时对应入口会自动隐藏，不会影响用户名密码登录。
const crypto = require('crypto')

function env(name) {
  return String(process.env[name] == null ? '' : process.env[name]).trim()
}

function providerConfigured(provider) {
  if (provider === 'qq') return Boolean(env('QQ_OAUTH_APP_ID') && env('QQ_OAUTH_APP_KEY'))
  if (provider === 'alipay') return Boolean(env('ALIPAY_OAUTH_APP_ID') && env('ALIPAY_OAUTH_PRIVATE_KEY'))
  return false
}

function oauthStatus() {
  return {
    qq: providerConfigured('qq'),
    alipay: providerConfigured('alipay'),
  }
}

function startUrl(provider, redirectUri, state) {
  if (provider === 'qq') {
    return (
      'https://graph.qq.com/oauth2.0/authorize?response_type=code' +
      '&client_id=' + encodeURIComponent(env('QQ_OAUTH_APP_ID')) +
      '&redirect_uri=' + encodeURIComponent(redirectUri) +
      '&state=' + encodeURIComponent(state) +
      '&scope=get_user_info'
    )
  }
  if (provider === 'alipay') {
    return (
      'https://openauth.alipay.com/oauth2/publicAppAuthorize.htm?app_id=' + encodeURIComponent(env('ALIPAY_OAUTH_APP_ID')) +
      '&scope=auth_user&redirect_uri=' + encodeURIComponent(redirectUri) +
      '&state=' + encodeURIComponent(state)
    )
  }
  throw new Error('不支持的第三方登录平台')
}

async function fetchJson(url, options) {
  const res = await fetch(url, options)
  const text = await res.text()
  if (!res.ok) throw new Error('第三方接口 HTTP ' + res.status)
  const trimmed = text.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const match = trimmed.match(/^callback\s*\(\s*(\{[\s\S]*\})\s*\)\s*;?$/)
    if (match) return JSON.parse(match[1])
    throw new Error('第三方接口返回了无法解析的内容')
  }
}

async function exchangeQQ(code, redirectUri) {
  const appId = env('QQ_OAUTH_APP_ID')
  const appKey = env('QQ_OAUTH_APP_KEY')
  const tokenUrl =
    'https://graph.qq.com/oauth2.0/token?grant_type=authorization_code' +
    '&client_id=' + encodeURIComponent(appId) +
    '&client_secret=' + encodeURIComponent(appKey) +
    '&code=' + encodeURIComponent(code) +
    '&redirect_uri=' + encodeURIComponent(redirectUri) +
    '&fmt=json'
  const tokenData = await fetchJson(tokenUrl)
  if (tokenData.error || !tokenData.access_token) throw new Error('QQ 换取 token 失败')
  const meData = await fetchJson(
    'https://graph.qq.com/oauth2.0/me?access_token=' + encodeURIComponent(tokenData.access_token) + '&fmt=json',
  )
  if (meData.error || !meData.openid) throw new Error('QQ 获取 openid 失败')
  const info = await fetchJson(
    'https://graph.qq.com/user/get_user_info?access_token=' + encodeURIComponent(tokenData.access_token) +
      '&oauth_consumer_key=' + encodeURIComponent(appId) +
      '&openid=' + encodeURIComponent(meData.openid),
  )
  if (info.ret !== undefined && Number(info.ret) !== 0) throw new Error('QQ 获取用户信息失败')
  return {
    openId: String(meData.openid),
    unionId: meData.unionid ? String(meData.unionid) : null,
    nickname: String(info.nickname || 'QQ 用户').slice(0, 80),
    avatar: String(info.figureurl_qq_1 || info.figureurl_qq_2 || ''),
  }
}

function normalizePrivateKey(raw) {
  let key = String(raw || '').replace(/\\n/g, '\n').trim()
  if (!key) throw new Error('支付宝私钥未配置')
  if (!key.includes('BEGIN')) {
    const body = key.replace(/\s+/g, '').match(/.{1,64}/g) || []
    key = '-----BEGIN PRIVATE KEY-----\n' + body.join('\n') + '\n-----END PRIVATE KEY-----'
  }
  return key
}

function alipayTimestamp() {
  const shanghai = new Date(Date.now() + 8 * 60 * 60 * 1000)
  return shanghai.toISOString().slice(0, 19).replace('T', ' ')
}

async function alipayRequest(method, extra) {
  const params = {
    app_id: env('ALIPAY_OAUTH_APP_ID'),
    method,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: alipayTimestamp(),
    version: '1.0',
    ...extra,
  }
  const signContent = Object.keys(params)
    .filter((key) => key !== 'sign' && params[key] !== undefined && params[key] !== null && params[key] !== '')
    .sort()
    .map((key) => key + '=' + params[key])
    .join('&')
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(signContent, 'utf8')
  const sign = signer.sign(normalizePrivateKey(env('ALIPAY_OAUTH_PRIVATE_KEY')), 'base64')
  const body = new URLSearchParams({ ...params, sign })
  const data = await fetchJson('https://openapi.alipay.com/gateway.do', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body,
  })
  const error = data.error_response
  if (error) throw new Error('支付宝接口错误：' + (error.sub_msg || error.msg || error.code || '未知错误'))
  return data
}

async function exchangeAlipay(code) {
  const tokenData = await alipayRequest('alipay.system.oauth.token', {
    grant_type: 'authorization_code',
    code,
  })
  const token = tokenData.alipay_system_oauth_token_response
  if (!token || token.code) throw new Error('支付宝换取 token 失败')
  if (!token.access_token) throw new Error('支付宝 token 为空')
  const infoData = await alipayRequest('alipay.user.info.share', { auth_token: token.access_token })
  const info = infoData.alipay_user_info_share_response
  if (!info || (info.code && info.code !== '10000')) {
    const detail = [info && info.code, info && info.sub_code, info && (info.sub_msg || info.msg)].filter(Boolean).join(' ')
    throw new Error('支付宝获取用户信息失败' + (detail ? '：' + detail : ''))
  }
  const openId = String(token.open_id || token.user_id || info.open_id || info.user_id || '')
  if (!openId) throw new Error('支付宝没有返回用户标识')
  return {
    openId,
    unionId: null,
    nickname: String(info.nick_name || info.nickname || '支付宝用户').slice(0, 80),
    avatar: String(info.avatar || ''),
  }
}

async function exchangeCode(provider, code, redirectUri) {
  if (provider === 'qq') return exchangeQQ(code, redirectUri)
  if (provider === 'alipay') return exchangeAlipay(code)
  throw new Error('不支持的第三方登录平台')
}

module.exports = { providerConfigured, oauthStatus, startUrl, exchangeCode }
