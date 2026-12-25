export interface NavItem {
  key: string
  label: string
  to: string
}

export interface FooterColumn {
  title: string
  links: Array<{ label: string; to: string }>
}

export const primaryNav: NavItem[] = [
  { key: 'home', label: '首页', to: '/home' },
  { key: 'xiaoqi', label: '小栖', to: '/xiaoqi' },
  { key: 'campus', label: '校园资讯', to: '/campus' },
  { key: 'geely', label: '吉利', to: '/geely' },
  { key: 'asean', label: '东盟', to: '/asean' },
  { key: 'timetable', label: '课表', to: '/timetable' },
  { key: 'service', label: '工具', to: '/service' },
]

export const footerColumns: FooterColumn[] = [
  {
    title: '内容',
    links: [
      { label: '校园资讯', to: '/campus' },
      { label: '校园新闻', to: '/campus?tab=news' },
      { label: '办事指南', to: '/campus?tab=guide' },
      { label: '校园百科', to: '/campus?tab=wiki' },
      { label: '东盟专区', to: '/asean' },
      { label: '吉利专区', to: '/geely' },
    ],
  },
  {
    title: '工具',
    links: [
      { label: '课表', to: '/timetable' },
      { label: 'GPA 计算器', to: '/gpa' },
      { label: '美食鉴赏', to: '/food' },
      { label: '食堂转盘', to: '/food' },
      { label: '小栖助手', to: '/xiaoqi' },
    ],
  },
  {
    title: '说明',
    links: [
      { label: '站点说明', to: '/service' },
      { label: '数据来源', to: '/campus' },
      { label: '本机数据', to: '/me' },
      { label: '新闻后台', to: '/admin' },
    ],
  },
]
