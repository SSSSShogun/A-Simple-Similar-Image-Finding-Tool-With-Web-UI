import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { getConfig } from "./config.js"

const IMAGE_EXTS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".bmp",
  ".webp",
  ".tif",
  ".tiff"
])

const WATCH_DEBOUNCE_MS = 180
const WATCH_RETRY_MS = 2000

// 只存在于当前进程；每个 root 对象持有自己的监听器和计时器。
const runtimeRoots = []
const libraryListeners = new Set()
let libraryRevision = 0

function normalizeAbs(raw) {
  const appDir = getConfig().appDir
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(appDir, raw)
}

function isActiveRoot(root) {
  return runtimeRoots.includes(root)
}

function publishLibraryChange(rootId, cause) {
  libraryRevision += 1
  const event = {
    kind: "library-changed",
    revision: libraryRevision,
    rootId: rootId || null,
    cause
  }
  libraryListeners.forEach((listener) => {
    try {
      listener(event)
    } catch (error) {
      console.warn("[library] change listener failed:", error?.message || error)
    }
  })
}

// 服务端只广播“需要重新读取”的通知；不把可能过时的文件清单直接推给前端。
export function subscribeLibrary(listener) {
  libraryListeners.add(listener)
  return () => libraryListeners.delete(listener)
}

function clearRootDebounce(root) {
  if (root.debounceTimer) {
    clearTimeout(root.debounceTimer)
    root.debounceTimer = null
  }
}

function clearRootRetry(root) {
  if (root.retryTimer) {
    clearTimeout(root.retryTimer)
    root.retryTimer = null
  }
}

function stopRootWatcher(root) {
  clearRootDebounce(root)
  const watcher = root.watcher
  root.watcher = null
  if (!watcher) return
  watcher.removeAllListeners()
  try {
    watcher.close()
  } catch {
    // watcher 已经关闭
  }
}

function scheduleRootRetry(root) {
  if (!isActiveRoot(root) || root.retryTimer) return
  root.retryTimer = setTimeout(() => {
    root.retryTimer = null
    if (!isActiveRoot(root) || root.watcher) return
    openRootWatcher(root)
  }, WATCH_RETRY_MS)
  root.retryTimer.unref?.()
}

function markRootUnavailable(root, cause, error) {
  const firstFailure = !root.watchUnavailable
  root.watchUnavailable = true
  stopRootWatcher(root)
  if (error && !root.watchWarned) {
    root.watchWarned = true
    console.warn(
      `[library] file watcher unavailable for ${root.abs}:`,
      error?.message || error
    )
  }
  if (firstFailure) publishLibraryChange(root.id, cause)
  scheduleRootRetry(root)
}

function scheduleRootChange(root) {
  if (!isActiveRoot(root)) return
  clearRootDebounce(root)
  // 一次保存通常产生多个事件；防抖合并成一次重新扫描。
  root.debounceTimer = setTimeout(() => {
    root.debounceTimer = null
    if (!isActiveRoot(root)) return
    let available = false
    try {
      available = fs.statSync(root.abs).isDirectory()
    } catch {
      available = false
    }
    if (!available) {
      markRootUnavailable(root, "watcher-unavailable")
      return
    }
    publishLibraryChange(root.id, "filesystem-change")
  }, WATCH_DEBOUNCE_MS)
  root.debounceTimer.unref?.()
}

function openRootWatcher(root) {
  if (!isActiveRoot(root) || root.watcher) return Boolean(root.watcher)
  clearRootRetry(root)
  let watcher
  try {
    watcher = fs.watch(root.abs, { persistent: false }, () => {
      if (root.watcher === watcher) scheduleRootChange(root)
    })
  } catch (error) {
    markRootUnavailable(root, "watcher-unavailable", error)
    return false
  }

  root.watcher = watcher
  watcher.on("error", (error) => {
    if (root.watcher !== watcher) return
    markRootUnavailable(root, "watcher-error", error)
  })
  watcher.on("close", () => {
    if (root.watcher !== watcher || !isActiveRoot(root)) return
    root.watcher = null
    markRootUnavailable(root, "watcher-closed")
  })

  if (root.watchUnavailable) {
    root.watchUnavailable = false
    root.watchWarned = false
    publishLibraryChange(root.id, "watcher-recovered")
  }
  return true
}

// 仅关闭当前运行实例的监听资源，不清空根列表。
export function stopLibraryWatchers() {
  for (const root of runtimeRoots) {
    stopRootWatcher(root)
    clearRootRetry(root)
    root.watchUnavailable = false
    root.watchWarned = false
  }
  libraryListeners.clear()
}

// 仅返回用户在本次运行中手动添加的图片根目录。
// ID 在运行时随机生成且永不复用；重启后不恢复目录，也不需要持久化。
export function getImageRoots() {
  return runtimeRoots.map((root) => ({
    id: root.id,
    abs: root.abs,
    removable: true
  }))
}

// 按根 id 找到根
function findRoot(rootId) {
  return runtimeRoots.find((root) => root.id === rootId) || null
}

// 解析根内相对定位；取出所属根，在该根内做防穿越绝对化
export function resolveSafe(loc) {
  if (typeof loc !== "string" || !loc) return null
  const slash = loc.indexOf("/")
  if (slash <= 0) return null
  const rootId = loc.slice(0, slash)
  const rel = loc.slice(slash + 1)
  const root = findRoot(rootId)
  if (!root) return null
  const abs = path.resolve(root.abs, rel)
  if (abs !== root.abs && !abs.startsWith(root.abs + path.sep)) {
    return null // 越出图片根目录
  }
  return abs
}

