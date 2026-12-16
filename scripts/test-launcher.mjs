import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const tempParent = path.join(projectRoot, "temp")
fs.mkdirSync(tempParent, { recursive: true })
const testRoot = fs.mkdtempSync(path.join(tempParent, "g1-launcher-"))
const windowsDir = process.env.WINDIR || process.env.SystemRoot || "C:\\Windows"
const compiler = [
  path.join(windowsDir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  path.join(windowsDir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe")
].find((candidate) => fs.existsSync(candidate))

if (!compiler) throw new Error("csc.exe is required for the launcher tests")

function compile(output, source, extra = []) {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  const result = spawnSync(
    compiler,
    [
      "/nologo",
      "/codepage:65001",
      "/utf8output",
      `/out:${output}`,
      ...extra,
      source
    ],
    { encoding: "utf8", windowsHide: true }
  )
  if (result.status !== 0) {
    throw new Error(`compile failed: ${source}\n${result.stdout}\n${result.stderr}`)
  }
}

const fakeSource = path.join(projectRoot, "scripts", "launcher", "FakePayload.cs")
const launcherSource = path.join(projectRoot, "scripts", "launcher", "Program.cs")
const fakeExe = path.join(testRoot, "fake.exe")
const launcherExe = path.join(testRoot, "test-launcher.exe")
compile(fakeExe, fakeSource, ["/target:exe"])
compile(launcherExe, launcherSource, [
  "/target:winexe",
  "/define:ASSIFT_LAUNCHER_TESTING"
])

const cleanupPaths = []
function prepareCase(name) {
  const root = path.join(testRoot, name)
  fs.mkdirSync(root, { recursive: true })
  const appDir = path.join(root, "程序 目录")
  fs.mkdirSync(appDir, { recursive: true })
  const payload = path.join(appDir, "ASSIFT-1.0.0-portable.exe")
  const launcher = path.join(appDir, "ASSIFT-Optional-Launcher.exe")
  fs.copyFileSync(fakeExe, payload)
  fs.copyFileSync(launcherExe, launcher)
  const roaming = path.join(root, "普通用户", "Roaming")
  const local = path.join(root, "普通用户", "Local")
  const systemTemp = path.join(root, "系统 临时目录")
  fs.mkdirSync(roaming, { recursive: true })
  fs.mkdirSync(local, { recursive: true })
  fs.mkdirSync(systemTemp, { recursive: true })
  const trace = path.join(root, "trace.txt")
  const env = {
    ...process.env,
    APPDATA: roaming,
    LOCALAPPDATA: local,
    TEMP: systemTemp,
    TMP: systemTemp,
    FAKE_LAUNCH_TRACE: trace,
    ELECTRON_RUN_AS_NODE: "1"
  }
  cleanupPaths.push(root)
  return { root, appDir, payload, launcher, roaming, local, systemTemp, trace, env }
}

function launch(item, mode, args = []) {
  const result = spawnSync(item.launcher, args, {
    env: { ...item.env, FAKE_LAUNCH_MODE: mode },
    encoding: "utf8",
    windowsHide: true,
    timeout: 10000
  })
  assert.equal(result.error, undefined, String(result.error))
  return result
}

function traces(item) {
  if (!fs.existsSync(item.trace)) return []
  return fs.readFileSync(item.trace, "utf8").trim().split(/\r?\n/).filter(Boolean)
}

function stateLine(item) {
  return fs.readFileSync(
    path.join(item.local, "ASSIFT", "launcher-state.txt"),
    "utf8"
  ).trim().split(/\r?\n/)[1]
}

function programEntries(item) {
  return fs.readdirSync(item.appDir).sort()
}

try {
  {
    const item = prepareCase("normal")
    assert.equal(launch(item, "normal-works").status, 0)
    const calls = traces(item)
    assert.equal(calls.length, 1)
    assert.match(calls[0], /^normal-works\|False\|/)
    assert.ok(calls[0].includes(`\\Roaming\\ASSIFT|${item.systemTemp}||`))
    assert.equal(stateLine(item), "standard")
    assert.deepEqual(programEntries(item), [
      "ASSIFT-1.0.0-portable.exe",
      "ASSIFT-Optional-Launcher.exe"
    ])
    console.log(
      "PASS G1/G5: normal launch uses ordinary directories and creates nothing beside the executables"
    )
  }

  {
    const item = prepareCase("fallback-remembered")
    assert.equal(launch(item, "fallback-works").status, 0)
    let calls = traces(item)
    assert.equal(calls.length, 2)
    assert.match(calls[0], /^fallback-works\|False\|/)
    assert.match(calls[1], /^fallback-works\|True\|/)
    assert.ok(calls[1].includes("--no-sandbox"))
    assert.equal(stateLine(item), "no-sandbox")

    assert.equal(launch(item, "fallback-works").status, 0)
    calls = traces(item)
    assert.equal(calls.length, 3)
    assert.match(calls[2], /^fallback-works\|True\|/)
    console.log("PASS G1: early abnormal exit retries once without sandbox and later runs reuse it")

    const oldTime = fs.statSync(item.payload).mtime
    fs.utimesSync(
      item.payload,
      new Date(oldTime.getTime() + 5000),
      new Date(oldTime.getTime() + 5000)
    )
    assert.equal(launch(item, "fallback-works").status, 0)
    calls = traces(item)
    assert.equal(calls.length, 5)
    assert.match(calls[3], /^fallback-works\|False\|/)
    assert.match(calls[4], /^fallback-works\|True\|/)
    console.log("PASS G1: replacing the payload invalidates the remembered decision")
  }

  {
    const item = prepareCase("forced")
    assert.equal(launch(item, "fallback-works", ["--no-sandbox", "--probe=hello world"]).status, 0)
    const calls = traces(item)
    assert.equal(calls.length, 1)
    assert.match(calls[0], /^fallback-works\|True\|/)
    assert.ok(calls[0].includes("--probe=hello world"))
    assert.ok(calls[0].includes("||--probe=hello world"))
    console.log("PASS G1: explicit flags are preserved and ELECTRON_RUN_AS_NODE is cleared")
  }

  {
    const item = prepareCase("explicit-user-data")
    const explicit = path.join(item.root, "自定义 数据")
    assert.equal(launch(item, "normal-works", [`--user-data-dir=${explicit}`]).status, 0)
    assert.ok(traces(item)[0].startsWith(`normal-works|False|${explicit}|`))
    assert.equal(fs.existsSync(explicit), true)
    assert.deepEqual(programEntries(item), [
      "ASSIFT-1.0.0-portable.exe",
      "ASSIFT-Optional-Launcher.exe"
    ])
    console.log(
      "PASS G1/G5: a writable explicit user-data directory outside the program directory is preserved"
    )
  }

  {
    const item = prepareCase("temporary-profile")
    const blockedRoaming = path.join(item.root, "roaming-is-a-file")
    const blockedLocal = path.join(item.root, "local-is-a-file")
    fs.writeFileSync(blockedRoaming, "blocked")
    fs.writeFileSync(blockedLocal, "blocked")
    item.env.APPDATA = blockedRoaming
    item.env.LOCALAPPDATA = blockedLocal
    assert.equal(launch(item, "normal-works").status, 0)
    const trace = traces(item)[0]
    const runtime = path.join(item.systemTemp, "ASSIFT-runtime")
    assert.ok(trace.includes(`|${path.join(runtime, "user-data")}|${path.join(runtime, "temp")}|`))
    assert.equal(
      fs.existsSync(path.join(runtime, "state", "launcher-state.txt")),
      true
    )
    assert.deepEqual(programEntries(item), [
      "ASSIFT-1.0.0-portable.exe",
      "ASSIFT-Optional-Launcher.exe"
    ])
    console.log(
      "PASS G1/G5: unavailable user-profile directories fall back only to a writable temporary runtime"
    )
  }

  {
    const item = prepareCase("no-allowed-directory")
    const blockedRoaming = path.join(item.root, "roaming-is-a-file")
    const blockedLocal = path.join(item.root, "local-is-a-file")
    const blockedTemp = path.join(item.root, "temp-is-a-file")
    fs.writeFileSync(blockedRoaming, "blocked")
    fs.writeFileSync(blockedLocal, "blocked")
    fs.writeFileSync(blockedTemp, "blocked")
    item.env.APPDATA = blockedRoaming
    item.env.LOCALAPPDATA = blockedLocal
    item.env.TEMP = blockedTemp
    item.env.TMP = blockedTemp
    const before = programEntries(item)
    const result = launch(item, "normal-works", ["--no-sandbox"])
    assert.notEqual(result.status, 0)
    assert.deepEqual(traces(item), [])
    assert.deepEqual(programEntries(item), before)
    assert.equal(fs.existsSync(path.join(item.appDir, "user-data")), false)
    assert.equal(fs.existsSync(path.join(item.appDir, "temp")), false)
    console.log(
      "PASS G5: no allowed directory fails before payload and never tries the writable program directory"
    )
  }

  {
    const item = prepareCase("program-directory-candidates")
    item.env.APPDATA = path.join(item.appDir, "fake-profile", "Roaming")
    item.env.LOCALAPPDATA = path.join(item.appDir, "fake-profile", "Local")
    item.env.TEMP = path.join(item.appDir, "fake-temp")
    item.env.TMP = item.env.TEMP
    const before = programEntries(item)
    assert.notEqual(launch(item, "normal-works").status, 0)
    assert.deepEqual(traces(item), [])
    assert.deepEqual(programEntries(item), before)
    console.log(
      "PASS G5: environment paths normalized inside the program directory are rejected without probing"
    )
  }

  {
    const item = prepareCase("junction-candidates")
    const link = path.join(item.root, "profile-junction")
    fs.symlinkSync(item.appDir, link, "junction")
    item.env.APPDATA = path.join(link, "Roaming")
    item.env.LOCALAPPDATA = path.join(link, "Local")
    item.env.TEMP = path.join(link, "Temp")
    item.env.TMP = item.env.TEMP
    const before = programEntries(item)
    assert.notEqual(launch(item, "normal-works").status, 0)
    assert.deepEqual(traces(item), [])
    assert.deepEqual(programEntries(item), before)
    console.log("PASS G5: junction targets resolving into the program directory are rejected")
  }

  {
    const item = prepareCase("explicit-program-user-data")
    const inside = path.join(item.appDir, "explicit-user-data")
    const result = launch(item, "normal-works", [`--user-data-dir=${inside}`])
    assert.notEqual(result.status, 0)
    assert.deepEqual(traces(item), [])
    assert.equal(fs.existsSync(inside), false)
    assert.deepEqual(programEntries(item), [
      "ASSIFT-1.0.0-portable.exe",
      "ASSIFT-Optional-Launcher.exe"
    ])
    console.log("PASS G5: explicit userData inside the program directory is rejected")
  }

  {
    const item = prepareCase("unrecoverable")
    const result = launch(item, "always-crash")
    assert.notEqual(result.status, 0)
    const calls = traces(item)
    assert.equal(calls.length, 2)
    assert.match(calls[0], /\|False\|/)
    assert.match(calls[1], /\|True\|/)
    assert.equal(
      fs.existsSync(path.join(item.local, "ASSIFT", "launcher-state.txt")),
      false
    )
    console.log("PASS G1: repeated startup failure is bounded to one retry and is not remembered")
  }

  console.log("LAUNCHER TEST PASSED")
} finally {
  const resolved = path.resolve(testRoot)
  const expectedPrefix = path.join(path.resolve(tempParent), "g1-launcher-")
  if (resolved.startsWith(expectedPrefix)) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}
