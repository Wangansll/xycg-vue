// 东盟十国公开国情速查。数据整理自中国—东盟博览会官网、各国旅游与移民部门公开信息，
// 签证/口岸政策会调整，页面统一提示“以官方公告为准”。

export interface AseanCountry {
  id: string
  abbr: string
  n: string
  en: string
  flag: string
  cap: string
  lang: string
  cur: string
  curName: string
  sym: string
  tz: number
  code: string
  voltage: string
  plug: string
  visa: string
  visaShort: string
  visaNote: string
  best: string
  season: string
  tip: string
}

export interface AseanPhraseGroup {
  g: string
  list: string[]
}

export interface AseanGuideRow {
  k: string
  v: string
}

export interface AseanGuideItem {
  t: string
  d: string
}

export type AseanGuideBlock =
  { type: 'rows'; rows: AseanGuideRow[] } | { type: 'list'; list: AseanGuideItem[] }

export interface AseanGuideSection {
  k: string
  t: string
  sub: string
  blocks: AseanGuideBlock[]
  note: string
}

export interface AseanNewsItem {
  t: string
  d: string
  s: string
  u: string
}

const ABBR: Record<string, string> = {
  th: '泰',
  vn: '越',
  my: '马',
  sg: '新',
  id: '印',
  ph: '菲',
  kh: '柬',
  la: '老',
  mm: '缅',
  bn: '文',
}

