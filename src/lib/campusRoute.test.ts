import { describe, expect, it } from 'vitest'
import {
  buildPlaces,
  canonicalBuilding,
  findPlace,
  mapIdForName,
  nextCourseToday,
  planRoute,
  planRouteToPlace,
  routeModeFromText,
  routeStopsFromText,
} from './campusRoute'
import type { CampusData } from '../types/site'
import type { Course } from './timetable'

const campus = {
  zones: [
    { k: '1', name: '一岭', alias: '岭一', items: [{ c: '食堂', n: '1 号食堂', d: '档口 28 家' }] },
    { k: '2', name: '二岭', items: [{ c: '咖啡', n: '库迪咖啡', d: '二食堂内' }] },
    { k: '3', name: '三岭', items: [{ c: '安保', n: '安保中心', d: '吉山门出口旁', tel: '0771-4770110' }] },
    { k: '4', name: '四岭', items: [] },
  ],
  canteens: [{ zone: '一岭', name: '1 号食堂', n: 28, tag: 'CV自选餐' }],
  buildings: [
    { old: '2 号教学楼', now: '吉贤楼', use: '上课 / 考场' },
    { old: '图书馆', now: '吉星楼', use: '借阅 / 自习' },
  ],
} as unknown as CampusData

function course(patch: Partial<Course> = {}): Course {
  return {
    id: 'c1',
    n: '高等数学',
    t: '梁伟',
    r: '吉贤楼 301',
    day: 1,
    s: 1,
    span: 1,
    w: [1, 2, 3],
    c: 'blue',
    ...patch,
  }
}

describe('地点索引', () => {
  it('把设施、食堂和楼名都收进地点表', () => {
    const places = buildPlaces(campus)
    expect(places.some((place) => place.name === '1 号食堂')).toBe(true)
    expect(places.some((place) => place.name === '吉贤楼')).toBe(true)
    expect(places.find((place) => place.name === '安保中心')?.tel).toBe('0771-4770110')
  })

  it('旧楼名映射到新楼名后可精确命中', () => {
    expect(canonicalBuilding('2 号教学楼')).toBe('吉贤楼')
    const places = buildPlaces(campus)
    expect(findPlace(places, '2 号教学楼')?.name).toBe('吉贤楼')
  })

  it('新楼名和旧楼名都能落到同一个地图锚点', () => {
    expect(mapIdForName('吉思楼')).toBe('t7')
    expect(mapIdForName('7# 教学楼')).toBe('t7')
    expect(mapIdForName('吉贤楼')).toBe('t2')
    const places = buildPlaces(campus)
    expect(places.find((place) => place.name === '吉贤楼')?.mapId).toBe('t2')
    expect(places.find((place) => place.name === '吉星楼')?.mapId).toBe('lib')
  })

  it('支持模糊匹配，空关键词返回 null', () => {
    const places = buildPlaces(campus)
    expect(findPlace(places, '咖啡')?.name).toBe('库迪咖啡')
    expect(findPlace(places, '')).toBeNull()
    expect(findPlace(places, '不存在的地方')).toBeNull()
  })

  it('从聊天路线文字里按箭头顺序提取地图锚点', () => {
    const text =
      '从“一号门”这个叫法看，学校标准门名里没有一号门。你说的“2教”就是吉贤楼，吉芯楼是原来的6号教学楼。按你的顺序，大致是：先进校门后先往吉海门方向拿快递 → 吉芯楼上课 → 吉贤楼上课 → 4号食堂吃饭 → 4岭6栋休息。'
    expect(routeStopsFromText(text)).toEqual(['gate1', 'express', 'lab6', 't2', 'c4', 'd4-6'])
    expect(routeStopsFromText('今天食堂吃什么')).toEqual([])
  })

  it('没有箭头时也能从口语问法里提取连续站点', () => {
    const text =
      '我要从一号门去快递站拿快递然后去吉芯楼上课再去2教上课回到4岭食堂吃饭回到4岭6栋休息，我应该怎么走？'
    expect(routeStopsFromText(text)).toEqual(['gate1', 'express', 'lab6', 't2', 'c4', 'd4-6'])
  })

  it('支持“最后到”这种收尾问法', () => {
    const text = '我从一号门去快递服务中心拿快递，然后去吉芯楼，再去吉贤楼，最后到4岭食堂，怎么走？'
    expect(routeStopsFromText(text)).toEqual(['gate1', 'express', 'lab6', 't2', 'c4'])
  })

  it('两点直连问法也能提取起终点', () => {
    expect(routeStopsFromText('从3教到3岭6栋怎么走')).toEqual(['t3', 'd3-6'])
    expect(routeStopsFromText('从图书馆去4岭食堂怎么走')).toEqual(['lib', 'c4'])
  })

  it('没有问路意图时仍然不弹路线', () => {
    expect(routeStopsFromText('3教和3岭6栋哪个近')).toEqual([])
    expect(routeStopsFromText('今天食堂吃什么')).toEqual([])
  })

  it('两点直连的兜底扫描不会把顺带提到的第三个地点算进路线', () => {
    expect(routeStopsFromText('从图书馆走到4岭食堂，路上会经过快递站。')).toEqual(['lib', 'c4'])
    expect(routeStopsFromText('从3教到图书馆近，还是从3岭6栋到图书馆近？')).toEqual(['t3', 'lib'])
  })
})

