import type { CampusData, CampusZone } from '../types/site'
import { SLOTS } from './timetable'
import type { Course } from './timetable'

/**
 * 校园路线与地点索引。
 *
 * 站点没有实时定位，也没有精确里程/坐标，所以这里只能按「分区顺序」给方向，
 * 不编造米数和步行时间；界面上必须把这一点说清楚。
 */

export interface CampusPlace {
  id: string
  name: string
  zone: string
  kind: string
  desc?: string
  tel?: string
  /** 3D 地图上的锚点 id，用于路线规划 */
  mapId?: string
}

export type RouteMode = 'walk' | 'ebike' | 'car'

export const ROUTE_MODE_LABEL: Record<RouteMode, string> = {
  walk: '步行',
  ebike: '共享电动车',
  car: '轿车',
}

const CAR_HINT = /轿车|开车|驾车|汽车|机动车/
const EBIKE_HINT = /共享电动车|共享电单车|电动车|电单车|骑车|骑行|骑过去|扫辆?车/
const WALK_HINT = /走路|步行|徒步|走过去|溜达/

/** 问句里出现的所有出行方式，按提到先后排序；一个都没提就默认步行。 */
export function routeModesFromText(text: string): RouteMode[] {
  const raw = String(text || '')
  const found: Array<{ index: number; mode: RouteMode }> = []
  const collect = (re: RegExp, mode: RouteMode): void => {
    const match = raw.match(re)
    if (match && typeof match.index === 'number') found.push({ index: match.index, mode })
  }
  collect(CAR_HINT, 'car')
  collect(EBIKE_HINT, 'ebike')
  collect(WALK_HINT, 'walk')
  found.sort((a, b) => a.index - b.index)
  const modes: RouteMode[] = []
  for (const item of found) if (!modes.includes(item.mode)) modes.push(item.mode)
  return modes.length ? modes : ['walk']
}

/**
 * 从问句里判断要画哪张路网。
 * 多种方式都提到时取最先提到的那一种（“怎么走路去…如果开电动车呢”先答步行），
 * 其余方式交给界面上的模式切换按钮。没有明确说骑车/开车就按步行，避免默认把学生导到机动车道。
 */
export function routeModeFromText(text: string): RouteMode {
  return routeModesFromText(text)[0]
}

