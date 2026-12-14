import dotenv from "dotenv"
import express from "express"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { pathToFileURL } from "node:url"
import sharp from "sharp"
import { configure, getConfig } from "./lib/config.js"
import {
  addRoot,
  deleteImage,
  ensureRoot,
  getImageFile,
  listCurrentRoots,
  listImages,
  openNativeSelection,
  removeRoot,
  resetEnvRoots
} from "./lib/library.js"
import { computeSimilarity } from "./lib/similarity.js"
import { getThumbnail, prewarmThumbs } from "./lib/thumb.js"

const DEFAULT_PORT = 3000
const DEFAULT_HOST = "127.0.0.1"

// .env 固定从 appDir 读取：打包后 cwd 不可控，不能依赖 dotenv 的默认行为
function loadDotEnv(appDir) {
  const envFile = path.join(appDir, ".env")
  if (!fs.existsSync(envFile)) return false
  dotenv.config({ path: envFile, quiet: true })
  return true
}

// 创建 Express 应用（不含监听），供桌面端与 Node 直跑共用
export function createApp() {
  const app = express()
  app.use(express.json({ limit: "20mb" }))

  // ---- 图库 API ----
  // 列出图片
  app.get("/api/files", (_req, res) => {
    res.json(listImages())
  })

  // 返回单张图片
  app.get("/api/files/image", (req, res) => {
    const rel = typeof req.query.path === "string" ? req.query.path : ""
    const abs = getImageFile(rel)
    if (!abs) {
      res.status(404).json({ error: "index-1" })
      return
    }
    res.sendFile(abs)
  })

  // 返回缩略图
  app.get("/api/files/thumb", async (req, res) => {
    const rel = typeof req.query.path === "string" ? req.query.path : ""
    const w = Number(req.query.w) || 128
    const buf = await getThumbnail(rel, w)
    if (!buf) {
      res.status(404).json({ error: "index-1" })
      return
    }
    res.setHeader("Content-Type", "image/jpeg")
    res.setHeader("Cache-Control", "public, max-age=3600")
    res.send(buf)
  })

  // 批量预热缩略图
  app.post("/api/thumbs/prewarm", async (req, res) => {
    const { paths, w } = req.body || {}
    if (!Array.isArray(paths)) {
      res.status(400).json({ error: "index-2" })
      return
    }
    const result = await prewarmThumbs(paths, Number(w) || 96)
    res.json(result)
  })

  // 批量读取图片分辨率
  app.post("/api/files/dimensions", async (req, res) => {
    const { paths } = req.body || {}
    if (!Array.isArray(paths)) {
      res.status(400).json({ error: "index-2" })
      return
    }
    const dims = {}
    const CONCURRENCY = 16
    const total = paths.length
    let next = 0

    const worker = async () => {
      while (next < total) {
        const rel = paths[next]
        next += 1
        if (typeof rel !== "string" || !rel) continue
        const abs = getImageFile(rel)
        if (!abs) continue
        try {
          const meta = await sharp(abs, { limitInputPixels: false }).metadata()
          if (meta.width && meta.height) {
            dims[rel] = {
              width: meta.width,
              height: meta.height,
              product: meta.width * meta.height
            }
          }
        } catch {
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.max(1, Math.min(CONCURRENCY, total)) }, worker)
    )

    res.json({ dims })
  })

  // 删除图片
  app.delete("/api/files", async (req, res) => {
    const { path: rel } = req.body || {}
    if (typeof rel !== "string" || !rel) {
      res.status(400).json({ error: "index-3" })
      return
    }
    const ok = await deleteImage(rel)
    if (!ok) {
      res.status(404).json({ error: "index-4" })
      return
    }
    res.json({ ok: true })
  })

  // ---- 目录与运行时根目录管理 ----
  // 当前全部根目录
  app.get("/api/roots", (_req, res) => {
    res.json(listCurrentRoots())
  })

  // 运行时添加目录：校验 + 去重
  app.post("/api/dirs/add", async (req, res) => {
    let selectedPath
    try {
      selectedPath = await openNativeSelection(req.body?.prompt)
    } catch (e) {
      console.warn("[server] directory picker failed:", e?.message || e)
      res.status(500).json({ error: "index-6" })
      return
    }
    // 取消或未选择则静默处理
    if (typeof selectedPath !== "string" || !selectedPath.trim()) {
      return res.json({ ok: false, cancelled: true })
    }
    const result = addRoot(selectedPath)
    if (!result.ok) {
      return res.status(400).json({ error: result.reason })
    }
    return res.json({ ok: true, roots: result.roots })
  })

  // 移除运行时添加的目录
  app.post("/api/dirs/remove", (req, res) => {
    const { path: p } = req.body || {}
    const result = removeRoot(p)
    if (!result.ok) {
      return res.status(400).json({ error: result.reason })
    }
    res.json({ ok: true, roots: result.roots })
  })

  // ---- 下载：把选中的图片打包为 download.zip ----
  app.get("/api/files/download", async (req, res) => {
    const raw = req.query.paths
    const list = Array.isArray(raw) ? raw : raw ? [raw] : []
    const JSZip = (await import("jszip")).default
    const zip = new JSZip()
    for (const rel of list) {
      const abs = getImageFile(typeof rel === "string" ? rel : "")
      if (!abs) continue
      zip.file(path.basename(rel), fs.readFileSync(abs))
    }
    const buf = await zip.generateAsync({ type: "nodebuffer" })
    res.setHeader("Content-Type", "application/zip")
    res.setHeader(
      "Content-Disposition",
      "attachment; filename=\"download.zip\""
    )
    res.send(buf)
  })

  // ---- 相似性计算 ----
  app.post("/api/similarity", async (req, res) => {
    const { method, paths, params } = req.body || {}
    if (typeof method !== "string" || !Array.isArray(paths)) {
      res.status(400).json({ error: "index-5" })
      return
    }
    const library = listImages()
    const byPath = new Map(library.map((m) => [m.path, m]))
    const metas = paths
      .map((p) => (typeof p === "string" ? byPath.get(p) : undefined))
      .filter(Boolean)

    const task = { aborted: false }

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive"
    })
    res.flushHeaders()

    res.on("close", () => {
      task.aborted = true
    })

    try {
      const { groups } = await computeSimilarity(method, metas, params || {}, {
        onProgress: (done, total) => {
          res.write(`data:${JSON.stringify({ kind: "progress", done, total })}\n\n`)
        },
        shouldAbort: () => task.aborted
      })
      if (!res.writableEnded) {
        res.write(`data:${JSON.stringify({ kind: "done", groups })}\n\n`)
      }
    } catch (e) {
      res.write(`data:${JSON.stringify({ kind: "error", error: String(e?.message || e) })}\n\n`)
    } finally {
      if (!res.writableEnded) res.end()
    }
  })

  // ---- 静态托管前端 ----
  const distDir = getConfig().distDir
  const indexHtml = path.join(distDir, "index.html")
  if (!fs.existsSync(indexHtml)) {
    app.use((_req, res) => {
      res
        .status(503)
        .type("text/plain")
        .send(`Frontend build not found at ${distDir}. Run "npm run build" first.`)
    })
    return app
  }

  app.use(express.static(distDir))

  // SPA 兜底
  app.use((_req, res) => {
    res.sendFile(indexHtml)
  })

  return app
}

