import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const packageJson = JSON.parse(
  fs.readFileSync(path.join(projectRoot, "package.json"), "utf8")
)
const releaseDir = path.join(projectRoot, "release")
const payload = path.join(
  releaseDir,
  `ASSIFT-${packageJson.version}-portable.exe`
)
const output = path.join(
  releaseDir,
  "ASSIFT-Optional-Launcher.exe"
)
const source = path.join(projectRoot, "scripts", "launcher", "Program.cs")
const icon = path.join(releaseDir, ".icon-ico", "icon.ico")
const windowsDir = process.env.WINDIR || process.env.SystemRoot || "C:\\Windows"
const compilerCandidates = [
  path.join(windowsDir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  path.join(windowsDir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe")
]
const compiler = compilerCandidates.find((candidate) => fs.existsSync(candidate))

if (!compiler) {
  throw new Error("未找到 .NET Framework 4.x 的 csc.exe，无法编译外层启动器。")
}
for (const required of [payload, source, icon]) {
  if (!fs.existsSync(required)) {
    throw new Error(`编译外层启动器缺少文件：${required}`)
  }
}

execFileSync(
  compiler,
  [
    "/nologo",
    "/target:winexe",
    "/platform:x64",
    "/optimize+",
    "/codepage:65001",
    "/utf8output",
    `/win32icon:${icon}`,
    `/out:${output}`,
    source
  ],
  { cwd: projectRoot, stdio: "inherit", windowsHide: true }
)

if (!fs.existsSync(output)) {
  throw new Error(`外层启动器未生成：${output}`)
}
console.log(`Launcher: ${path.relative(projectRoot, output)}`)
