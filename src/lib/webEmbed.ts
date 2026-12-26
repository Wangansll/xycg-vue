export type EmbedSection =
  '办事系统' | '各学院' | '求职就业' | '生活服务' | '吉利专栏' | '东盟' | '社交' | '娱乐'

export interface EmbedSite {
  key: string
  name: string
  url: string
  /** 所属二级栏目；不填表示直接挂在「学院」下 */
  section?: EmbedSection
  /** 站点是否允许被 iframe 嵌入；false 时点击侧栏直接在新窗口打开 */
  embeddable: boolean
  /** 不能内嵌时的原因，直接展示给用户 */
  reason?: string
  /** 同源代理地址；用于必须保留登录态的站点 */
  embedUrl?: string
  /** 独立端口代理：站点资源必须走根路径时使用 */
  proxyPort?: number
  /** 登录型站点：建议在新窗口完成登录，iframe 内可能被 Cookie/顶层跳转拦截 */
  login?: boolean
  /** 点击侧栏直接在新窗口打开，不进入 iframe 兜底页；所有不可嵌入站点统一为 true */
  externalOnly?: boolean
  /** 同一站点的其他域名，用于外链匹配 */
  aliases?: string[]
}

export interface EmbedTreeNode {
  key: string
  name: string
  /** 当前节点直接挂的站点 */
  sites?: EmbedSite[]
  /** 子节点，递归渲染；后续加栏目只改这里 */
  children?: EmbedTreeNode[]
  /** 默认折叠 */
  defaultCollapsed?: boolean
}

const SAMEORIGIN = '站点返回 X-Frame-Options: SAMEORIGIN，浏览器禁止站内嵌入。'

/**
 * 常用站点。侧栏按分组树展示：
 * 「学院」下是办事系统与各学院；
 * 求职就业、生活服务、社交、娱乐是站外入口，默认折叠。
 * 站外站点逐站验证 iframe：能稳定加载的直接内嵌，验证码、风控、空白页标为不可嵌入。
 * 学校官网、学院页、招生、就业、图书馆、支付平台均为 SAMEORIGIN；
 * 教务与智圩需要登录态，只提供官方入口并在新窗口打开；本站不代理、不接触登录表单和凭据。
 */
