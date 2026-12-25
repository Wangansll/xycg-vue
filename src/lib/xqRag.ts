import type { CampusData, Dish, KbItem, Opportunity, Shop, SourceRef } from '../types/site'
import type { KbSource } from '../types/xiaoqi'
import { lineName } from './presentation'

/**
 * 小栖 RAG 检索：覆盖百科条目、招聘岗位、食堂店铺与菜品、校园地点五类源。
 * 设计要点：
 * 1. 查询先做同义词/别名扩展，再逐候选打分；
 * 2. 打分层级：标题命中 > 标签/问题命中 > 正文命中；
 * 3. 同类按 id 去重，全局默认最多 6 条，每类不超过配额（默认 3）；
 * 4. 上下文按类型分组、带来源编号；无命中返回空数组，由前台兜底，不编造。
 */

export type RagType = 'kb' | 'opportunity' | 'dish' | 'shop' | 'place'

export type RagDomain = 'general' | 'career' | 'food' | 'place'

export interface RagSource extends KbSource {
  /** 来源类型：kb 百科/办事、opportunity 招聘、dish/shop 美食、place 地点 */
  type: RagType
  /** 展示标题（与 t 同步，兼容旧 KbSource 渲染） */
  title: string
  /** 来源标题，如「请假流程及材料」「吉利百矿集团」「一食堂」；没有就不带，不造假 */
  sourceTitle?: string
  /** 更新时间/批次日期，有则带；数据源没有就留空，不显示假时间 */
  updatedAt?: string
  /** 外部原始链接（招聘公告等） */
  url?: string
  /** 站内跳转路径 */
  route?: string
}

export interface RagInputs {
  kb: KbItem[]
  opportunities: Opportunity[]
  dishes: Dish[]
  shops: Shop[]
  campus: CampusData | null
  /** 美食数据快照日期，菜品/店铺统一挂这个更新时间 */
  foodSnapshot?: string
}

export interface RagOptions {
  topK?: number
  perType?: number
  minScore?: number
}

const STOP = new Set([
  '什么',
  '怎么',
  '怎样',
  '如何',
  '可以',
  '是否',
  '请问',
  '我们',
  '你们',
  '他们',
  '这个',
  '那个',
  '一下',
  '一个',
  '有没',
  '没有',
  '是不',
  '不是',
  '的话',
  '我需',
  '想要',
  '我想',
  '能能',
  '不能',
  '能不',
  '么办',
  '哪些',
  '哪个',
  '多少',
  '为什',
  '推荐',
  '建议',
  '觉得',
  '认为',
  '一般',
  '需要',
  '应该',
  '直接',
  '方便',
  '在哪',
  '儿有',
  '么去',
  '去学',
  '不有',
])

