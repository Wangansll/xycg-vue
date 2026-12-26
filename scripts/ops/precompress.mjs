#!/usr/bin/env node
// scripts/ops/precompress.mjs —— 给 dist 里的文本资源预生成 .br / .gz 兄弟文件。
// 运行时由 server/index.cjs 按 Accept-Encoding 依次尝试 br → gzip → 原文件；
// 预压缩失败或文件缺失时仍可直接回退到原文件，不阻塞构建与发布。
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.resolve(SCRIPT_DIR, '../../dist')
const EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.xml', '.txt', '.webmanifest'])
const MIN_BYTES = 1024
const MAX_BYTES = 8 * 1024 * 1024

async function collectFiles(dir) {
  const out = []
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await collectFiles(full)))
    else if (EXTS.has(path.extname(entry.name).toLowerCase())) out.push(full)
  }
  return out
}

function kb(bytes) {
  return `${(bytes / 1024).toFixed(1)}KB`
}

async function main() {
  let files
  try {
    files = await collectFiles(DIST_DIR)
  } catch (error) {
    console.error(`[precompress] 找不到 dist 目录：${DIST_DIR}`)
    process.exitCode = 1
    return
  }

  let done = 0
  let rawBytes = 0
  let gzipBytes = 0
  let brBytes = 0
  let skipped = 0
  for (const file of files) {
    try {
      const stat = await fs.stat(file)
      if (stat.size < MIN_BYTES || stat.size > MAX_BYTES) {
        skipped += 1
        continue
      }
      const raw = await fs.readFile(file)
      // 已经压缩的格式不再二次压缩；同时避免把上一轮产物当输入。
      const gzip = zlib.gzipSync(raw, { level: 9 })
      const br = zlib.brotliCompressSync(raw, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      })
      // 只写入确实更小的结果；否则运行时会自动回退到原文件。
      const writes = []
      if (gzip.length < raw.length) writes.push(fs.writeFile(`${file}.gz`, gzip))
      if (br.length < raw.length) writes.push(fs.writeFile(`${file}.br`, br))
      if (!writes.length) {
        skipped += 1
        continue
      }
      await Promise.all(writes)
      done += 1
      rawBytes += raw.length
      gzipBytes += Math.min(gzip.length, raw.length)
      brBytes += Math.min(br.length, raw.length)
    } catch (error) {
      // 单个文件失败不影响构建；服务端会有原文件兜底。
      skipped += 1
      console.warn(`[precompress] 跳过 ${path.relative(DIST_DIR, file)}：${error.message}`)
    }
  }
  console.log(
    `[precompress] ${done} 个文件完成，跳过 ${skipped} 个；原 ${kb(rawBytes)} → br ${kb(brBytes)} / gzip ${kb(gzipBytes)}`,
  )
}

await main()
