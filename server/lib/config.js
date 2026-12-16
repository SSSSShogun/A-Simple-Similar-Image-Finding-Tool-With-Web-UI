import path from "node:path"
import { fileURLToPath } from "node:url"

// 源码根目录（开发态）：server/lib/config.js 上两级
export const SOURCE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
)

// 运行时配置。由 startServer()/configure() 在启动时写入，之后只读。
// appDir: 手动传入的相对目录的基准路径；开发态为项目根，打包后为 exe 所在目录
// distDir: 前端构建产物目录
// pickDirectory: (prompt) => Promise<string|null>，为空时回退 PowerShell 选择器
// deleteFile: (abs) => Promise<void>，可注入替代实现；默认永久删除文件
// workerScript: hash worker 脚本绝对路径，为空时使用 lib/hash-worker.js
const state = {
  appDir: SOURCE_ROOT,
  distDir: path.join(SOURCE_ROOT, "dist"),
  pickDirectory: null,
  deleteFile: null,
  workerScript: null
}

// 合并外部传入的配置；未提供的字段保持原值
export function configure(next = {}) {
  if (typeof next.appDir === "string" && next.appDir) {
    state.appDir = path.resolve(next.appDir)
  }
  if (typeof next.distDir === "string" && next.distDir) {
    state.distDir = path.resolve(next.distDir)
  }
  if (typeof next.pickDirectory === "function") {
    state.pickDirectory = next.pickDirectory
  }
  if (typeof next.deleteFile === "function") {
    state.deleteFile = next.deleteFile
  }
  if (typeof next.workerScript === "string" && next.workerScript) {
    state.workerScript = path.resolve(next.workerScript)
  }
  return state
}

export function getConfig() {
  return state
}