const MAP_ALIASES: Array<[RegExp, string]> = [
  [/吉星楼|图书馆/, 'lib'],
  [/吉美楼|综合楼/, 'complex'],
  [/吉贤楼|2[#号]?教学楼|二教|2教/, 't2'],
  [/吉智楼|3[#号]?教学楼|三教|3教/, 't3'],
  [/吉芯楼|6[#号]?(实验|教学)楼|六教|6教/, 'lab6'],
  [/吉思楼|7[#号]?教学楼|七教|7教/, 't7'],
  [/1岭食堂|一岭食堂|1号?食堂|一食堂/, 'c1-3'],
  [/2岭食堂|二岭食堂|2号?食堂|二食堂/, 'c2'],
  [/3岭食堂|三岭食堂|3号?食堂|三食堂/, 'c3'],
  [/4岭食堂|四岭食堂|4号?食堂|四食堂/, 'c4'],
  [/快递(服务)?中心|快递站|快递|吉海门|北门/, 'express'],
  [/吉山门|西北门|安保中心|保卫室/, 'security'],
  [/二号校门|二号门|2号门/, 'gate2'],
  [/主入口|一号门|1号门/, 'gate1'],
  [/田径场|田径运动场/, 'track'],
  [/风雨球园/, 'fengyu'],
]

/** 地点名 → 3D 地图锚点。旧称和新称都能落到同一个点。 */
export function mapIdForName(name: string): string | undefined {
  const n = String(name || '').replace(/\s+/g, '')
  for (const [re, id] of MAP_ALIASES) if (re.test(n)) return id
  const dorm = n.match(/([1-4])岭\s*(\d+)/)
  if (dorm) return `d${dorm[1]}-${dorm[2]}`
  return undefined
}

function mapIdAt(text: string, preferLast = false): string | undefined {
  let best: string | undefined
  let bestIndex = preferLast ? -1 : Number.POSITIVE_INFINITY
  for (const [re, id] of MAP_ALIASES) {
    const global = new RegExp(re.source, 'g')
    let match: RegExpExecArray | null
    while ((match = global.exec(text))) {
      if (preferLast ? match.index > bestIndex : match.index < bestIndex) {
        best = id
        bestIndex = match.index
      }
      if (!preferLast) break
    }
  }
  if (best) return best
  const dorm = text.match(/([1-4])岭\s*(\d+)/)
  return dorm ? `d${dorm[1]}-${dorm[2]}` : undefined
}

const ROUTE_HINT = /怎么走|路线|先去|再去|然后|回到|返回|→|->|—>|⇒/
/** “从 A 到 B”这类两点直连问法没有分隔词，也算在问路。 */
const PAIR_HINT = /从[^，。；：\n]{1,18}(到|去到|走到|去)/
/** 出现任意一个分隔词就按多站路线解析，而不是两点直连。 */
const MULTI_HINT = /然后|再去|接着|之后去|随后去|回到|返回|最后|再到|→|->|—>|⇒/
const SPLIT_RE = /然后去|然后再去|再去|接着去|之后去|随后去|回到|返回|最后去|最后到|最后|再到|→|->|—>|⇒/
/** 只取第一组「从 A 到 B」；后面的比较从句、顺带提到的地点都不算路线。 */
const PAIR_RE = /从[“"「]?([^，。；：\n]{1,18}?)(?:去到|走到|到|去)([^，。；：\n]{1,18})/

/** 按出现顺序扫出整段文字里的地点锚点。 */
function orderedPlaceIds(text: string): string[] {
  const hits: Array<{ index: number; id: string }> = []
  for (const [re, id] of MAP_ALIASES) {
    const global = new RegExp(re.source, 'g')
    let match: RegExpExecArray | null
    while ((match = global.exec(text))) hits.push({ index: match.index, id })
  }
  const dorm = /([1-4])岭\s*(\d+)/g
  let hit: RegExpExecArray | null
  while ((hit = dorm.exec(text))) hits.push({ index: hit.index, id: `d${hit[1]}-${hit[2]}` })
  hits.sort((a, b) => a.index - b.index)
  const ids: string[] = []
  for (const item of hits) if (ids[ids.length - 1] !== item.id) ids.push(item.id)
  return ids
}

/** 第一个分隔词之前的片段可能跨句夹着解释文字，只保留最后一句。 */
function lastSentence(text: string): string {
  const breaks = ['。', '？', '！', '；', '\n']
  let cut = -1
  for (const mark of breaks) cut = Math.max(cut, text.lastIndexOf(mark))
  return text.slice(cut + 1)
}

/**
 * 从一段路线文字里提取地图锚点顺序。
 * 支持箭头、“从…去…然后去…再去…回到…”这种口语问法，也支持“从 A 到 B 怎么走”两点直连；
 * 只做保守提取：没有问路意图或少于两个地点时返回空数组，避免每条聊天都弹路线。
 *
 * 起点优先取「从」后面那个地点；没写「从」时取第一段里最先出现的地点，
 * 保证“1号门走到吉芯楼然后拿快递…”这种省略「从」的写法不会把起点丢掉。
 */
export function routeStopsFromText(text: string): string[] {
  const raw = String(text || '')
  if (!ROUTE_HINT.test(raw) && !PAIR_HINT.test(raw)) return []

  // 两点直连：只认第一组「从 A 到 B」，不做整段扫描，
  // 否则“路上会经过快递站”“还是从 3 岭 6 栋到图书馆近”里的地点会被当成途经站。
  if (!MULTI_HINT.test(raw)) {
    const pair = raw.match(PAIR_RE)
    if (pair) {
      const from = mapIdAt(pair[1])
      const to = mapIdAt(pair[2])
      if (from && to && from !== to) return [from, to]
    }
  }

  const arrow = /→|->|—>|⇒/.test(raw)
  const parts = arrow ? raw.split(/→|->|—>|⇒/) : raw.split(SPLIT_RE)

  const ids: string[] = []
  if (parts.length >= 2) {
    const headIds = orderedPlaceIds(lastSentence(parts[0]))
    const from = raw.match(/从[“"「]?([^，。；：\n]{1,18})/)
    const startId = (from && mapIdAt(from[1])) || headIds[0]
    if (startId) ids.push(startId)
    // 起点之后的地点按出现顺序全部收进来，不再只取最后一个（否则会漏掉中间站）。
    const at = startId ? headIds.indexOf(startId) : -1
    for (const id of at >= 0 ? headIds.slice(at + 1) : headIds) ids.push(id)
    for (const part of parts.slice(1)) {
      for (const id of orderedPlaceIds(part)) ids.push(id)
    }
  }

  const cleaned = ids.filter((id, index) => id !== ids[index - 1])
  if (cleaned.length > 1) return cleaned
  // 没有分隔词的两点问法：按出现顺序整段扫一遍。
  const scanned = orderedPlaceIds(raw)
  return scanned.length > 1 ? scanned : []
}

/** 校区里常见的旧称/简称，课表里的教室名常写旧楼名。 */
const BUILDING_ALIAS: Record<string, string> = {
  图书馆: '吉星楼',
  综合楼: '吉美楼',
  '2 号教学楼': '吉贤楼',
  '3 号教学楼': '吉智楼',
  '6 号教学楼': '吉芯楼',
  '7 号教学楼': '吉思楼',
  二号教学楼: '吉贤楼',
  三号教学楼: '吉智楼',
  六号教学楼: '吉芯楼',
  七号教学楼: '吉思楼',
  '2# 教学楼': '吉贤楼',
  '3# 教学楼': '吉智楼',
  '6# 教学楼': '吉芯楼',
  '7# 教学楼': '吉思楼',
  二教: '吉贤楼',
  三教: '吉智楼',
  六教: '吉芯楼',
  七教: '吉思楼',
}

export function canonicalBuilding(name: string): string {
  const key = String(name || '').trim()
  return BUILDING_ALIAS[key] || key
}

/** 把分区设施、食堂、楼名整理成可搜索的地点列表。 */
export function buildPlaces(campus: CampusData | null | undefined): CampusPlace[] {
  if (!campus) return []
  const places: CampusPlace[] = []
  for (const zone of campus.zones || []) {
    for (const item of zone.items || []) {
      places.push({
        id: `f-${zone.k}-${item.n}`,
        name: item.n,
        zone: zone.name,
        kind: item.c,
        desc: item.d,
        tel: item.tel,
        mapId: mapIdForName(item.n),
      })
    }
  }
  for (const canteen of campus.canteens || []) {
    places.push({
      id: `c-${canteen.name}`,
      name: canteen.name,
      zone: canteen.zone,
      kind: '食堂',
      desc: `${canteen.n ?? '—'} 家档口${canteen.tag ? ' · ' + canteen.tag : ''}`,
      mapId: mapIdForName(canteen.name),
    })
  }
  for (const building of campus.buildings || []) {
    // 楼名对照里没有分区信息，挂到「教学区」由用户自行确认位置
    places.push({
      id: `b-${building.old}`,
      name: building.now,
      zone: '教学区',
      kind: '楼宇',
      desc: `${building.use || ''}${building.old ? ' · 旧称 ' + building.old : ''}`,
      mapId: mapIdForName(building.now) || mapIdForName(building.old),
    })
  }
  return places
}

/** 按名称/旧称/说明做包含匹配，先精确后模糊；空关键词返回 null。 */
export function findPlace(places: CampusPlace[], keyword: string): CampusPlace | null {
  const raw = String(keyword || '').trim()
  if (!raw) return null
  const target = canonicalBuilding(raw).toLowerCase()
  const exact = places.find((place) => place.name.toLowerCase() === target)
  if (exact) return exact
  return (
    places.find(
      (place) =>
        place.name.toLowerCase().includes(target) ||
        canonicalBuilding(place.name).toLowerCase().includes(target) ||
        (place.desc || '').toLowerCase().includes(target),
    ) || null
  )
}

export interface RouteStep {
  text: string
}

export interface CampusRoute {
  from: string
  to: string
  /** 途经分区，含起点与终点 */
  chain: string[]
  steps: RouteStep[]
  /** 跨了几个分区，仅用于排序展示，不代表距离 */
  hops: number
}

/**
 * 按分区顺序规划路线。分区间没有实测路网，只承诺「方向与顺序」，
 * 同区直接提示步行可达，不给出编造的米数。
 */
export function planRoute(
  zones: CampusZone[],
  fromZone: string,
  toZone: string,
  mode: RouteMode = 'walk',
): CampusRoute | null {
  const names = (zones || []).map((zone) => zone.name)
  const from = names.indexOf(fromZone)
  const to = names.indexOf(toZone)
  if (from < 0 || to < 0) return null
  const label = ROUTE_MODE_LABEL[mode]
  if (from === to) {
    return {
      from: fromZone,
      to: toZone,
      chain: [fromZone],
      hops: 0,
      steps: [
        { text: `起点和终点都在「${fromZone}」，路线已按校园${label}路网画在地图上。` },
        { text: '起点按分区代表楼栋估算，具体楼栋入口以现场路牌为准。' },
      ],
    }
  }
  const step = from < to ? 1 : -1
  const chain: string[] = []
  for (let index = from; index !== to + step; index += step) chain.push(names[index])

  const steps: RouteStep[] = [
    { text: `从「${fromZone}」出发，沿校园主路往${step > 0 ? '后一岭' : '前一岭'}方向走。` },
  ]
  for (let index = 1; index < chain.length - 1; index++) {
    steps.push({ text: `途经「${chain[index]}」，继续保持同一方向，不要折返。` })
  }
  steps.push({ text: `进入「${toZone}」后按楼栋/档口指示牌找到目的地。` })
  steps.push({ text: `地图左上角显示按${label}路网估算的里程和预计时间，起点按分区代表楼栋估算。` })

  return { from: fromZone, to: toZone, chain, hops: Math.abs(to - from), steps }
}

export function planRouteToPlace(
  zones: CampusZone[],
  fromZone: string,
  place: CampusPlace,
  mode: RouteMode = 'walk',
): CampusRoute | null {
  const byZone = planRoute(zones, fromZone, place.zone, mode)
  if (byZone) return byZone
  if (!place.mapId) return null
  const label = ROUTE_MODE_LABEL[mode]
  return {
    from: fromZone,
    to: place.name,
    chain: [fromZone, place.name],
    hops: 1,
    steps: [
      { text: `从「${fromZone}」出发，路线已按校园${label}路网画在地图上。` },
      { text: `目的地是「${place.name}」，地图左上角显示里程和预计时间。` },
      { text: '起点按分区代表楼栋估算，具体楼栋入口以现场路牌为准。' },
    ],
  }
}

function minutesOf(time: string): number {
  const match = String(time).match(/(\d{1,2}):(\d{2})/)
  if (!match) return Number.NaN
  return Number(match[1]) * 60 + Number(match[2])
}

export interface UpcomingCourse {
  course: Course
  /** 上课开始时间，HH:mm */
  start: string
  /** 距离上课还有多少分钟，已上课则为负 */
  minutesLeft: number
}

/**
 * 找「今天还没上完的下一节课」。day 用 1–7（周一为 1），
 * 与课表数据一致；节次时间取 SLOTS，避免页面里再抄一份时间表。
 */
export function nextCourseToday(courses: Course[], now: Date = new Date()): UpcomingCourse | null {
  const day = now.getDay() === 0 ? 7 : now.getDay()
  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const today = courses
    .filter((course) => Number(course.day) === day)
    .map((course) => {
      const slot = SLOTS.find((item) => item.k === Number(course.s)) || SLOTS[0]
      const start = String(slot.time).split('-')[0]
      const end = String(slot.time).split('-')[1] || start
      return { course, start, startMinutes: minutesOf(start), endMinutes: minutesOf(end) }
    })
    .filter((item) => Number.isFinite(item.startMinutes) && Number.isFinite(item.endMinutes))
    .filter((item) => item.endMinutes >= nowMinutes)
    .sort((a, b) => a.startMinutes - b.startMinutes)

  if (!today.length) return null
  const first = today[0]
  return { course: first.course, start: first.start, minutesLeft: first.startMinutes - nowMinutes }
}
