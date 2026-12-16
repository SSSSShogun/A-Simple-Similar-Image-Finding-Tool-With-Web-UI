const { contextBridge, ipcRenderer } = require("electron")

const languageArgument = process.argv.find((argument) => argument.startsWith("--assift-language="))
const argumentLanguage = languageArgument
  ? languageArgument.slice("--assift-language=".length)
  : ""
const syncedLanguage = ipcRenderer.sendSync("assift:get-language")
const initialLanguage = ["zh-CN", "en-US"].includes(syncedLanguage)
  ? syncedLanguage
  : ["zh-CN", "en-US"].includes(argumentLanguage)
  ? argumentLanguage
  : "en-US"

// 渲染进程可见的最小桌面信息（contextIsolation 下只暴露只读字段）
contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  platform: process.platform,
  electron: process.versions.electron,
  language: initialLanguage,
  // 仅接受界面已有的两种语言；切换成功后由主进程重建菜单并保存偏好。
  setLanguage(language) {
    if (!["zh-CN", "en-US"].includes(language)) return false
    ipcRenderer.send("assift:language-changed", language)
    return true
  },
  // 返回取消订阅函数；只传递下载状态，不允许渲染进程控制主进程。
  onDownloadEvent(callback) {
    if (typeof callback !== "function") return () => {}
    const onStatus = (_event, details) => callback(details)
    ipcRenderer.on("assift:download-event", onStatus)
    return () => {
      ipcRenderer.removeListener("assift:download-event", onStatus)
    }
  },
  onMenuAction(callback) {
    if (typeof callback !== "function") return () => {}
    const listener = (_event, action) => callback(String(action || ""))
    ipcRenderer.on("assift:menu-action", listener)
    return () => {
      ipcRenderer.removeListener("assift:menu-action", listener)
    }
  },
  // 仅上报错误文本给主进程日志；不接收任意 IPC 通道或可执行代码。
  reportError(details) {
    if (!details || typeof details !== "object") return
    ipcRenderer.send("assift:renderer-error", {
      kind: String(details.kind || "error").slice(0, 80),
      message: String(details.message || "").slice(0, 4000),
      stack: String(details.stack || "").slice(0, 12000),
      source: String(details.source || "").slice(0, 1000)
    })
  }
})
