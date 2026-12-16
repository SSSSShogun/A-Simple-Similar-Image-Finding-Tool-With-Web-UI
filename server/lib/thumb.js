import { createHash } from "node:crypto"
import sharp from "sharp"
import { getImageVersion } from "./library.js"

const cache = new Map()
const pending = new Map()
const CACHE_MAX = 30000
const CONCURRENCY = 24

function clampWidth(width) {
  return Math.max(8, Math.min(512, Number(width) || 128))
}

function versionKey(version, width) {
  return JSON.stringify([
    version.rootId,
    version.abs,
    version.size,
    version.mtimeMs,
    version.ctimeMs,
    width
  ])
}

function makeEtag(key) {
  return `"${createHash("sha256").update(key).digest("base64url")}"`
}

async function generateVersion(key, version, width) {
  try {
    const buffer = await sharp(version.abs, { limitInputPixels: false })
      .resize(width, width, { fit: "cover" })
      .webp({ quality: 80 })
      .toBuffer()
    const entry = { buffer, etag: makeEtag(key) }
    if (cache.size >= CACHE_MAX) cache.clear()
    cache.set(key, entry)
    return entry
  } catch {
    return null
  }
}

// 取缩略图。缓存键绑定根代次、真实绝对路径、大小、mtime/ctime 与宽度；
// 生成期间文件若被替换，旧结果不会作为新版本返回。
export async function getThumbnail(rel, width) {
  if (typeof rel !== "string" || !rel) return null
  const w = clampWidth(width)

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const version = getImageVersion(rel)
    if (!version) return null
    const key = versionKey(version, w)
    const cached = cache.get(key)
    if (cached) return cached

    let task = pending.get(key)
    if (!task) {
      task = generateVersion(key, version, w).finally(() => {
        if (pending.get(key) === task) pending.delete(key)
      })
      pending.set(key, task)
    }
    const entry = await task
    if (!entry) return null

    const current = getImageVersion(rel)
    if (current && versionKey(current, w) === key) return entry
  }
  return null
}

export function etagMatches(ifNoneMatch, etag) {
  if (typeof ifNoneMatch !== "string" || !ifNoneMatch) return false
  return ifNoneMatch.split(",").some((candidate) => {
    const value = candidate.trim()
    return value === "*" || value === etag || value.replace(/^W\//, "") === etag
  })
}

// 限量并发工具
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let i = 0
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (i < items.length) {
        const idx = i
        i += 1
        out[idx] = await fn(items[idx])
      }
    }
  )
  await Promise.all(workers)
  return out
}

// 批量预热：只处理当前版本尚未命中的条目，相同版本的并发请求合并。
export async function prewarmThumbs(paths, width) {
  const w = clampWidth(width)
  let generated = 0
  await mapLimit(paths, CONCURRENCY, async (rel) => {
    if (typeof rel !== "string" || !rel) return
    const version = getImageVersion(rel)
    if (!version || cache.has(versionKey(version, w))) return
    const entry = await getThumbnail(rel, w)
    if (entry) generated += 1
  })
  return { generated, total: paths.length }
}