export const EMBED_SITES: EmbedSite[] = [
  {
    key: 'jw',
    name: '教务一体化系统',
    url: 'https://49.234.155.183/gxmzdxxshxy_jsxsd/',
    section: '办事系统',
    embeddable: false,
    externalOnly: true,
    login: true,
    reason: '登录型站点请在新窗口访问官方入口；本站不代理教务登录，也不接触账号密码。',
  },
  {
    key: 'zx',
    name: '智圩教学平台',
    url: 'https://zx.xshxy.cn/',
    section: '办事系统',
    embeddable: false,
    externalOnly: true,
    login: true,
    reason: '登录型站点请在新窗口访问官方入口；本站不代理登录，也不接触账号密码。',
  },
  {
    key: 'school',
    name: '学校官网',
    url: 'https://www.gxxshxy.edu.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
    aliases: ['xshxy.cn', 'www.xshxy.cn'],
  },
  {
    key: 'marx',
    name: '马克思主义学院',
    url: 'http://marx.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'fxy',
    name: '数字法学学院',
    url: 'http://fxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'glxy',
    name: '智慧管理学院',
    url: 'http://glxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'jkxy',
    name: '金融科技学院',
    url: 'http://jkxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'lgxy',
    name: '信息工程学院',
    url: 'http://lgxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'sxy',
    name: '数字经济学院',
    url: 'http://sxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'tjxy',
    name: '运动与智慧康养学院',
    url: 'http://tjxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'wyxy',
    name: '外国语学院',
    url: 'http://wyxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'wcxy',
    name: '语言科技学院',
    url: 'http://wcxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'ysxy',
    name: '数字创意与设计学院',
    url: 'http://ysxy.xshxy.cn/',
    section: '各学院',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'zhaosheng',
    name: '本科招生网',
    url: 'https://zhao.xshxy.cn/',
    section: '办事系统',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'jiuye',
    name: '学院就业信息网',
    url: 'https://jy.xshxy.cn/',
    section: '办事系统',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'library',
    name: '图书馆',
    url: 'https://tsg.xshxy.cn/',
    section: '办事系统',
    embeddable: false,
    externalOnly: true,
    reason: '站点返回 X-Frame-Options: SAMEORIGIN，浏览器禁止站内嵌入；馆藏查询、座位预约等需登录后使用。',
    login: true,
  },
  {
    key: 'pay',
    name: '校园统一支付平台',
    url: 'http://pay.xshxy.cn/',
    section: '办事系统',
    embeddable: false,
    externalOnly: true,
    reason: SAMEORIGIN,
  },
  {
    key: 'ncss',
    name: '国家大学生就业服务平台',
    url: 'https://www.ncss.cn/',
    section: '求职就业',
    embeddable: true,
  },
  {
    key: 'iguopin',
    name: '国聘',
    url: 'https://www.iguopin.com/',
    section: '求职就业',
    embeddable: true,
  },
  {
    key: 'zhipin',
    name: 'BOSS直聘',
    url: 'https://www.zhipin.com/',
    section: '求职就业',
    embeddable: false,
    externalOnly: true,
    reason: '站点通过 CSP frame-ancestors 限制，仅允许自家域名嵌入。',
  },
  {
    key: 'job51',
    name: '前程无忧',
    url: 'https://www.51job.com/',
    section: '求职就业',
    embeddable: true,
  },
  {
    key: 'zhaopin',
    name: '智联招聘',
    url: 'https://www.zhaopin.com/',
    section: '求职就业',
    embeddable: false,
    externalOnly: true,
    reason: '站点触发访问验证，iframe 内只显示验证码。',
  },
  {
    key: 'liepin',
    name: '猎聘',
    url: 'https://www.liepin.com/',
    section: '求职就业',
    embeddable: false,
    externalOnly: true,
    reason: '站点在 iframe 内返回空白页，无法稳定嵌入。',
  },
  {
    key: 'lagou',
    name: '拉勾招聘',
    url: 'https://www.lagou.com/',
    section: '求职就业',
    embeddable: false,
    externalOnly: true,
    reason: '站点触发访问验证，iframe 内只显示验证页。',
  },
  {
    key: 'nowcoder',
    name: '牛客网',
    url: 'https://www.nowcoder.com/',
    section: '求职就业',
    embeddable: true,
  },
  {
    key: 'shixiseng',
    name: '实习僧',
    url: 'https://www.shixiseng.com/',
    section: '求职就业',
    embeddable: false,
    externalOnly: true,
    reason: '站点触发验证码，iframe 内无法直接使用。',
  },
  {
    key: 'yingjiesheng',
    name: '应届生求职网',
    url: 'https://www.yingjiesheng.com/',
    section: '求职就业',
    embeddable: true,
  },
  {
    key: 'gxrc',
    name: '广西人才网',
    url: 'https://www.gxrc.com/',
    section: '求职就业',
    embeddable: false,
    externalOnly: true,
    reason: '站点通过 CSP frame-ancestors 限制，仅允许自家域名嵌入。',
  },
  {
    key: 'gaoxiaojob',
    name: '高校人才网',
    url: 'https://www.gaoxiaojob.com/',
    section: '求职就业',
    embeddable: false,
    externalOnly: true,
    reason: '站点返回 X-Frame-Options: SAMEORIGIN。',
  },
  {
    key: 'meituan',
    name: '美团外卖',
    url: 'https://h5.waimai.meituan.com/waimai/mindex/home',
    section: '生活服务',
    embeddable: false,
    externalOnly: true,
    reason: '外卖下单站点有登录和风控限制，iframe 内无法稳定下单；点击直接在新窗口打开。',
    aliases: ['meituan.com', 'www.meituan.com', 'waimai.meituan.com'],
  },
  {
    key: 'eleme',
    name: '饿了么外卖',
    url: 'https://h5.ele.me/minisite/',
    section: '生活服务',
    embeddable: false,
    externalOnly: true,
    reason: '外卖下单需要登录，iframe 内会被登录和风控拦住；点击直接在新窗口打开。',
    login: true,
    aliases: ['ele.me', 'www.ele.me', 'h5.ele.me', 'h5-open.faas.ele.me'],
  },
  {
    key: 'geely-campus',
    name: '吉利校园招聘',
    url: 'https://campus.geely.com/',
    section: '吉利专栏',
    embeddable: false,
    externalOnly: true,
    reason: '吉利校招需要登录，iframe 内会被登录和风控拦住；点击直接在新窗口打开原站链接。',
    login: true,
    aliases: ['campus.geely.com'],
  },
  {
    key: 'geely-job',
    name: '吉利控股社招',
    url: 'https://job.geely.com/',
    section: '吉利专栏',
    embeddable: false,
    externalOnly: true,
    reason: '吉利社招需要登录，iframe 内会被登录和风控拦住；点击直接在新窗口打开原站链接。',
    login: true,
    aliases: ['job.geely.com'],
  },
  {
    key: 'geely-auto',
    name: '吉利汽车社招',
    url: 'https://autojob.geely.com/',
    section: '吉利专栏',
    embeddable: false,
    externalOnly: true,
    reason: '吉利汽车社招需要登录，iframe 内会被登录和风控拦住；点击直接在新窗口打开原站链接。',
    login: true,
    aliases: ['autojob.geely.com'],
  },
  {
    key: 'geely-home',
    name: '吉利官网',
    url: 'https://www.geely.com/',
    section: '吉利专栏',
    embeddable: false,
    externalOnly: true,
    reason: '企业官网通常用安全策略禁止 iframe 嵌入；点击直接在新窗口打开原站链接。',
    aliases: ['geely.com', 'www.geely.com'],
  },
  {
    key: 'asean',
    name: '东盟秘书处',
    url: 'https://asean.org/',
    section: '东盟',
    embeddable: false,
    externalOnly: true,
    reason: '东盟官方站点通常有安全策略限制 iframe；点击直接在新窗口打开原站链接。',
    aliases: ['asean.org', 'www.asean.org'],
  },
  {
    key: 'asean-news',
    name: '东盟新闻',
    url: 'https://asean.org/news/',
    section: '东盟',
    embeddable: false,
    externalOnly: true,
    reason: '东盟官方新闻页通常有安全策略限制 iframe；点击直接在新窗口打开原站链接。',
    aliases: ['asean.org/news'],
  },
  {
    key: 'asean-stats',
    name: '东盟统计',
    url: 'https://www.aseanstats.org/',
    section: '东盟',
    embeddable: false,
    externalOnly: true,
    reason: '东盟统计门户通常有安全策略限制 iframe；点击直接在新窗口打开原站链接。',
    aliases: ['aseanstats.org', 'www.aseanstats.org'],
  },
  {
    key: 'caexpo',
    name: '中国—东盟博览会',
    url: 'https://www.caexpo.org/',
    section: '东盟',
    embeddable: false,
    externalOnly: true,
    reason: '中国—东盟博览会官网，部分网络环境可能限制访问；点击直接在新窗口打开原站链接。',
    aliases: ['caexpo.org', 'www.caexpo.org'],
  },
  {
    key: 'weibo',
    name: '微博',
    url: 'https://m.weibo.cn/',
    section: '社交',
    embeddable: true,
    aliases: ['weibo.com', 'www.weibo.com'],
  },
  {
    key: 'zhihu',
    name: '知乎',
    url: 'https://www.zhihu.com/',
    section: '社交',
    embeddable: false,
    externalOnly: true,
    reason: '站点通过 X-Frame-Options/CSP 限制站外嵌入。',
  },
  {
    key: 'douban',
    name: '豆瓣',
    url: 'https://www.douban.com/',
    section: '社交',
    embeddable: false,
    externalOnly: true,
    reason: '站点返回 X-Frame-Options: SAMEORIGIN。',
  },
  {
    key: 'xiaohongshu',
    name: '小红书',
    url: 'https://www.xiaohongshu.com/',
    section: '社交',
    embeddable: false,
    externalOnly: true,
    reason: '站点提示当前网络环境存在风险，iframe 内无法使用。',
  },
  {
    key: 'bilibili',
    name: '哔哩哔哩',
    url: 'https://www.bilibili.com/',
    section: '娱乐',
    embeddable: true,
  },
  {
    key: 'douyin',
    name: '抖音',
    url: 'https://www.douyin.com/',
    section: '娱乐',
    embeddable: false,
    externalOnly: true,
    reason: '站点触发滑块验证，iframe 内无法直接使用。',
  },
  {
    key: 'qqvideo',
    name: '腾讯视频',
    url: 'https://v.qq.com/',
    section: '娱乐',
    embeddable: false,
    externalOnly: true,
    reason: '站点通过 X-Frame-Options/CSP 限制，仅允许腾讯域名嵌入。',
  },
  {
    key: 'iqiyi',
    name: '爱奇艺',
    url: 'https://www.iqiyi.com/',
    section: '娱乐',
    embeddable: false,
    externalOnly: true,
    reason: '站点返回 X-Frame-Options: SAMEORIGIN。',
  },
  {
    key: 'music163',
    name: '网易云音乐',
    url: 'https://music.163.com/',
    section: '娱乐',
    embeddable: false,
    externalOnly: true,
    reason: '站点拒绝 iframe 加载，浏览器只返回拒绝页。',
  },
]

