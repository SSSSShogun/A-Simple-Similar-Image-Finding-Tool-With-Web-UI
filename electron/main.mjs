import { app, BrowserWindow, dialog, Menu, session, shell } from "electron"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { startServer } from "../server/index.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const IS_DEV = !app.isPackaged
const DEV_URL = process.env.ELECTRON_START_URL || ""
const APP_ID = "com.shogun.imagesimilarity"

// 必须在 ready 之前设置，Windows 任务栏分组/通知才使用它
app.setAppUserModelId(APP_ID)

const DEBUG = process.env.ASSIFT_DEBUG === "1"

function debug(...args) {
  if (!DEBUG) return
  try {
    const file = path.join(app.getPath("temp"), "assift-main.log")
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${args.join(" ")}\n`)
  } catch {
    // 调试日志写失败不影响主流程
  }
}

let win = null
let serverHandle = null
let quitting = false

// 打包后 .env 跟随 exe：portable 目标下真实 exe 目录在 PORTABLE_EXECUTABLE_DIR
function resolveAppDir() {
  if (!app.isPackaged) return path.resolve(__dirname, "..")
  return process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath)
}

// 供 server 注入：Electron 原生文件夹选择器（以主窗口为父窗口）
function pickDirectory(prompt) {
  const options = {
    title: typeof prompt === "string" && prompt ? prompt : "选择图片文件夹",
    properties: ["openDirectory"]
  }
  const parent = win && !win.isDestroyed() ? win : null
  const result = parent
    ? dialog.showOpenDialog(parent, options)
    : dialog.showOpenDialog(options)
  return result.then((r) => (r.canceled ? null : r.filePaths[0] ?? null))
}

// 下载 zip 时弹出另存为对话框，完成后定位到文件
function installDownloadHandler() {
  session.defaultSession.on("will-download", (_event, item) => {
    const stamp = new Date()
      .toISOString()
      .slice(0, 16)
      .replace(/[:T-]/g, "")
    item.setSaveDialogOptions({
      title: "保存图片压缩包",
      defaultPath: path.join(
        app.getPath("downloads"),
        `similar-images-${stamp}.zip`
      ),
      filters: [{ name: "ZIP 压缩包", extensions: ["zip"] }]
    })
    item.once("done", (_e, state) => {
      const savePath = item.getSavePath()
      if (state === "completed" && savePath) shell.showItemInFolder(savePath)
    })
  })
}

async function createWindow(url) {
  const iconFile = path.join(app.getAppPath(), "build", "icon.png")

  win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: "#0f1115",
    icon: fs.existsSync(iconFile) ? iconFile : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })

  win.once("ready-to-show", () => win.show())
  win.on("closed", () => {
    debug("window closed")
    win = null
  })

  win.webContents.on("render-process-gone", (_e, details) => {
    debug("render-process-gone", JSON.stringify(details))
  })
  win.webContents.on("did-fail-load", (_e, code, desc, url) => {
    debug("did-fail-load", code, desc, url)
  })

  // 只允许停留在本地源；外部链接交给系统浏览器
  const allowedOrigin = new URL(url).origin
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
  win.webContents.on("will-navigate", (event, target) => {
    let targetOrigin = ""
    try {
      targetOrigin = new URL(target).origin
    } catch {
      targetOrigin = ""
    }
    if (targetOrigin === allowedOrigin) return
    event.preventDefault()
    if (/^https?:/i.test(target)) shell.openExternal(target).catch(() => {})
  })

  await win.loadURL(url)
  // 仅开发服务器模式或显式要求时打开 DevTools，避免普通运行弹调试窗口
  if (IS_DEV && (DEV_URL || process.env.ELECTRON_DEVTOOLS === "1")) {
    win.webContents.openDevTools({ mode: "detach" })
  }

  return win
}

async function main() {
  debug("main start")
  serverHandle = await startServer({
    appDir: resolveAppDir(),
    distDir: path.join(app.getAppPath(), "dist"),
    workerScript: path.join(app.getAppPath(), "server", "lib", "hash-worker.js"),
    pickDirectory,
    trashFile: (abs) => shell.trashItem(abs)
  })
  debug("server listening", serverHandle.url)

  installDownloadHandler()

  if (!IS_DEV) Menu.setApplicationMenu(null)

  await createWindow(DEV_URL || serverHandle.url)
  debug("window loaded")
}

// 单实例：第二次启动只聚焦已有窗口
const gotLock = app.requestSingleInstanceLock()
debug("single-instance lock", gotLock)

if (!gotLock) {
  app.quit()
} else {
  app.on("second-instance", () => {
    debug("second-instance")
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })

  app.whenReady().then(async () => {
    debug("app ready")
    try {
      await main()
    } catch (e) {
      debug("startup failed", String(e?.stack || e))
      console.error("[ASSIFT] startup failed:", e)
      dialog.showErrorBox("启动失败", String(e?.stack || e))
      app.quit()
    }
  })

  app.on("window-all-closed", () => {
    debug("window-all-closed")
    app.quit()
  })

  // 退出前关闭内嵌服务，释放端口与连接
  app.on("before-quit", (event) => {
    debug("before-quit", "quitting=" + quitting, "hasServer=" + !!serverHandle)
    if (quitting || !serverHandle) return
    event.preventDefault()
    const handle = serverHandle
    serverHandle = null
    handle.close().finally(() => {
      quitting = true
      app.quit()
    })
  })

  app.on("activate", () => {
    if (!win && serverHandle) createWindow(DEV_URL || serverHandle.url)
  })
}