const COUNTRIES_RAW: Omit<AseanCountry, 'abbr'>[] = [
  {
    id: 'th',
    n: '泰国',
    en: 'Thailand',
    flag: '🇹🇭',
    cap: '曼谷',
    lang: '泰语',
    cur: 'THB',
    curName: '泰铢',
    sym: '฿',
    tz: 7,
    code: '+66',
    voltage: '220V',
    plug: 'A/B/C 两脚扁插',
    visa: '互免',
    visaShort: '互免',
    visaNote: '中泰普通护照互免签证，停留期限以官方公告为准',
    best: '11月–次年2月',
    season: '凉季',
    tip: '佛教国家，进寺庙需遮肩过膝；小费非强制，打车优先用打表。',
  },
  {
    id: 'vn',
    n: '越南',
    en: 'Vietnam',
    flag: '🇻🇳',
    cap: '河内',
    lang: '越南语',
    cur: 'VND',
    curName: '越南盾',
    sym: '₫',
    tz: 7,
    code: '+84',
    voltage: '220V',
    plug: 'A/C 两脚',
    visa: '电子签/落地签',
    visaShort: '电子签',
    visaNote: '可申请电子签或按规定办理落地签，以使领馆公告为准',
    best: '11月–次年3月',
    season: '干季',
    tip: '盾面额大，换算先去掉三个零再除；河内与胡志明市气候差异明显。',
  },
  {
    id: 'my',
    n: '马来西亚',
    en: 'Malaysia',
    flag: '🇲🇾',
    cap: '吉隆坡',
    lang: '马来语',
    cur: 'MYR',
    curName: '林吉特',
    sym: 'RM',
    tz: 8,
    code: '+60',
    voltage: '240V',
    plug: 'G 型三脚（英标）',
    visa: '互免',
    visaShort: '互免',
    visaNote: '中马普通护照互免签证，停留期限以官方公告为准',
    best: '全年皆宜',
    season: '热带雨林',
    tip: '华人社区通行华语，槟城、马六甲饮食文化浓厚；需带英标转换头。',
  },
  {
    id: 'sg',
    n: '新加坡',
    en: 'Singapore',
    flag: '🇸🇬',
    cap: '新加坡',
    lang: '英语/华语',
    cur: 'SGD',
    curName: '新加坡元',
    sym: 'S$',
    tz: 8,
    code: '+65',
    voltage: '230V',
    plug: 'G 型三脚（英标）',
    visa: '互免',
    visaShort: '互免',
    visaNote: '中新普通护照互免签证，停留不超过30天，以官方公告为准',
    best: '全年皆宜',
    season: '热带',
    tip: '城市国家，地铁覆盖全岛；口香糖、榴莲在地铁内禁止；物价偏高。',
  },
  {
    id: 'id',
    n: '印度尼西亚',
    en: 'Indonesia',
    flag: '🇮🇩',
    cap: '雅加达',
    lang: '印尼语',
    cur: 'IDR',
    curName: '印尼盾',
    sym: 'Rp',
    tz: 7,
    code: '+62',
    voltage: '230V',
    plug: 'C/F 两脚圆插',
    visa: '落地签/电子签',
    visaShort: '落地签',
    visaNote: '可办理落地签或电子签，具体以使领馆公告为准',
    best: '5月–9月',
    season: '干季',
    tip: '横跨三个时区（本表按雅加达 UTC+7）；盾面额极大，注意数零。',
  },
  {
    id: 'ph',
    n: '菲律宾',
    en: 'Philippines',
    flag: '🇵🇭',
    cap: '马尼拉',
    lang: '菲律宾语/英语',
    cur: 'PHP',
    curName: '菲律宾比索',
    sym: '₱',
    tz: 8,
    code: '+63',
    voltage: '220V',
    plug: 'A/B/C 两脚',
    visa: '需签证',
    visaShort: '需签证',
    visaNote: '需提前办理签证，具体要求以使领馆公告为准',
    best: '11月–次年5月',
    season: '干季',
    tip: '英语普及率极高；群岛国家，岛间靠飞机与渡轮；夏秋多台风。',
  },
  {
    id: 'kh',
    n: '柬埔寨',
    en: 'Cambodia',
    flag: '🇰🇭',
    cap: '金边',
    lang: '高棉语',
    cur: 'KHR',
    curName: '瑞尔',
    sym: '៛',
    tz: 7,
    code: '+855',
    voltage: '230V',
    plug: 'A/C 两脚',
    visa: '电子签/落地签',
    visaShort: '电子签',
    visaNote: '可申请电子签或落地签，以使领馆公告为准',
    best: '11月–次年3月',
    season: '干季',
    tip: '美元在境内广泛流通，小额找零常用瑞尔；吴哥窟建议清晨入场。',
  },
  {
    id: 'la',
    n: '老挝',
    en: 'Laos',
    flag: '🇱🇦',
    cap: '万象',
    lang: '老挝语',
    cur: 'LAK',
    curName: '基普',
    sym: '₭',
    tz: 7,
    code: '+856',
    voltage: '230V',
    plug: 'A/B/C 两脚',
    visa: '落地签/电子签',
    visaShort: '落地签',
    visaNote: '可办理落地签或电子签，以官方公告为准',
    best: '11月–次年3月',
    season: '干季',
    tip: '东盟唯一内陆国；中老铁路已连通昆明与万象，陆路出行更方便。',
  },
  {
    id: 'mm',
    n: '缅甸',
    en: 'Myanmar',
    flag: '🇲🇲',
    cap: '内比都',
    lang: '缅甸语',
    cur: 'MMK',
    curName: '缅元',
    sym: 'K',
    tz: 6.5,
    code: '+95',
    voltage: '230V',
    plug: 'C/D/F 圆插',
    visa: '需签证',
    visaShort: '需签证',
    visaNote: '需提前办理签证；出行前请查看外交部安全提醒',
    best: '11月–次年2月',
    season: '凉季',
    tip: '东盟唯一 UTC+6:30 的半小时时区，比北京时间晚 1.5 小时。',
  },
  {
    id: 'bn',
    n: '文莱',
    en: 'Brunei',
    flag: '🇧🇳',
    cap: '斯里巴加湾市',
    lang: '马来语',
    cur: 'BND',
    curName: '文莱元',
    sym: 'B$',
    tz: 8,
    code: '+673',
    voltage: '240V',
    plug: 'G 型三脚（英标）',
    visa: '落地签',
    visaShort: '落地签',
    visaNote: '可办理落地签，具体停留期限以官方公告为准',
    best: '全年皆宜',
    season: '热带雨林',
    tip: '伊斯兰法国家，公共场所禁酒；文莱元与新加坡元等值互通。',
  },
]

export const ASEAN_COUNTRIES: AseanCountry[] = COUNTRIES_RAW.map((country) => ({
  ...country,
  abbr: ABBR[country.id] || country.n.slice(0, 1),
}))

