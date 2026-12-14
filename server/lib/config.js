import path from "node:path"
import { fileURLToPath } from "node:url"

// 源码根目录（开发态）：server/lib/config.js 上两级
export const SOURCE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
)

// 运行时配置。由 startServer()/configure() 在启动时写入，之后只读。
// appDir: .env 与相对 IMG_ROOT 的基准目录；开发态为项目根，打包后为 exe 所在目录
// distDir: 前端构建产物目录
// pickDirectory: (prompt) => Promise<string|null>，为空时回退 PowerShell 选择器
// trashFile: (abs) => Promise<void>，为空时回退 trash 包
// workerScript: hash worker 脚本绝对路径，为空时使用 lib/hash-worker.js
const state = {
  appDir: SOURCE_ROOT,
  distDir: path.join(SOURCE_ROOT, "dist"),
  pickDirectory: null,
  trashFile: null,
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
  if (typeof next.trashFile === "function") {
    state.trashFile = next.trashFile
  }
  if (typeof next.workerScript === "string" && next.workerScript) {
    state.workerScript = path.resolve(next.workerScript)
  }
  return state
}

export function getConfig() {
  return state
}