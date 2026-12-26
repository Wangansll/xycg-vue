import { describe, expect, it } from 'vitest'
import {
  EMBED_SITES,
  EMBED_TREE,
  findSiteByKey,
  findSiteByUrl,
  normalizeExternalUrl,
  titleForUrl,
  type EmbedTreeNode,
} from './webEmbed'

describe('normalizeExternalUrl', () => {
  it('接受 http/https、裸域名和协议相对地址', () => {
    expect(normalizeExternalUrl('https://example.com/a')).toBe('https://example.com/a')
    expect(normalizeExternalUrl('example.com')).toBe('https://example.com/')
    expect(normalizeExternalUrl('//example.com/a')).toBe('https://example.com/a')
  })

  it('拒绝空值、脚本协议和站内相对路径', () => {
    expect(normalizeExternalUrl('')).toBeNull()
    expect(normalizeExternalUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeExternalUrl('data:text/html,hi')).toBeNull()
    expect(normalizeExternalUrl('/campus')).toBeNull()
    expect(normalizeExternalUrl('mailto:a@b.com')).toBeNull()
  })
})

describe('site registry', () => {
  it('教务系统与智圩只提供官方新窗口入口，官网与学院页标注为禁止内嵌', () => {
    expect(findSiteByKey('jw')?.embeddable).toBe(false)
    expect(findSiteByKey('jw')?.externalOnly).toBe(true)
    expect(findSiteByKey('jw')?.embedUrl).toBeUndefined()
    expect(findSiteByKey('jw')?.proxyPort).toBeUndefined()
    expect(findSiteByKey('jw')?.login).toBe(true)
    expect(findSiteByKey('zx')?.embeddable).toBe(false)
    expect(findSiteByKey('zx')?.externalOnly).toBe(true)
    expect(findSiteByKey('zx')?.proxyPort).toBeUndefined()
    expect(findSiteByKey('school')?.embeddable).toBe(false)
    expect(findSiteByKey('lgxy')?.embeddable).toBe(false)
    expect(findSiteByKey('library')?.login).toBe(true)
  })

  it('学院树：学校官网归入各学院，招生与服务并入办事系统', () => {
    expect(findSiteByKey('school')?.section).toBe('各学院')
    expect(findSiteByKey('zhaosheng')?.section).toBe('办事系统')
    expect(findSiteByKey('jiuye')?.name).toBe('学院就业信息网')
    expect(findSiteByKey('jiuye')?.section).toBe('办事系统')
    expect(findSiteByKey('library')?.section).toBe('办事系统')
    expect(EMBED_TREE[0]?.name).toBe('学院')
    expect(EMBED_TREE[0]?.sites).toEqual([])
    expect(EMBED_TREE[0]?.children?.map((node) => node.name)).toEqual(['办事系统', '各学院'])
    expect(EMBED_TREE[0]?.children?.[0]?.sites?.[0]?.key).toBe('jw')
    expect(EMBED_TREE[0]?.children?.[1]?.defaultCollapsed).toBe(true)
    expect(EMBED_SITES[0]?.key).toBe('jw')
  })

  it('按 URL 能匹配到已收录站点', () => {
    expect(findSiteByUrl('https://www.gxxshxy.edu.cn/')?.key).toBe('school')
    expect(findSiteByUrl('https://xshxy.cn/xxgk/xxjj.htm')?.key).toBe('school')
    expect(findSiteByUrl('https://lgxy.xshxy.cn/')?.key).toBe('lgxy')
    expect(findSiteByUrl('https://weibo.com/')?.key).toBe('weibo')
    expect(findSiteByUrl('https://example.com/')).toBeNull()
  })

  it('站外常用分组默认折叠，求职站点数量足够', () => {
    const groups = EMBED_TREE.filter((node) => node.key !== 'college')
    expect(groups.map((node) => node.name)).toEqual([
      '求职就业',
      '生活服务',
      '吉利专栏',
      '东盟',
      '社交',
      '娱乐',
    ])
    expect(groups.every((node) => node.defaultCollapsed)).toBe(true)
    expect(EMBED_TREE.find((node) => node.key === 'jobs')?.sites?.length).toBeGreaterThanOrEqual(10)
    expect(EMBED_TREE.find((node) => node.key === 'geely')?.sites?.length).toBe(4)
    expect(EMBED_TREE.find((node) => node.key === 'asean')?.sites?.length).toBe(4)
    expect(findSiteByKey('geely-campus')?.section).toBe('吉利专栏')
    expect(findSiteByKey('asean')?.section).toBe('东盟')
    expect(findSiteByKey('caexpo')?.section).toBe('东盟')
    expect(findSiteByKey('meituan')?.section).toBe('生活服务')
    expect(findSiteByKey('eleme')?.section).toBe('生活服务')
    expect(findSiteByKey('zhipin')?.section).toBe('求职就业')
    expect(findSiteByKey('eleme')?.url).toBe('https://h5.ele.me/minisite/')
    expect(findSiteByUrl('https://www.meituan.com/')?.key).toBe('meituan')
    expect(findSiteByUrl('https://www.ele.me/')?.key).toBe('eleme')
  })

  it('站外站点逐站标记可嵌入性，不再一键全部拒绝', () => {
    for (const key of ['ncss', 'iguopin', 'job51', 'nowcoder', 'yingjiesheng', 'weibo', 'bilibili']) {
      expect(findSiteByKey(key)?.embeddable).toBe(true)
      expect(findSiteByKey(key)?.reason).toBeUndefined()
    }
    for (const key of [
      'meituan',
      'eleme',
      'zhipin',
      'zhaopin',
      'liepin',
      'lagou',
      'shixiseng',
      'gxrc',
      'gaoxiaojob',
      'zhihu',
      'douban',
      'xiaohongshu',
      'douyin',
      'qqvideo',
      'iqiyi',
      'music163',
    ]) {
      expect(findSiteByKey(key)?.embeddable).toBe(false)
      expect(findSiteByKey(key)?.reason).toBeTruthy()
    }
    expect(findSiteByKey('meituan')?.externalOnly).toBe(true)
    expect(findSiteByKey('eleme')?.externalOnly).toBe(true)
    // 所有不可嵌入的站点都直接新窗口打开，不再进入 iframe 兜底或“仍要尝试内嵌”。
    for (const site of EMBED_SITES.filter((item) => !item.embeddable)) {
      expect(site.externalOnly).toBe(true)
    }
  })

  it('分组不丢站点且总数一致', () => {
    const countSites = (nodes: EmbedTreeNode[]): number =>
      nodes.reduce((sum, node) => sum + (node.sites?.length ?? 0) + countSites(node.children ?? []), 0)

    expect(countSites(EMBED_TREE)).toBe(EMBED_SITES.length)
    expect(EMBED_SITES.length).toBeGreaterThan(10)
  })

  it('标题优先使用收录站点名，否则退回域名', () => {
    expect(titleForUrl('https://www.gxxshxy.edu.cn/')).toBe('学校官网')
    expect(titleForUrl('https://example.com/path')).toBe('example.com')
  })
})
