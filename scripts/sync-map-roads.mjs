#!/usr/bin/env node
/**
 * sync map roads: 把 public/campus-map/roads-merged.json 同步进 index.html 的内嵌 MERGED_ROADS。
 *
 *   node scripts/sync-map-roads.mjs
 *
 * 为什么需要这一步：地图页面是单文件（可 file:// 直接打开），路网在 index.html 里内嵌成
 * `const MERGED_ROADS = [...]`，运行时不会去读 json。标注工具导出 json 后跑一次本脚本即可生效。
 */
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const jsonPath = join(root, 'public/campus-map/roads-merged.json')
const htmlPath = join(root, 'public/campus-map/index.html')

const data = JSON.parse(readFileSync(jsonPath, 'utf8'))
const segs = Array.isArray(data) ? data : data.segments
if (!Array.isArray(segs) || !segs.length) {
  console.error('roads-merged.json 里没有 segments 数组')
  process.exit(1)
}

const items = segs.map((s, i) => {
  const id = s.id || `m-${i + 1}`
  const modes = (s.modes || ['walk']).join('","')
  return `{"id":"${id}","a":"${s.a}","b":"${s.b}","modes":["${modes}"],"stair":${s.stair ? 'true' : 'false'}}`
})
const literal = `const MERGED_ROADS = [${items.join(',')}]`

const html = readFileSync(htmlPath, 'utf8')
const key = 'const MERGED_ROADS = ['
const start = html.indexOf(key)
if (start < 0) {
  console.error('index.html 里没有 const MERGED_ROADS = [...]')
  process.exit(1)
}

// 括号配对，跳过字符串
let i = html.indexOf('[', start)
let depth = 0
let j = i
while (j < html.length) {
  const ch = html[j]
  if (ch === '"') {
    j++
    while (j < html.length && html[j] !== '"') j += html[j] === '\\' ? 2 : 1
  } else if (ch === '[') depth++
  else if (ch === ']') {
    depth--
    if (depth === 0) { j++; break }
  }
  j++
}

const next = html.slice(0, start) + literal + html.slice(j)
if (next === html) {
  console.log(`无需改动（${segs.length} 段，内容已一致）`)
  process.exit(0)
}

copyFileSync(htmlPath, htmlPath.replace('.html', '.backup-sync.html'))
writeFileSync(htmlPath, next, 'utf8')

const stairs = segs.filter((s) => s.stair).length
console.log(`已同步 ${segs.length} 段（其中楼梯 ${stairs} 段）→ index.html`)
console.log(`原文件备份为 index.backup-sync.html`)