export const EMBED_TREE: EmbedTreeNode[] = [
  {
    key: 'college',
    name: '学院',
    sites: EMBED_SITES.filter((site) => !site.section),
    children: [
      {
        key: 'service',
        name: '办事系统',
        sites: EMBED_SITES.filter((site) => site.section === '办事系统'),
      },
      {
        key: 'departments',
        name: '各学院',
        defaultCollapsed: true,
        sites: EMBED_SITES.filter((site) => site.section === '各学院'),
      },
    ],
  },
  {
    key: 'jobs',
    name: '求职就业',
    defaultCollapsed: true,
    sites: EMBED_SITES.filter((site) => site.section === '求职就业'),
  },
  {
    key: 'life',
    name: '生活服务',
    defaultCollapsed: true,
    sites: EMBED_SITES.filter((site) => site.section === '生活服务'),
  },
  {
    key: 'geely',
    name: '吉利专栏',
    defaultCollapsed: true,
    sites: EMBED_SITES.filter((site) => site.section === '吉利专栏'),
  },
  {
    key: 'asean',
    name: '东盟',
    defaultCollapsed: true,
    sites: EMBED_SITES.filter((site) => site.section === '东盟'),
  },
  {
    key: 'social',
    name: '社交',
    defaultCollapsed: true,
    sites: EMBED_SITES.filter((site) => site.section === '社交'),
  },
  {
    key: 'entertainment',
    name: '娱乐',
    defaultCollapsed: true,
    sites: EMBED_SITES.filter((site) => site.section === '娱乐'),
  },
]