function isImage(fileName) {
  return IMAGE_EXTS.has(path.extname(fileName).toLowerCase())
}

// 缩略图缓存使用这个快照生成版本键。root ID 永不复用，真实路径和文件版本共同防止旧图命中。
export function getImageVersion(loc) {
  const abs = resolveSafe(loc)
  if (!abs) return null
  const slash = loc.indexOf("/")
  const root = slash > 0 ? findRoot(loc.slice(0, slash)) : null
  if (!root) return null
  let stat
  try {
    stat = fs.statSync(abs)
  } catch {
    return null
  }
  if (!stat.isFile()) return null
  return {
    abs,
    rootId: root.id,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs
  }
}

// 列出所有根目录顶层（非递归）的图片。
export function listImages() {
  const out = []
  for (const root of runtimeRoots) {
    let entries
    try {
      entries = fs.readdirSync(root.abs)
    } catch {
      // 目录暂时不可用时保留根，关闭失效监听并等待安全重试或手动刷新。
      if (root.watcher) markRootUnavailable(root, "watcher-unavailable")
      else if (!root.retryTimer) scheduleRootRetry(root)
      continue
    }
    if (!root.watcher) openRootWatcher(root)
    for (const name of entries) {
      const abs = path.join(root.abs, name)
      let stat
      try {
        stat = fs.statSync(abs)
      } catch {
        continue
      }
      if (!stat.isFile() || !isImage(name)) continue
      out.push({
        path: `${root.id}/${name}`,
        name,
        size: stat.size,
        mtime: stat.mtimeMs
      })
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name))
  return out
}

// 列出当前全部根目录
export function listCurrentRoots() {
  return getImageRoots()
}

// 打开原生文件夹选择器：优先使用注入的实现（Electron dialog），否则回退 PowerShell
export async function openNativeSelection(prompt) {
  const pick = getConfig().pickDirectory
  if (typeof pick === "function") {
    return pick(prompt)
  }
  return powerShellPickDirectory(prompt)
}

// 纯 Node 模式下的兜底实现
function powerShellPickDirectory(prompt) {
  return new Promise((resolve, reject) => {
    const safePrompt = String(prompt ?? "").replace(/'/g, "''")
    const script = `
      [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
      Add-Type -AssemblyName System.Windows.Forms

      $desktop = [System.Windows.Forms.NativeWindow]::new()
    
      $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
      $dialog.Description = '${safePrompt}'
      $dialog.ShowNewFolderButton = $false
      $dialog.RootFolder = [System.Environment+SpecialFolder]::MyComputer

      $owner = New-Object System.Windows.Forms.Form
      $owner.ShowInTaskbar = $false
      $owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized
      $owner.TopMost = $true
      $owner.Show()

      if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        $dialog.SelectedPath
      } 
      
      $owner.Close()
    `
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout: 300000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          console.error("PowerShell failed:", err)
          console.error("stderr:", stderr)
          reject(err)
          return
        }
        resolve(stdout.trim() || null)
      }
    )
  })
}

// 运行时添加根目录并校验：存在/为目录/去重。
export function addRoot(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, reason: "library-1" }
  }
  const abs = normalizeAbs(raw.trim())
  let stat
  try {
    stat = fs.statSync(abs)
  } catch {
    return { ok: false, reason: "library-2" }
  }
  if (!stat.isDirectory()) {
    return { ok: false, reason: "library-2" }
  }
  try {
    fs.accessSync(abs, fs.constants.R_OK)
  } catch {
    return { ok: false, reason: "library-5" }
  }
  if (runtimeRoots.some((root) => root.abs === abs)) {
    return { ok: false, reason: "library-3" }
  }
  const root = {
    id: `r-${randomUUID()}`,
    abs,
    watcher: null,
    debounceTimer: null,
    retryTimer: null,
    watchUnavailable: false,
    watchWarned: false
  }
  runtimeRoots.push(root)
  openRootWatcher(root)
  publishLibraryChange(root.id, "root-added")
  return { ok: true, roots: getImageRoots() }
}

// 移除本次运行中手动添加的根目录；其 ID 以后不会复用。
export function removeRoot(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, reason: "library-1" }
  }
  const abs = normalizeAbs(raw.trim())
  const idx = runtimeRoots.findIndex((root) => root.abs === abs)
  if (idx === -1) {
    return { ok: false, reason: "library-4" }
  }
  const [root] = runtimeRoots.splice(idx, 1)
  stopRootWatcher(root)
  clearRootRetry(root)
  publishLibraryChange(root.id, "root-removed")
  return { ok: true, roots: getImageRoots() }
}

// 根据定位返回绝对路径
export function getImageFile(loc) {
  return getImageVersion(loc)?.abs || null
}

// 删除图片：浏览器模式与 Electron 共用永久删除实现；宿主可注入替代实现。
export async function deleteImage(loc) {
  if (typeof loc !== "string" || !loc) {
    return { ok: false, reason: "invalid-path" }
  }
  const abs = resolveSafe(loc)
  if (!abs) return { ok: false, reason: "invalid-path" }

  let stat
  try {
    stat = fs.statSync(abs)
  } catch {
    return { ok: false, reason: "not-found" }
  }
  if (!stat.isFile()) return { ok: false, reason: "not-found" }

  const deleteFile = getConfig().deleteFile || fs.promises.unlink

  try {
    await deleteFile(abs)
    return { ok: true }
  } catch (error) {
    const detail = String(error?.message || error || "")
      .trim()
      .slice(0, 300)
    console.warn(`[library] failed to delete image: ${loc}`, detail)
    return { ok: false, reason: "delete-failed", detail }
  }
}
