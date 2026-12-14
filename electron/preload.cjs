const { contextBridge } = require("electron")

// 渲染进程可见的最小桌面信息（contextIsolation 下只暴露只读字段）
contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  platform: process.platform,
  electron: process.versions.electron
})