/** 只允许 http/https；空串、javascript:、data:、相对路径等一律拒绝。 */
export function normalizeExternalUrl(raw: unknown, base = 'https://xycg.local'): string | null {
  if (typeof raw !== 'string') return null
  let text = raw.trim()
  if (!text) return null
  if (text.startsWith('//')) text = `https:${text}`
  if (!/^https?:\/\//i.test(text)) {
    // 允许用户输入 example.com 这种裸域名；其他协议和站内相对路径直接拒绝。
    if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null
    if (!/^[\w.-]+\.[a-z]{2,}(?:[/:?#]|$)/i.test(text)) return null
    text = `https://${text}`
  }
  try {
    const url = new URL(text, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.toString()
  } catch {
    return null
  }
}

export function findSiteByKey(key: unknown): EmbedSite | null {
  if (typeof key !== 'string') return null
  return EMBED_SITES.find((site) => site.key === key) ?? null
}

export function findSiteByUrl(raw: unknown): EmbedSite | null {
  const url = normalizeExternalUrl(raw)
  if (!url) return null
  const parsed = new URL(url)
  const host = parsed.hostname.replace(/^www\./, '')
  return (
    EMBED_SITES.find((site) => normalizeExternalUrl(site.url) === url) ??
    EMBED_SITES.find((site) => {
      const siteHost = new URL(site.url).hostname.replace(/^www\./, '')
      return siteHost === host || (site.aliases || []).some((alias) => alias.replace(/^www\./, '') === host)
    }) ??
    null
  )
}

/** 从站点名或 URL 生成一个短标题，用于外链进入内嵌页时显示。 */
export function titleForUrl(raw: unknown, fallback = '外部网页'): string {
  const url = normalizeExternalUrl(raw)
  if (!url) return fallback
  const site = findSiteByUrl(url)
  if (site) return site.name
  try {
    return new URL(url).hostname.replace(/^www\./, '') || fallback
  } catch {
    return fallback
  }
}
