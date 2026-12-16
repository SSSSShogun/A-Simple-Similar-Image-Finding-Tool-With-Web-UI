import JSZip from "jszip"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const tempRoot = fs.mkdtempSync(path.join(projectRoot, "temp", "f-smoke-"))
const imageRootA = path.join(tempRoot, "图片 根目录")
const imageRootB = path.join(tempRoot, "second root")
const missingDist = path.join(tempRoot, "missing-dist")
let server
let originalImageRoot

function pattern(seed) {
  const width = 64
  const height = 64
  const pixels = Buffer.alloc(width * height * 3)
  let state = seed
  for (let i = 0; i < pixels.length; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0
    pixels[i] = state >>> 24
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

async function request(baseUrl, route, options) {
  return fetch(`${baseUrl}${route}`, {
    ...options,
    headers: { Connection: "close", ...(options?.headers || {}) }
  })
}

async function json(response) {
  return response.json()
}

async function nextSseEvent(reader, decoder, state, predicate) {
  while (true) {
    const { done, value } = await reader.read()
    if (done) throw new Error("event stream ended before the expected change")
    state.buffer += decoder.decode(value, { stream: true })
    let separator
    while ((separator = state.buffer.indexOf("\n\n")) >= 0) {
      const frame = state.buffer.slice(0, separator)
      state.buffer = state.buffer.slice(separator + 2)
      for (const line of frame.split("\n")) {
        if (!line.startsWith("data:")) continue
        const event = JSON.parse(line.slice(5).trim())
        if (predicate(event)) return event
      }
    }
  }
}

function postJson(body) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }
}

async function waitForThumbnails(baseUrl) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const status = await json(await request(baseUrl, "/api/thumbs/status"))
    if (status.background.phase === "done" || status.background.phase === "idle") {
      return status
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error("thumbnail background work did not settle")
}