// 启动服务：默认随机端口 + 仅监听回环地址，供 Electron 内嵌使用
// options: appDir / distDir / pickDirectory / trashFile / workerScript / port / host
export async function startServer(options = {}) {
  const { port = 0, host = DEFAULT_HOST } = options

  configure(options)
  resetEnvRoots()
  loadDotEnv(getConfig().appDir)
  ensureRoot()

  const app = createApp()
  const server = http.createServer(app)

  await new Promise((resolve, reject) => {
    const onError = (err) => reject(err)
    server.once("error", onError)
    server.listen(port, host, () => {
      server.off("error", onError)
      resolve()
    })
  })

  const actualPort = server.address().port
  const url = `http://${host}:${actualPort}`

  const close = () =>
    new Promise((resolve) => {
      // 结束长连接（SSE/keep-alive），避免退出时卡住
      server.closeAllConnections?.()
      server.close(() => resolve())
    })

  return { app, server, port: actualPort, url, close }
}

// 直接 `node server/index.js` 时按浏览器模式启动在固定端口
const isDirectRun = process.argv[1]
  ? import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
  : false

if (isDirectRun) {
  startServer({
    port: Number(process.env.PORT) || DEFAULT_PORT,
    host: process.env.HOST || DEFAULT_HOST
  })
    .then(({ url }) => {
      console.log(
        `[ASSIFT][A-Simple-Similar-Image-Finding-Tool] is running on ${url}`
      )
    })
    .catch((e) => {
      console.error("[ASSIFT] failed to start:", e)
      process.exitCode = 1
    })
}