describe('routeModeFromText', () => {
  it('没提交通工具时默认步行', () => {
    expect(routeModeFromText('从3教到3岭6栋怎么走')).toBe('walk')
  })

  it('提到骑车走电动车路网', () => {
    expect(routeModeFromText('从3教骑共享电动车到3岭6栋')).toBe('ebike')
    expect(routeModeFromText('骑车去4岭食堂')).toBe('ebike')
  })

  it('提到开车走轿车路网', () => {
    expect(routeModeFromText('开车从一号门到图书馆')).toBe('car')
    expect(routeModeFromText('轿车能到3岭6栋吗')).toBe('car')
  })
})

describe('planRoute', () => {
  it('同区只提示步行，不编造距离', () => {
    const route = planRoute(campus.zones, '一岭', '一岭')
    expect(route?.hops).toBe(0)
    expect(route?.steps[0].text).toContain('步行')
  })

  it('正向跨区按分区顺序串联', () => {
    const route = planRoute(campus.zones, '一岭', '三岭')
    expect(route?.chain).toEqual(['一岭', '二岭', '三岭'])
    expect(route?.hops).toBe(2)
    expect(route?.steps.map((step) => step.text).join(' ')).toContain('途经「二岭」')
    expect(route?.steps.at(-1)?.text).toContain('步行路网')
  })

  it('反向跨区不折返，按相反顺序给方向', () => {
    const route = planRoute(campus.zones, '四岭', '二岭')
    expect(route?.chain).toEqual(['四岭', '三岭', '二岭'])
    expect(route?.steps[0].text).toContain('前一岭')
  })

  it('未知分区返回 null', () => {
    expect(planRoute(campus.zones, '一岭', '五岭')).toBeNull()
  })
})

describe('planRouteToPlace', () => {
  it('教学楼不在分区表里也能按地图锚点规划', () => {
    const place = {
      id: 'b-7 号教学楼',
      name: '吉思楼',
      zone: '教学区',
      kind: '楼宇',
      mapId: 't7',
    }
    const route = planRouteToPlace(campus.zones, '一岭', place)
    expect(route?.to).toBe('吉思楼')
    expect(route?.steps[0].text).toContain('步行路网')
  })

  it('没有地图锚点且不在分区表里时返回 null', () => {
    const place = { id: 'x', name: '测试点', zone: '未知区', kind: '楼宇' }
    expect(planRouteToPlace(campus.zones, '一岭', place)).toBeNull()
  })
})

describe('nextCourseToday', () => {
  it('返回今天还没结束的最近一节课', () => {
    const now = new Date('2026-12-07T08:00:00') // 周一
    const result = nextCourseToday([course({ s: 1 }), course({ id: 'c2', s: 3, n: '线性代数' })], now)
    expect(result?.course.n).toBe('高等数学')
    expect(result?.start).toBe('08:20')
    expect(result?.minutesLeft).toBe(20)
  })

  it('正在上课时 minutesLeft 为负，仍返回该课', () => {
    const now = new Date('2026-12-07T09:00:00')
    const result = nextCourseToday([course({ s: 1 })], now)
    expect(result?.course.n).toBe('高等数学')
    expect(result?.minutesLeft).toBeLessThan(0)
  })

  it('当天课都上完了返回 null，别的天的课不算', () => {
    const now = new Date('2026-12-07T22:00:00')
    expect(nextCourseToday([course({ s: 1 })], now)).toBeNull()
    expect(nextCourseToday([course({ s: 1, day: 2 })], now)).toBeNull()
  })

  it('周日按 7 处理，和课表的星期编号一致', () => {
    const now = new Date('2026-12-06T09:00:00') // 周日
    const result = nextCourseToday([course({ day: 7, s: 3 })], now)
    expect(result?.course.day).toBe(7)
  })
})
