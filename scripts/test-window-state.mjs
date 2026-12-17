import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  loadWindowState,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  normalizeWindowState,
  saveWindowState
} from "../electron/window-state.mjs"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const tempParent = path.join(projectRoot, "temp")
fs.mkdirSync(tempParent, { recursive: true })
const testRoot = fs.mkdtempSync(path.join(tempParent, "g5-window-"))
const displays = [
  { x: 0, y: 0, width: 1920, height: 1040 },
  { x: 1920, y: 0, width: 1600, height: 860 }
]

try {
  assert.deepEqual(normalizeWindowState({}, displays), {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    maximized: false
  })
  assert.deepEqual(normalizeWindowState({ width: 10, height: 99999, maximized: true }, displays), {
    width: MIN_WINDOW_WIDTH,
    height: 10000,
    maximized: true
  })

  const moved = normalizeWindowState(
    { x: 2200, y: 80, width: 1000, height: 700, maximized: false },
    displays
  )
  assert.equal(moved.x, 2200)
  assert.equal(moved.y, 80)

  const offscreen = normalizeWindowState(
    { x: 8000, y: -3000, width: 1200, height: 820, maximized: false },
    displays
  )
  assert.ok(offscreen.x >= 1920 - offscreen.width + 120)
  assert.ok(1920 + 1600 - offscreen.x >= 140)
  const secondDisplay = displays[1]
  assert.ok(offscreen.y >= secondDisplay.y)
  assert.ok(secondDisplay.y + secondDisplay.height - offscreen.y >= 80)

  const oversized = normalizeWindowState(
    { x: 100, y: 20, width: 5000, height: 3000, maximized: false },
    [displays[0]]
  )
  assert.equal(oversized.width, 1920)
  assert.equal(oversized.height, 1040)

  const file = path.join(testRoot, "profile", "window-state.json")
  assert.deepEqual(loadWindowState(file, displays), {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    maximized: false
  })
  assert.equal(saveWindowState(file, moved, displays), true)
  assert.deepEqual(loadWindowState(file, displays), moved)
  fs.writeFileSync(file, "{ broken json")
  assert.deepEqual(loadWindowState(file, displays), {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    maximized: false
  })
  assert.equal(fs.readdirSync(path.dirname(file)).some((name) => name.endsWith(".tmp")), false)
  assert.ok(MIN_WINDOW_WIDTH > 0 && MIN_WINDOW_HEIGHT > 0)
  console.log("WINDOW STATE TEST PASSED")
} finally {
  const resolved = path.resolve(testRoot)
  const expectedPrefix = path.join(path.resolve(tempParent), "g5-window-")
  if (resolved.startsWith(expectedPrefix)) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}