async function run() {
  fs.mkdirSync(imageRootA)
  fs.mkdirSync(imageRootB)

  const first = await pattern(11)
  const second = await pattern(29)
  const collision = await pattern(73)
  const collisionA = await pattern(97)
  await Promise.all([
    sharp(Buffer.from(first)).toFile(path.join(imageRootA, "同图-甲.png")),
    sharp(Buffer.from(first)).toFile(path.join(imageRootA, "同图-乙.png")),
    sharp(Buffer.from(second)).toFile(path.join(imageRootA, "异图.png")),
    sharp(Buffer.from(collisionA)).toFile(path.join(imageRootA, "重名.png")),
    sharp(Buffer.from(collision)).toFile(path.join(imageRootB, "重名.png")),
    sharp({
      create: {
        width: 7000,
        height: 7200,
        channels: 3,
        background: { r: 90, g: 140, b: 210 }
      }
    }).png().toFile(path.join(imageRootB, "超大图.png"))
  ])
  fs.writeFileSync(path.join(imageRootA, "损坏.jpg"), "not an image")

  const fakeEnvRoot = path.join(tempRoot, "must-not-be-created")
  originalImageRoot = process.env.IMG_ROOT
  process.env.IMG_ROOT = fakeEnvRoot
  // 隔离目录里放一份真实的旧式配置；即使与 appDir 相邻也不得被读取。
  fs.writeFileSync(path.join(tempRoot, ".env"), `IMG_ROOT=${fakeEnvRoot}\n`)

  const { createApp, startServer } = await import("../server/index.js")
  assert.equal(typeof createApp, "function")

  let pickedPath = null
  server = await startServer({
    appDir: tempRoot,
    distDir: path.join(projectRoot, "dist"),
    thumbnailCacheDir: path.join(tempRoot, "thumbnail-cache"),
    pickDirectory: async () => pickedPath
  })
  const baseUrl = server.url

  assert.deepEqual(await json(await request(baseUrl, "/api/roots")), [])
  assert.equal(fs.existsSync(fakeEnvRoot), false)
  console.log("PASS F0/G4: a real .env file and IMG_ROOT are ignored; no startup image directory")

  const page = await request(baseUrl, "/")
  assert.equal(page.status, 200)
  assert.match(await page.text(), /<div id="root">/)

  pickedPath = ""
  assert.deepEqual(await json(await request(baseUrl, "/api/dirs/add", postJson({}))), {
    ok: false,
    cancelled: true
  })
  pickedPath = path.join(tempRoot, "不存在")
  let response = await request(baseUrl, "/api/dirs/add", postJson({}))
  assert.equal(response.status, 400)
  assert.deepEqual(await json(response), { error: "library-2" })

  pickedPath = imageRootA
  response = await request(baseUrl, "/api/dirs/add", postJson({}))
  assert.equal(response.status, 200)
  const rootAInfo = (await json(response)).roots[0]
  assert.match(rootAInfo.id, /^r-[0-9a-f-]+$/)
  response = await request(baseUrl, "/api/dirs/add", postJson({}))
  assert.equal(response.status, 400)
  assert.deepEqual(await json(response), { error: "library-3" })

  pickedPath = imageRootB
  response = await request(baseUrl, "/api/dirs/add", postJson({}))
  assert.equal(response.status, 200)
  const rootsAfterB = (await json(response)).roots
  assert.equal(rootsAfterB.length, 2)
  const rootIdA = rootAInfo.id
  const rootIdB = rootsAfterB[1].id
  assert.notEqual(rootIdA, rootIdB)

  response = await request(baseUrl, "/api/dirs/remove", postJson({ path: "" }))
  assert.equal(response.status, 400)
  assert.deepEqual(await json(response), { error: "library-1" })
  response = await request(
    baseUrl,
    "/api/dirs/remove",
    postJson({
      path: path.join(tempRoot, "未添加")
    })
  )
  assert.equal(response.status, 400)
  assert.deepEqual(await json(response), { error: "library-4" })
  console.log("PASS F4/F5: directory add/cancel/invalid/duplicate/remove validation")

  const files = await json(await request(baseUrl, "/api/files"))
  assert.equal(files.length, 7)
  assert.ok(files.some((file) => file.name === "同图-甲.png"))
  const byName = new Map(files.map((file) => [file.name, file]))

  response = await request(
    baseUrl,
    `/api/files/image?path=${encodeURIComponent(byName.get("同图-甲.png").path)}`
  )
  assert.equal(response.status, 200)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), first)

  for (const name of ["同图-甲.png", "超大图.png"]) {
    response = await request(
      baseUrl,
      `/api/files/thumb?path=${encodeURIComponent(byName.get(name).path)}&w=96`
    )
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("content-type"), "image/webp")
    const thumbnail = Buffer.from(await response.arrayBuffer())
    assert.equal(thumbnail.subarray(0, 4).toString(), "RIFF")
    assert.equal(thumbnail.subarray(8, 12).toString(), "WEBP")
  }
  const masterA = await request(
    baseUrl,
    `/api/files/thumb?path=${encodeURIComponent(byName.get("同图-甲.png").path)}&w=64`
  )
  const masterB = await request(
    baseUrl,
    `/api/files/thumb?path=${encodeURIComponent(byName.get("同图-甲.png").path)}&w=200`
  )
  assert.equal(masterA.status, 200)
  assert.equal(masterB.status, 200)
  assert.equal(masterA.headers.get("etag"), masterB.headers.get("etag"))
  assert.deepEqual(
    Buffer.from(await masterA.arrayBuffer()),
    Buffer.from(await masterB.arrayBuffer())
  )

  response = await request(
    baseUrl,
    `/api/files/thumb?path=${encodeURIComponent(byName.get("损坏.jpg").path)}&w=96`
  )
  assert.equal(response.status, 404)
  response = await request(
    baseUrl,
    `/api/files/image?path=${encodeURIComponent(rootIdA + "/../" + path.basename(imageRootB))}`
  )
  assert.equal(response.status, 404)
  console.log("PASS F1/F2: preview, WebP thumbnails, Unicode names, >50MP, bad/traversal rejection")

  response = await request(
    baseUrl,
    "/api/thumbs/prewarm",
    postJson({ paths: files.map((file) => file.path) })
  )
  assert.equal(response.status, 202)
  const prewarm = await waitForThumbnails(baseUrl)
  assert.equal(prewarm.background.phase, "done")
  assert.equal(prewarm.background.total, 7)
  assert.equal(prewarm.background.completed, 7)
  assert.equal(prewarm.background.failed, 1)
  assert.equal(
    prewarm.background.generated
      + prewarm.background.memoryHits
      + prewarm.background.diskHits,
    6
  )
  assert.equal(prewarm.masterWidth, 256)

  const dims = await json(
    await request(
      baseUrl,
      "/api/files/dimensions",
      postJson({ paths: files.map((file) => file.path) })
    )
  )
  const hugeDims = dims.dims[byName.get("超大图.png").path]
  assert.equal(hugeDims.width, 7000)
  assert.equal(hugeDims.height, 7200)
  assert.ok(hugeDims.product > 50_000_000)
  assert.equal(dims.dims[byName.get("损坏.jpg").path], undefined)

  response = await request(
    baseUrl,
    "/api/similarity",
    postJson({
      method: "phash",
      paths: files.map((file) => file.path),
      params: { sampleSize: 32, dctBlock: 8, threshold: 5 }
    })
  )
  assert.equal(response.status, 200)
  const events = (await response.text())
    .split("\n\n")
    .filter((frame) => frame.startsWith("data:"))
    .map((frame) => JSON.parse(frame.slice(5).trim()))
  const done = events.find((event) => event.kind === "done")
  assert.ok(done)
  assert.ok(events.some((event) => event.kind === "progress" && event.done === 7))
  const duplicateGroup = done.groups.find((group) =>
    group.items.some((item) => item.name === "同图-甲.png")
  )
  assert.ok(duplicateGroup)
  assert.ok(duplicateGroup.items.some((item) => item.name === "同图-乙.png"))
  assert.ok(!done.groups.some((group) => group.items.some((item) => item.name === "损坏.jpg")))
  console.log(
    "PASS F1/F2/F5: prewarm, dimensions, 8-way hash pool, pHash grouping with bad image skipped"
  )

  const downloadPaths = [
    byName.get("同图-甲.png").path,
    byName.get("同图-乙.png").path,
    files.find((file) => file.name === "重名.png" && file.path.startsWith(rootIdA + "/")).path,
    files.find((file) => file.name === "重名.png" && file.path.startsWith(rootIdB + "/")).path,
    rootIdA + "/不存在.png"
  ]
  const query = downloadPaths.map((item) => `paths=${encodeURIComponent(item)}`).join("&")
  response = await request(baseUrl, `/api/files/download?${query}`)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("content-type"), "application/zip")
  assert.equal(
    response.headers.get("content-disposition"),
    "attachment; filename=\"ASSIFT-selected-images.zip\""
  )
  const zip = await JSZip.loadAsync(Buffer.from(await response.arrayBuffer()))
  const entries = Object.values(zip.files).filter((entry) => !entry.dir)
  assert.equal(entries.length, 4)
  const archived = await Promise.all(entries.map((entry) => entry.async("nodebuffer")))
  assert.ok(archived.some((buffer) => buffer.equals(first)))
  assert.ok(archived.some((buffer) => buffer.equals(collisionA)))
  assert.ok(archived.some((buffer) => buffer.equals(collision)))
  console.log("PASS F1: ZIP preserves Unicode paths and same-named files from different roots")

  const beforeDeleteCache = await waitForThumbnails(baseUrl)
  const removedFile = path.join(imageRootB, "重名.png")
  response = await request(baseUrl, "/api/files", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: byName.get("重名.png").path })
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await json(response), { ok: true })
  assert.equal(fs.existsSync(removedFile), false)
  const afterDeleteCache = await json(await request(baseUrl, "/api/thumbs/status"))
  assert.equal(
    afterDeleteCache.cache.diskEntries,
    beforeDeleteCache.cache.diskEntries - 1
  )
  console.log("PASS G7: DELETE removes the file and its unshared thumbnail cache")

  fs.unlinkSync(path.join(imageRootA, "异图.png"))
  const afterExternalDelete = await json(await request(baseUrl, "/api/files"))
  assert.ok(!afterExternalDelete.some((file) => file.name === "异图.png"))
  response = await request(
    baseUrl,
    `/api/files/image?path=${encodeURIComponent(byName.get("异图.png").path)}`
  )
  assert.equal(response.status, 404)
  console.log("PASS F5: externally deleted image disappears from listing and returns 404")

  // G3: 缓存响应随真实文件版本变化，条件请求在未变化时返回 304。
  const changingName = "同图-甲.png"
  const changingAbs = path.join(imageRootA, changingName)
  const changingRel = `${rootIdA}/${changingName}`
  const firstThumb = await request(
    baseUrl,
    `/api/files/thumb?path=${encodeURIComponent(changingRel)}&w=96`
  )
  assert.equal(firstThumb.status, 200)
  const firstEtag = firstThumb.headers.get("etag")
  assert.ok(firstEtag)
  assert.equal(firstThumb.headers.get("cache-control"), "private, no-cache")
  const firstThumbBytes = Buffer.from(await firstThumb.arrayBuffer())
  response = await request(
    baseUrl,
    `/api/files/thumb?path=${encodeURIComponent(changingRel)}&w=96`,
    {
      headers: { "If-None-Match": firstEtag }
    }
  )
  assert.equal(response.status, 304)
  assert.equal((await response.arrayBuffer()).byteLength, 0)

  const eventsController = new AbortController()
  const eventResponse = await request(baseUrl, "/api/events", {
    signal: eventsController.signal
  })
  assert.equal(eventResponse.status, 200)
  assert.match(eventResponse.headers.get("content-type"), /^text\/event-stream/)
  const eventReader = eventResponse.body.getReader()
  const eventDecoder = new TextDecoder()
  const eventState = { buffer: "" }
  const waitForChange = (rootId, cause = "filesystem-change") =>
    nextSseEvent(
      eventReader,
      eventDecoder,
      eventState,
      (event) =>
        event.kind === "library-changed" && event.rootId === rootId && event.cause === cause
    )

  const replacement = await pattern(101)
  await sharp(Buffer.from(replacement)).toFile(changingAbs)
  const replacedEvent = await waitForChange(rootIdA)
  assert.ok(replacedEvent.revision > 0)
  response = await request(
    baseUrl,
    `/api/files/thumb?path=${encodeURIComponent(changingRel)}&w=96`,
    {
      headers: { "If-None-Match": firstEtag }
    }
  )
  assert.equal(response.status, 200)
  assert.notEqual(response.headers.get("etag"), firstEtag)
  const replacedThumbBytes = Buffer.from(await response.arrayBuffer())
  assert.ok(replacedThumbBytes.subarray(0, 4).equals(Buffer.from("RIFF")))
  assert.ok(!replacedThumbBytes.equals(firstThumbBytes))
  console.log("PASS G3: ETag revalidation and versioned thumbnails reject stale bytes")

  const watchedNew = path.join(imageRootA, "自动发现.png")
  await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 12, g: 190, b: 88 } }
  })
    .png()
    .toFile(watchedNew)
  await waitForChange(rootIdA)
  let watchedFiles = await json(await request(baseUrl, "/api/files"))
  assert.ok(watchedFiles.some((file) => file.path === `${rootIdA}/自动发现.png`))
  fs.unlinkSync(watchedNew)
  await waitForChange(rootIdA)
  watchedFiles = await json(await request(baseUrl, "/api/files"))
  assert.ok(!watchedFiles.some((file) => file.name === "自动发现.png"))
  response = await request(
    baseUrl,
    `/api/files/thumb?path=${encodeURIComponent(rootIdA + "/自动发现.png")}&w=96`
  )
  assert.equal(response.status, 404)
  console.log("PASS G3: debounced watcher refreshes additions and removals; stale thumbnails miss")

  // 目录暂时消失时不能拖垮图库；恢复路径后手动刷新可重建监听并继续接收通知。
  const offlineRootB = imageRootB + "-offline"
  fs.renameSync(imageRootB, offlineRootB)
  response = await request(baseUrl, "/api/files")
  assert.equal(response.status, 200)
  let degradedFiles = await response.json()
  assert.ok(!degradedFiles.some((file) => file.path.startsWith(rootIdB + "/")))
  fs.renameSync(offlineRootB, imageRootB)
  watchedFiles = await json(await request(baseUrl, "/api/files"))
  assert.ok(watchedFiles.some((file) => file.path.startsWith(rootIdB + "/")))
  const recoveredFile = path.join(imageRootB, "监听恢复.png")
  await sharp({
    create: { width: 32, height: 32, channels: 3, background: { r: 141, g: 45, b: 200 } }
  })
    .png()
    .toFile(recoveredFile)
  await waitForChange(rootIdB)
  watchedFiles = await json(await request(baseUrl, "/api/files"))
  assert.ok(watchedFiles.some((file) => file.name === "监听恢复.png"))
  fs.unlinkSync(recoveredFile)
  await waitForChange(rootIdB)
  console.log(
    "PASS G3: unavailable directory degrades safely and manual refresh recovers its watcher"
  )

  pickedPath = imageRootA
  response = await request(baseUrl, "/api/dirs/remove", postJson({ path: imageRootA }))
  assert.equal(response.status, 200)
  assert.ok(!(await json(response)).roots.some((root) => root.id === rootIdA))
  response = await request(baseUrl, `/api/files/image?path=${encodeURIComponent(changingRel)}`)
  assert.equal(response.status, 404)
  response = await request(baseUrl, "/api/dirs/add", postJson({}))
  assert.equal(response.status, 200)
  const readdedA = (await json(response)).roots.find((root) => root.abs === imageRootA)
  assert.ok(readdedA)
  assert.notEqual(readdedA.id, rootIdA)
  response = await request(baseUrl, `/api/files/thumb?path=${encodeURIComponent(changingRel)}&w=96`)
  assert.equal(response.status, 404)
  response = await request(
    baseUrl,
    `/api/files/thumb?path=${encodeURIComponent(readdedA.id + "/" + changingName)}&w=96`
  )
  assert.equal(response.status, 200)
  assert.notEqual(response.headers.get("etag"), firstEtag)
  console.log(
    "PASS G3: removing and re-adding a root never reuses its identity or cached thumbnail"
  )
  eventsController.abort()

  const occupiedPort = server.port
  await assert.rejects(
    startServer({
      port: occupiedPort,
      thumbnailCacheDir: path.join(tempRoot, "unused-cache")
    }),
    (error) => error.code === "EADDRINUSE"
  )
  await server.close()
  server = null
  server = await startServer({ port: occupiedPort, distDir: missingDist })
  assert.equal(server.port, occupiedPort)
  response = await request(server.url, "/")
  assert.equal(response.status, 503)
  assert.match(await response.text(), /Frontend build not found/)
  await server.close()
  server = null
  console.log("PASS F3/F5: occupied-port failure, close/release, and missing-dist message")
}

try {
  await run()
  console.log("SMOKE TEST PASSED")
} finally {
  if (server) await server.close().catch(() => {})
  if (originalImageRoot === undefined) delete process.env.IMG_ROOT
  else process.env.IMG_ROOT = originalImageRoot
  const resolvedTemp = path.resolve(tempRoot)
  const expectedPrefix = path.join(path.resolve(projectRoot), "temp") + path.sep
  if (resolvedTemp.startsWith(expectedPrefix)) {
    fs.rmSync(resolvedTemp, { recursive: true, force: true })
  }
}