/** 同义词/别名分组：组内词在检索时互相扩展；组内顺序不影响权重。 */
const SYNONYMS: string[][] = [
  // 任务要求覆盖的必选词族
  ['请假条', '假条', '请假', '病假', '事假', '公假', '销假', '续假'],
  ['饭堂', '食堂', '餐厅', '吃饭', '午饭', '晚饭', '早餐', '点餐', '取餐'],
  ['快递', '驿站', '取件', '包裹', '取快递', '快递中心'],
  ['图书馆', '借书', '续借', '还书', '借阅', '自习', '藏书', '吉星楼'],
  ['报修', '维修', '水电', '坏了', '漏水', '跳闸', '门锁', '空调坏'],
  ['校招', '秋招', '春招', '校园招聘', '招聘', '应届', '求职', '岗位'],
  ['绩点', 'GPA', 'gpa', '学分', '成绩', '排名'],
  // 既有词族，保留以维持老查询的召回
  ['课表', '课程表', '上课', '教务'],
  ['宿舍', '寝室', '住宿', '几人间'],
  ['专业', '专业设置', '学什么', '有哪些专业'],
  ['学院', '院系', '哪个学院'],
  ['招生', '报考', '录取', '分数', '分数线', '专升本'],
  ['就业', '找工作', '实习', '毕业', 'offer'],
  ['地址', '在哪', '怎么走', '位置', '校址', '校区'],
  ['3D地图', '3d地图', '3d', '鸟瞰图', '校园地图', '导览图', '地图'],
  ['P区', 'p区', '电动车', '电单车', '共享电单车', '停车', '停车点', '还车', '充电', 'p点'],
  ['禁行区', '禁行', '禁停', '不能骑', '不能走'],
  ['步行路线', '可走路线', '路网', '步行', '路线', '通道'],
  [
    '吉贤楼',
    '吉智楼',
    '吉芯楼',
    '吉思楼',
    '2号教学楼',
    '3号教学楼',
    '6号教学楼',
    '7号教学楼',
    '二教',
    '三教',
    '六教',
    '七教',
  ],
  ['吉美楼', '综合楼', '行政楼'],
  ['吉山门', '吉海门', '西北门', '北门', '校门', '大门', '校门口'],
  ['楼名', '改名', '更名', '楼栋', '楼宇'],
  ['东盟', '东南亚', '十国'],
  ['泰国', '曼谷', '泰铢', '泰语'],
  ['越南', '河内', '越南盾', '越南语'],
  ['马来西亚', '吉隆坡', '马币', '林吉特'],
  ['新加坡', '新元', '狮城'],
  ['印度尼西亚', '印尼', '雅加达', '印尼盾'],
  ['菲律宾', '马尼拉', '比索'],
  ['柬埔寨', '金边', '瑞尔', '吴哥窟'],
  ['老挝', '万象', '基普'],
  ['缅甸', '内比都', '缅元'],
  ['文莱', '斯里巴加湾', '文莱元'],
  ['签证', '免签', '落地签', '电子签', '护照'],
  ['汇率', '换钱', '换算', '兑换'],
  ['时区', '时差', '北京时间', '插座', '电压', '插头'],
  ['AI', '人工智能', '大模型', '算力', '超算'],
  ['校名', '学校叫什么', '南宁数字科技学院', '相思湖学院', '数科'],
  ['电话', '联系方式', '官网', '网址'],
]