export const ASEAN_PHRASES: AseanPhraseGroup[] = [
  { g: '吃饭', list: ['这个多少钱？', '不要辣', '不要香菜', '我要一份这个', '可以打包吗'] },
  { g: '问路', list: ['洗手间在哪里？', '去这里怎么走？', '离这里远吗？', '请帮我叫一辆车'] },
  {
    g: '购物',
    list: ['能便宜一点吗？', '可以刷卡吗？', '有没有大一点的尺码？', '我只是看看'],
  },
  { g: '求助', list: ['请帮我报警', '我需要看医生', '我丢了护照', '我听不懂，请说慢一点'] },
]

export const ASEAN_CHECKLIST: string[] = [
  '护照有效期 6 个月以上，签证页已打印/截图',
  '已购买旅行意外险，保单存本地',
  '行程单、酒店地址已截图（离线可看）',
  '已保存中国领事服务网与 12308 热线',
  '带万能转换插头（新马文使用英标 G 型）',
  '兑换少量当地货币现金，小币种到当地换',
  '开通国际漫游或备好当地流量卡',
  '重要证件拍照存云端，与原件分开放',
]

export const ASEAN_DENOMS = [100, 500, 1000, 2000]

export const ASEAN_POLICY_CHECKED = '2026-11-18'

export const ASEAN_GUIDE_TABS = [
  { k: 'what', t: '是什么' },
  { k: 'where', t: '在哪' },
  { k: 'event', t: '活动' },
  { k: 'news', t: '新闻' },
  { k: 'care', t: '注意' },
  { k: 'do', t: '办事' },
]

export const ASEAN_NEWS_AT = '2026-12-03 16:41'

export const ASEAN_NEWS: AseanNewsItem[] = [
  {
    t: '东盟多国媒体积极评价3.0版正式生效',
    d: '12-03',
    s: '东博会官网',
    u: 'https://www.caexpo.org.cn/posts/1092623800144617472',
  },
  {
    t: '3.0版生效 中国与东盟经贸合作向规则协同跃升',
    d: '12-03',
    s: '东博会官网',
    u: 'https://www.caexpo.org.cn/posts/1092622272612655104',
  },
  {
    t: '广西积极推动中国—东盟人工智能务实合作',
    d: '12-03',
    s: '东博会官网',
    u: 'https://www.caexpo.org.cn/posts/1092621645077667840',
  },
  {
    t: '释放区域经贸合作新动能——中国—东盟自贸区3.0版升级议定书生效观察',
    d: '12-02',
    s: '东博会官网',
    u: 'https://www.caexpo.org.cn/posts/1092265513494630400',
  },
  {
    t: '中国—东盟自贸区3.0版进入规则标准融合新阶段',
    d: '12-01',
    s: '东博会官网',
    u: 'https://www.caexpo.org.cn/posts/1092032239916670976',
  },
]

