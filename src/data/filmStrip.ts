// 主页胶片条的一段配置。
// 叙事单位是「一天的动线」，不是功能清单——上段 HomeShowreel 已经按功能讲过了，
// 这里每一格是一次具体的使用：某个时刻、某个麻烦、某个真实页面。

export type FilmKind = 'search' | 'timetable' | 'food' | 'map' | 'asean' | 'geely' | 'xiaoqi'

export interface FilmScene {
  /** 时刻，胶片段标，等宽体显示 */
  time: string
  /** 这一幕的标题 */
  title: string
  /** 巨号描边水印词，与 HomeShowreel 的 data-ghost 同一套视觉语言 */
  ghost: string
  /** 画格里渲染哪一类真实数据 */
  kind: FilmKind
  /** 一句人话说明 */
  note: string
  /** 落到哪个站内路由 */
  to: string
  /** 行动按钮文案 */
  cta: string
}

export const FILM_SCENES: FilmScene[] = [
  {
    time: '07:20',
    title: '早上出门',
    ghost: 'SEARCH',
    kind: 'search',
    note: '输入「请假怎么办理」，结果直接带出处标题，不用再翻通知原文。',
    to: '/search',
    cta: '去搜索',
  },
  {
    time: '09:00',
    title: '第一节课',
    ghost: 'TIMETABLE',
    kind: 'timetable',
    note: '导入一次教务文本，整周自动排好；教室在几楼，格子上一眼看到。',
    to: '/timetable',
    cta: '打开课表',
  },
  {
    time: '12:10',
    title: '午饭',
    ghost: 'FOOD',
    kind: 'food',
    note: '两千多道菜按档口和评分排开，转盘停在最想吃的那一道。',
    to: '/food',
    cta: '看菜单',
  },
  {
    time: '15:30',
    title: '找楼',
    ghost: 'MAP',
    kind: 'map',
    note: '两个门同时起步，17 层扩完 182 段路网。',
    to: '/campus',
    cta: '打开地图',
  },
  {
    time: '19:00',
    title: '准备出国',
    ghost: 'ASEAN',
    kind: 'asean',
    note: '十国一行，签证口径、时差、清单都在，出国前先看这一页。',
    to: '/asean',
    cta: '打开东盟专区',
  },
  {
    time: '21:00',
    title: '投简历',
    ghost: 'GEELY',
    kind: 'geely',
    note: '培养、正式、实习、宣讲分开列，每条都能点回原通知。',
    to: '/geely',
    cta: '看吉利专区',
  },
  {
    time: '22:40',
    title: '还有问题',
    ghost: 'XIAOQI',
    kind: 'xiaoqi',
    note: '流程、材料、办理地点一次给全；答不上就直说，不编。',
    to: '/xiaoqi',
    cta: '去问小栖',
  },
]

/** 胶片条顶部刻度点与时刻标签共用这份顺序。 */
export const FILM_TIMES = FILM_SCENES.map((scene) => scene.time)