function tokenize(text: string): string[] {
  if (!text) return []
  const output: string[] = []
  const value = String(text).toLowerCase()
  const latin = value.match(/[a-z][a-z0-9+#._-]{1,}|\d+(?:\.\d+)?/g)
  if (latin) latin.forEach((word) => output.push('#' + word))
  const runs = value.match(/[\u4e00-\u9fa5]+/g)
  if (runs) {
    for (const run of runs) {
      for (let index = 0; index + 1 < run.length; index++) {
        const bigram = run.slice(index, index + 2)
        if (!STOP.has(bigram)) output.push(bigram)
      }
    }
  }
  return output
}

/** 构建同义词反向表：token -> 同族其他 token。 */
const SYN_MAP: Record<string, string[]> = {}
for (const group of SYNONYMS) {
  const flat: string[] = []
  for (const word of group) {
    for (const token of tokenize(word)) {
      if (!flat.includes(token)) flat.push(token)
    }
  }
  for (const token of flat) {
    if (!SYN_MAP[token]) SYN_MAP[token] = []
    for (const other of flat) {
      if (other !== token && !SYN_MAP[token].includes(other)) SYN_MAP[token].push(other)
    }
  }
}

function expandTokens(tokens: string[]): string[] {
  const extra: string[] = []
  for (const token of tokens) {
    for (const synonym of SYN_MAP[token] || []) {
      if (!extra.includes(synonym)) extra.push(synonym)
    }
  }
  return extra
}

// 打分权重：标题 > 标签/问题 > 正文；扩展同义词命中按对应层级打折。
const W_TITLE = 10
const W_TAG = 5
const W_BODY = 2
const W_EX_TITLE = 3
const W_EX_TAG = 1.5
const W_EX_BODY = 0.6
const PHRASE_BONUS = 4
const DOMAIN_BOOST = 1.2

type HitLevel = 'title' | 'tag' | 'body' | null

interface Candidate {
  type: RagType
  domain: RagDomain
  id: string | number
  title: string
  tags: string[]
  body: string
  sourceTitle?: string
  updatedAt?: string
  url?: string
  route?: string
  line?: string
  cat?: string
  s?: SourceRef
  titleTokens: Record<string, boolean>
  tagTokens: Record<string, boolean>
  bodyTokens: Record<string, boolean>
}

function toSet(tokens: string[]): Record<string, boolean> {
  const set: Record<string, boolean> = {}
  for (const token of tokens) set[token] = true
  return set
}

function makeCandidate(fields: Omit<Candidate, 'titleTokens' | 'tagTokens' | 'bodyTokens'>): Candidate {
  return {
    ...fields,
    titleTokens: toSet(tokenize(fields.title)),
    tagTokens: toSet(tokenize(fields.tags.join(' '))),
    bodyTokens: toSet(tokenize(fields.body)),
  }
}

/** 领域提示词：用于给同域候选一个小幅加成，避免泛查询时美食/招聘/地点全被正文条目挤掉。 */
const DOMAIN_HINTS: Record<Exclude<RagDomain, 'general'>, RegExp> = {
  career: /招聘|校招|秋招|春招|校园招聘|实习|岗位|求职|找工作|offer|吉利|极氪|百矿|宣讲|应聘/,
  food: /食堂|饭堂|餐厅|吃饭|午饭|晚饭|早餐|吃什么|好吃|粉|面|饭|粥|奶茶|咖啡|餐|菜|小吃|卤|烤|饮品|螺蛳粉|米线|汉堡|炸鸡|档口/,
  place:
    /在哪|哪里|位置|怎么走|楼|门|超市|医务|医疗|安保|报警|洗衣|快递|驿站|取件|摆渡|校车|单车|体育馆|球场|打印|失物|宿舍|寝室|热水|直饮水|便利店|P区|p区|禁行|禁停|停车|电动车|地图|鸟瞰|3d|3D|路网|步行|路线|导航/,
}

function scoreCandidate(
  cand: Candidate,
  queryTokens: string[],
  expandedTokens: string[],
  query: string,
): { score: number; level: HitLevel } {
  let score = 0
  let level: HitLevel = null

  const hit = (token: string, titleW: number, tagW: number, bodyW: number): void => {
    if (cand.titleTokens[token]) {
      score += titleW
      level = 'title'
    } else if (cand.tagTokens[token]) {
      score += tagW
      if (!level) level = 'tag'
    } else if (cand.bodyTokens[token]) {
      score += bodyW
      if (!level) level = 'body'
    }
  }

  for (const token of queryTokens) hit(token, W_TITLE, W_TAG, W_BODY)
  for (const token of expandedTokens) hit(token, W_EX_TITLE, W_EX_TAG, W_EX_BODY)

  // 整句短语命中（标题/标签/正文），给固定加成，位置越靠前权重越高。
  const phrase = String(query || '')
    .toLowerCase()
    .replace(/\s+/g, '')
  if (phrase.length >= 2) {
    const hayTitle = cand.title.toLowerCase()
    const hayTag = cand.tags.join(' ').toLowerCase()
    const hayBody = cand.body.toLowerCase()
    if (hayTitle.includes(phrase)) score += PHRASE_BONUS
    else if (hayTag.includes(phrase)) score += PHRASE_BONUS * 0.6
    else if (hayBody.includes(phrase)) score += PHRASE_BONUS * 0.3
  }

  for (const domain of ['career', 'food', 'place'] as const) {
    if (cand.domain === domain && DOMAIN_HINTS[domain].test(query)) score += DOMAIN_BOOST
  }

  return { score, level }
}

function kbToCandidate(item: KbItem): Candidate {
  return makeCandidate({
    type: 'kb',
    domain: 'general',
    id: item.id,
    title: item.t,
    tags: [...(item.tags || []), ...(item.q || [])],
    body: item.c,
    sourceTitle: item.s?.title,
    url: item.s?.url || undefined,
    route: item.line === 'docs' ? '/campus?tab=guide' : item.line === 'asean' ? '/asean' : '/campus',
    line: item.line,
    cat: item.cat,
    s: item.s,
  })
}

function oppToCandidate(opp: Opportunity): Candidate {
  return makeCandidate({
    type: 'opportunity',
    domain: 'career',
    id: opp.id,
    title: opp.title,
    tags: [opp.org, opp.dirTxt || '', opp.kindName || '', opp.target || '', ...(opp.dirs || [])],
    body: [opp.target, opp.sum, opp.scale, (opp.flow || []).join('；')].filter(Boolean).join('；'),
    sourceTitle: opp.org,
    updatedAt: opp.d || undefined,
    url: opp.url || undefined,
    route: '/geely',
  })
}

function dishToCandidate(dish: Dish, snapshot?: string): Candidate {
  return makeCandidate({
    type: 'dish',
    domain: 'food',
    id: dish.i,
    title: dish.n,
    tags: [dish.cat, dish.shopName, dish.zone],
    body: [dish.desc, dish.sold].filter(Boolean).join('；'),
    sourceTitle: dish.shopName,
    updatedAt: snapshot,
    route: '/food',
  })
}

function shopToCandidate(shop: Shop, snapshot?: string): Candidate {
  const reviews = (shop.reviews || []).map((review) => review.x || '').filter(Boolean)
  return makeCandidate({
    type: 'shop',
    domain: 'food',
    id: shop.i,
    title: shop.name,
    tags: [shop.kind, shop.zone],
    body: [reviews.join('；'), shop.score ? `评分 ${shop.score}` : ''].filter(Boolean).join('；'),
    sourceTitle: shop.zone,
    updatedAt: snapshot,
    route: '/food',
  })
}

function campusToCandidates(campus: CampusData | null): Candidate[] {
  if (!campus) return []
  const output: Candidate[] = []

  for (const zone of campus.zones || []) {
    output.push(
      makeCandidate({
        type: 'place',
        domain: 'place',
        id: `zone-${zone.k}`,
        title: zone.name,
        tags: [zone.alias || '', '分区', '岭区'],
        body: (zone.items || []).map((item) => `${item.n}：${item.d || ''}`).join('；'),
        sourceTitle: '校园分区',
        route: '/campus',
      }),
    )
    ;(zone.items || []).forEach((item, index) => {
      output.push(
        makeCandidate({
          type: 'place',
          domain: 'place',
          id: `zone-item-${zone.k}-${index}`,
          title: item.n,
          tags: [item.c, zone.name, zone.alias || ''],
          body: [item.d || '', item.tel ? `电话 ${item.tel}` : ''].filter(Boolean).join('；'),
          sourceTitle: `${zone.name}${zone.alias ? `（${zone.alias}）` : ''}`,
          route: '/campus',
        }),
      )
    })
  }

  for (const canteen of campus.canteens || []) {
    output.push(
      makeCandidate({
        type: 'place',
        domain: 'place',
        id: `canteen-${canteen.name}`,
        title: canteen.name,
        tags: [canteen.zone, canteen.tag || '', ...(canteen.cats || []), ...(canteen.stalls || [])],
        body: [
          canteen.tag || '',
          (canteen.cats || []).join('、'),
          canteen.score ? `评分 ${canteen.score}` : '',
          `${canteen.n} 家档口`,
        ]
          .filter(Boolean)
          .join('；'),
        sourceTitle: canteen.zone,
        route: '/campus',
      }),
    )
  }

  for (const building of campus.buildings || []) {
    output.push(
      makeCandidate({
        type: 'place',
        domain: 'place',
        id: `building-${building.old}`,
        title: building.now,
        tags: [building.old, building.use || ''],
        body: building.use || '',
        sourceTitle: '楼栋对照',
        route: '/campus',
      }),
    )
  }

  const map3d = campus.map3d
  if (map3d) {
    const anchors = map3d.anchors || []
    const width = Number(map3d.width) || 2047
    const height = Number(map3d.height) || 1152
    const distance = (x: number, y: number, anchor: { x: number; y: number }): number =>
      Math.hypot((anchor.x - x) * width, (anchor.y - y) * height)
    const nearestNames = (x: number, y: number, excludeId = '', limit = 3): string[] =>
      anchors
        .filter((anchor) => anchor.id !== excludeId && anchor.name)
        .map((anchor) => ({ name: anchor.name, d: distance(x, y, anchor) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, limit)
        .map((item) => item.name)

    output.push(
      makeCandidate({
        type: 'place',
        domain: 'place',
        id: 'map3d-summary',
        title: '校园3D地图',
        tags: [
          '3D地图',
          '3d',
          '鸟瞰图',
          '校园地图',
          '导览图',
          '步行路网',
          '电动车P区',
          '禁行区',
          '怎么走',
          '导航',
        ],
        body: `校园导览已统一使用3D鸟瞰图：标注${anchors.length}个地点、${(map3d.routes || []).length}段可步行路线、${(map3d.areas || []).length}个区域。3D图上的橙色线是可走路网，蓝区是电动车P区，红区是禁行区。`,
        sourceTitle: '校园导览3D',
        route: '/campus',
      }),
    )

    for (const anchor of anchors) {
      const nearby = nearestNames(anchor.x, anchor.y, anchor.id, 3)
      output.push(
        makeCandidate({
          type: 'place',
          domain: 'place',
          id: `map3d-anchor-${anchor.id}`,
          title: anchor.name,
          tags: ['3D地图', '鸟瞰图', '校园地点', anchor.custom ? '自定义点位' : '锚点', ...nearby],
          body: [
            anchor.custom ? '校园3D鸟瞰图上的自定义点位' : '校园3D鸟瞰图上的地点锚点',
            nearby.length ? `附近：${nearby.join('、')}` : '',
            '可在校园导览3D地图查看位置',
          ]
            .filter(Boolean)
            .join('；'),
          sourceTitle: '校园3D地图',
          route: '/campus',
        }),
      )
    }

    for (const [index, route] of (map3d.routes || []).entries()) {
      const pts = route.pts || []
      if (pts.length < 2) continue
      const start = nearestNames(pts[0][0], pts[0][1], '', 1)[0] || '未标注端点'
      const end = nearestNames(pts[pts.length - 1][0], pts[pts.length - 1][1], '', 1)[0] || '未标注端点'
      output.push(
        makeCandidate({
          type: 'place',
          domain: 'place',
          id: `map3d-route-${route.id || index}`,
          title: route.name || `步行路线 ${index + 1}`,
          tags: ['3D地图', '步行路线', '可走路线', '路网', '路线', start, end],
          body: `3D鸟瞰图上的橙色可步行路线；起点靠近${start}，终点靠近${end}，共${pts.length}个拐点。`,
          sourceTitle: '校园3D步行路网',
          route: '/campus',
        }),
      )
    }

    for (const [index, area] of (map3d.areas || []).entries()) {
      const pts = area.pts || []
      if (pts.length < 3) continue
      const cx = pts.reduce((sum, point) => sum + point[0], 0) / pts.length
      const cy = pts.reduce((sum, point) => sum + point[1], 0) / pts.length
      const near = nearestNames(cx, cy, '', 1)[0] || '校园内'
      const label =
        area.type === 'ebike'
          ? '电动车 P 区（蓝色）'
          : area.type === 'noRide'
            ? '禁行区（红色）'
            : '学校范围（绿色）'
      output.push(
        makeCandidate({
          type: 'place',
          domain: 'place',
          id: `map3d-area-${area.id || index}`,
          title: area.name || (area.type === 'ebike' ? `电动车P区${index + 1}` : `禁行区${index + 1}`),
          tags: ['3D地图', '区域', label, '电动车', 'P区', '停车', '禁行区', '禁行', near],
          body: `校园3D鸟瞰图上的${label}，靠近${near}；蓝色区域可停电动车，红色区域禁止骑行/通行。`,
          sourceTitle: '校园3D地图区域',
          route: '/campus',
        }),
      )
    }
  }

  return output
}

function toSource(cand: Candidate, score: number): RagSource {
  return {
    type: cand.type,
    id: String(cand.id),
    title: cand.title,
    t: cand.title,
    c: cand.body.slice(0, 900),
    line: cand.line || '',
    cat: cand.cat || '',
    s: cand.s,
    sourceTitle: cand.sourceTitle,
    updatedAt: cand.updatedAt,
    url: cand.url,
    route: cand.route,
    score: Math.round(score * 100) / 100,
  }
}

/** 主检索入口：跨五类源打分、去重、配额后返回引用列表；无命中返回 []。 */
export function retrieveRag(inputs: RagInputs, query: string, options: RagOptions = {}): RagSource[] {
  const topK = options.topK ?? 6
  const perType = options.perType ?? 3
  const minScore = options.minScore ?? 1

  const rawQuery = String(query || '').trim()
  if (!rawQuery) return []

  const queryTokens = tokenize(rawQuery)
  if (!queryTokens.length) return []
  const uniqueQuery: string[] = []
  for (const token of queryTokens) {
    if (!uniqueQuery.includes(token)) uniqueQuery.push(token)
  }
  // 先扩展再打分：查询词的同义词一并参与命中计算。
  const expanded = expandTokens(uniqueQuery)

  const candidates: Candidate[] = [
    ...(inputs.kb || []).map(kbToCandidate),
    ...(inputs.opportunities || []).map(oppToCandidate),
    ...(inputs.dishes || []).map((dish) => dishToCandidate(dish, inputs.foodSnapshot)),
    ...(inputs.shops || []).map((shop) => shopToCandidate(shop, inputs.foodSnapshot)),
    ...campusToCandidates(inputs.campus),
  ]

  const scored = candidates
    .map((cand) => {
      const { score } = scoreCandidate(cand, uniqueQuery, expanded, rawQuery)
      return { cand, score }
    })
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score)

  // 同类按 id 去重：先到先得（排序靠前的保留）。
  const seen = new Set<string>()
  const deduped: { cand: Candidate; score: number }[] = []
  for (const entry of scored) {
    const key = `${entry.cand.type}:${entry.cand.id}`
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(entry)
  }

  // 类型配额 + 全局条数上限。
  const typeCount = new Map<RagType, number>()
  const kept: RagSource[] = []
  for (const entry of deduped) {
    if (kept.length >= topK) break
    const count = typeCount.get(entry.cand.type) || 0
    if (count >= perType) continue
    typeCount.set(entry.cand.type, count + 1)
    kept.push(toSource(entry.cand, entry.score))
  }

  return kept
}

/** 旧入口兼容：只检索 kb 条目，行为与此前一致。 */
export function retrieveKb(items: KbItem[], query: string, options: RagOptions = {}): RagSource[] {
  return retrieveRag({ kb: items, opportunities: [], dishes: [], shops: [], campus: null }, query, {
    topK: options.topK ?? 3,
    perType: options.perType ?? 3,
    minScore: options.minScore,
  })
}

/** 来源类型在前台展示的中文标签。 */
export function sourceLabel(source: Pick<RagSource, 'type'> & { line?: string }): string {
  if (source.type === 'kb') return source.line === 'docs' ? '办事' : '百科'
  if (source.type === 'opportunity') return '招聘'
  if (source.type === 'dish' || source.type === 'shop') return '美食'
  return '地点'
}

/** 上下文分组顺序：百科/办事 → 招聘 → 美食 → 地点。 */
const GROUP_ORDER: RagType[] = ['kb', 'opportunity', 'dish', 'shop', 'place']

function groupKey(source: RagSource): string {
  return sourceLabel(source)
}

/**
 * 把命中结果拼成注入模型的上下文：按类型分组、逐条编号，
 * 明确要求模型引用标注编号与来源，查不到就直说，不许编。
 */
export function buildRagContext(hits: RagSource[]): string {
  if (!hits.length) return ''

  const groups = new Map<string, RagSource[]>()
  for (const source of hits) {
    const key = groupKey(source)
    const list = groups.get(key) || []
    list.push(source)
    groups.set(key, list)
  }

  // 按 GROUP_ORDER 对应的类型稳定分组顺序。
  const orderedKeys: string[] = []
  for (const type of GROUP_ORDER) {
    const source = hits.find((item) => item.type === type)
    if (!source) continue
    const key = groupKey(source)
    if (!orderedKeys.includes(key)) orderedKeys.push(key)
  }

  const lines: string[] = [
    '【校内资料】',
    '引用规则：回答引用下面资料时在句末标注对应编号（如 [1]）并注明来源；资料没写的数字、时间、价格、电话、地点不要补；不确定就说没查到，不要编造。',
  ]

  let number = 0
  for (const key of orderedKeys) {
    const list = groups.get(key) || []
    if (!list.length) continue
    lines.push('', `■ ${key}`)
    for (const source of list) {
      number += 1
      const sourceParts: string[] = []
      if (source.sourceTitle) sourceParts.push(source.sourceTitle)
      else if (source.type === 'kb') sourceParts.push(lineName(source.line || ''))
      if (source.updatedAt) sourceParts.push(`更新于 ${source.updatedAt}`)
      const sourceText = sourceParts.length ? `（${sourceParts.join(' · ')}）` : ''
      lines.push(`[${number}] ${source.t}${sourceText}`)
      if (source.c) lines.push(source.c)
    }
  }

  return lines.join('\n')
}
