export interface SourceRef {
  title?: string
  url?: string
  ch?: string
}

/** 条目时效状态：fresh 新近 / aging 偏旧 / stale 过期 / unknown 无日期无法判定 */
export type KbStatus = 'fresh' | 'aging' | 'stale' | 'unknown'

export interface KbItem {
  id: string
  cat: string
  line: string
  t: string
  c: string
  tags: string[]
  q: string[]
  s?: SourceRef
  /** 来源类型：官网 / 校内文件 / 站内整理 */
  source?: string
  /** 条目发布日期，YYYY-MM-DD（只到月的线索归一化为当月 01 日） */
  publishedAt?: string
  /** 最近一次更新/核对日期，YYYY-MM-DD */
  updatedAt?: string
  /** 本站采集快照日期，YYYY-MM-DD */
  collectedAt?: string
  /** 适用范围：全校 / 信息工程学院 / 2025级 等 */
  scope?: string
  status?: KbStatus
}

export interface Opportunity {
  id: string
  kind: string
  title: string
  org: string
  d?: string
  target?: string
  dirs: string[]
  scale?: string
  sum?: string
  flow?: string[]
  url?: string
  kindName?: string
  dirTxt?: string
}

export interface CareerKind {
  k: string
  n: string
}

export interface CareerStep {
  k: string
  n: string
  cls?: string
}

export interface CareerPrep {
  k: string
  n: string
  d?: string
}

export interface CareerData {
  opp: Opportunity[]
  kinds: CareerKind[]
  steps: CareerStep[]
  prep: CareerPrep[]
}

export interface CampusZoneItem {
  c: string
  n: string
  d?: string
  tel?: string
}

export interface CampusZone {
  k: string
  name: string
  alias?: string
  items: CampusZoneItem[]
}

export interface CampusCanteen {
  zone: string
  name: string
  n: number
  score?: string
  tag?: string
  cats?: string[]
  stalls?: string[]
}

export interface CampusShuttle {
  hours?: string
  note?: string
  cover?: string
  brand?: string
}

export interface CampusBike {
  points?: string[]
}

export interface CampusMap3DAnchor {
  id: string
  name: string
  x: number
  y: number
  custom?: boolean
}

export interface CampusMap3DRoute {
  id: string
  name: string
  pts: [number, number][]
}

export interface CampusMap3DArea {
  id: string
  name: string
  type: string
  pts: [number, number][]
}

export interface CampusMap3D {
  width: number
  height: number
  updatedAt?: string
  anchors: CampusMap3DAnchor[]
  routes: CampusMap3DRoute[]
  areas: CampusMap3DArea[]
}

export interface CampusTimetableRow {
  n: string
  t: string
  d?: string
}

export interface CampusLibrary {
  borrow?: string
  renew?: string
  overdue?: string
  hours?: string
}

export interface CampusBuilding {
  old: string
  now: string
  use?: string
}

export interface CampusPhone {
  n: string
  d?: string
  tel: string
  alt?: string
}

export interface CampusData {
  zones: CampusZone[]
  canteens: CampusCanteen[]
  shuttle: CampusShuttle
  bike: CampusBike
  phones: CampusPhone[]
  hotlines: CampusPhone[]
  timetable: CampusTimetableRow[]
  library: CampusLibrary
  buildings: CampusBuilding[]
  map3d?: CampusMap3D
}

export interface FoodStats {
  dishes?: number
  shops?: number
  insideShops?: number
  outShops?: number
  reviews?: number
  revGood?: number
  revMid?: number
  revBad?: number
  revRec?: number
  withImg?: number
  aiImg?: number
  odd?: number
}

export interface FoodCategory {
  k: string
  n: number
}

export interface ShopReview {
  u?: string
  d?: string
  x?: string
  rec?: string
  t?: string
}

export interface ShopRating {
  good?: number
  mid?: number
  bad?: number
}

export interface Shop {
  i: number
  name: string
  inside: boolean
  zone: string
  kind: string
  sales?: string
  sv?: number
  score?: string
  dist?: string
  minp?: string
  ship?: string
  reviews: ShopReview[]
  n?: number
  rc?: ShopRating
  revN?: number
  rated?: number
  goodPct?: number
  mk?: string
}

export interface Dish {
  i: number
  n: string
  shop: number
  shopName: string
  zone: string
  inside: boolean
  cat: string
  sold?: string
  sv?: number
  img: string
  sig: boolean
  desc?: string
  ai: boolean
}

export interface FoodSource {
  t?: string
  d?: string
  u?: string
}

export interface FoodData {
  ver?: string
  ts?: number
  imgDir?: string
  source?: FoodSource
  stats: FoodStats
  cats: FoodCategory[]
  shops: Shop[]
  dishes: Dish[]
}

export type SavedType = 'kb' | 'dish' | 'opp'

export interface SavedItem {
  type: SavedType
  id: string | number
  name: string
  ts: number
}

export interface Profile {
  name: string
  klass: string
}

export interface TimetableState {
  list: import('../lib/timetable').Course[]
  week: number
}