export const ASEAN_GUIDE: AseanGuideSection[] = [
  {
    k: 'what',
    t: '东盟是什么',
    sub: '东南亚国家组成的区域性组织',
    blocks: [
      {
        type: 'rows',
        rows: [
          { k: '全称', v: '东南亚国家联盟（ASEAN），1967 年 8 月 8 日依《曼谷宣言》成立' },
          {
            k: '成员',
            v: '文莱、柬埔寨、印度尼西亚、老挝、马来西亚、缅甸、菲律宾、新加坡、泰国、越南，共 10 国',
          },
          { k: '规模', v: '面积约 450 万平方公里，人口约 6.8 亿' },
          { k: '秘书处', v: '印度尼西亚雅加达' },
          { k: '与中国', v: '2021 年建立全面战略伙伴关系，连续多年互为最大贸易伙伴' },
        ],
      },
    ],
    note: '东盟不是关税同盟，各国签证、货币、语言都独立，出行要按目的国分别准备。',
  },
  {
    k: 'where',
    t: '在哪里',
    sub: '中国的南面，陆海都相连',
    blocks: [
      {
        type: 'rows',
        rows: [
          { k: '陆地接壤', v: '越南、老挝、缅甸 —— 经广西、云南出境' },
          { k: '隔海相望', v: '菲律宾、马来西亚、文莱、印度尼西亚、新加坡' },
          { k: '广西口岸', v: '凭祥友谊关、东兴、水口、龙邦，其中友谊关与东兴客流最大' },
          { k: '铁路通道', v: '中老铁路（昆明—万象），2021 年 12 月开通' },
        ],
      },
    ],
    note: '学校在南宁，去越南河内走友谊关是最近的陆路；去其余国家一般从南宁吴圩机场或广州、昆明中转。',
  },
  {
    k: 'event',
    t: '有什么活动',
    sub: '每年在南宁有一场国家级展会',
    blocks: [
      {
        type: 'rows',
        rows: [
          {
            k: '东博会',
            v: '中国—东盟博览会，每年 9 月在南宁国际会展中心举办，2004 年起每年一届',
          },
          { k: '同期峰会', v: '中国—东盟商务与投资峰会，与东博会同期同地' },
          { k: '领导人会议', v: '中国—东盟领导人会议每年举行，2026 年 11 月举行第 29 次' },
          { k: '校内平台', v: '教育部东盟数字人文交流研究中心、中国东盟金融科技研究院' },
        ],
      },
    ],
    note: '东博会展期通常面向专业观众与公众分时段开放，参展观展需提前在官网报名。',
  },
  {
    k: 'care',
    t: '注意事项',
    sub: '出行前先看这几条',
    blocks: [
      {
        type: 'list',
        list: [
          {
            t: '证件',
            d: '护照有效期 6 个月以上，留足空白签证页；重要证件拍照存云端，与原件分开放',
          },
          {
            t: '宗教',
            d: '泰、柬、老、缅为佛教国家，进寺庙需遮肩过膝、脱鞋；马、印尼、文莱为伊斯兰国家，避免用左手递物，斋月白天不在公共场所饮食',
          },
          { t: '小费', d: '泰国、柬埔寨有给小费习惯；新加坡不收小费且部分场所禁烟极严' },
          {
            t: '交通',
            d: '泰国、马来西亚、新加坡、印尼、文莱靠左行驶；越南靠右。租摩托车务必戴头盔',
          },
          { t: '插座', d: '新加坡、马来西亚、文莱用英标三脚（G 型），需带转换头；其余多为两脚' },
          { t: '海关', d: '水果、肉类、种子等禁止携带入境；携带大额现金需按海关规定申报' },
          { t: '安全', d: '外交部全球领事保护与服务应急热线 12308；出行前查中国领事服务网安全提醒' },
        ],
      },
    ],
    note:
      '签证与入境口径核对于 ' +
      ASEAN_POLICY_CHECKED +
      '。各国法规会调整，出行前请在中国领事服务网 cs.mfa.gov.cn 或目的国使领馆官网再确认一次。',
  },
  {
    k: 'do',
    t: '怎么办理业务',
    sub: '签证、认证、留学、跨境电商',
    blocks: [
      {
        type: 'rows',
        rows: [
          { k: '护照', v: '户籍地或居住地公安机关出入境管理部门办理，16 周岁以上有效期 10 年' },
          { k: '互免签', v: '泰国、新加坡、马来西亚 —— 持普通护照直接入境，停留期限以官方公告为准' },
          { k: '电子签', v: '越南、柬埔寨、老挝、缅甸、印度尼西亚 —— 在各国移民局官方网站在线申请' },
          { k: '落地签', v: '印度尼西亚、柬埔寨、老挝、文莱 —— 抵达口岸办理，需备照片与费用' },
          { k: '提前申签', v: '菲律宾、缅甸 —— 需向使领馆或授权签证中心递交材料' },
          { k: '领事认证', v: '中国领事服务网 cs.mfa.gov.cn 查询办理流程与所需材料' },
          {
            k: '留学',
            v: '咨询学校国际教育学院，合作院校含马来西亚雪兰莪大学、泰国博乐大学、华侨崇圣大学、柬埔寨柬华理工学院',
          },
          { k: '跨境电商', v: '南宁为跨境电商综合试验区，企业备案与政策咨询走商务部门' },
        ],
      },
    ],
    note:
      '签证分类核对于 ' +
      ASEAN_POLICY_CHECKED +
      '。本页只做流程指引，不代办、不承诺时效与结果；材料清单以受理机构要求为准。',
  },
]
