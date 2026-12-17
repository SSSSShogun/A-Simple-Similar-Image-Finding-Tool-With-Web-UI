import fs from "node:fs"
import path from "node:path"

export const MIN_WINDOW_WIDTH = 900
export const MIN_WINDOW_HEIGHT = 600
export const DEFAULT_WINDOW_WIDTH = 1200
export const DEFAULT_WINDOW_HEIGHT = 820

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value)
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function validAreas(displayAreas) {
  return (Array.isArray(displayAreas) ? displayAreas : []).filter((area) =>
    area
    && isNumber(area.x)
    && isNumber(area.y)
    && isNumber(area.width)
    && area.width > 0
    && isNumber(area.height)
    && area.height > 0
  )
}

function nearestArea(x, y, width, height, areas) {
  let best = areas[0]
  let bestOverlap = -1
  let bestDistance = Number.POSITIVE_INFINITY
  for (const area of areas) {
    const overlapWidth = Math.max(
      0,
      Math.min(x + width, area.x + area.width) - Math.max(x, area.x)
    )
    const overlapHeight = Math.max(
      0,
      Math.min(y + height, area.y + area.height) - Math.max(y, area.y)
    )
    const overlap = overlapWidth * overlapHeight
    const centerDistance = Math.hypot(
      x + width / 2 - (area.x + area.width / 2),
      y + height / 2 - (area.y + area.height / 2)
    )
    if (overlap > bestOverlap || (overlap === bestOverlap && centerDistance < bestDistance)) {
      best = area
      bestOverlap = overlap
      bestDistance = centerDistance
    }
  }
  return best
}

// 恢复时把尺寸限制在合理范围，并保证标题栏仍有可点击区域。
// 显示器被移除或布局改变后，使用重叠最多/距离最近的显示器重新收拢位置。
export function normalizeWindowState(value, displayAreas) {
  const areas = validAreas(displayAreas)
  const saved = value && typeof value === "object" ? value : {}
  const requestedWidth = isNumber(saved.width)
    ? Math.round(saved.width)
    : DEFAULT_WINDOW_WIDTH
  const requestedHeight = isNumber(saved.height)
    ? Math.round(saved.height)
    : DEFAULT_WINDOW_HEIGHT
  let width = clamp(requestedWidth, MIN_WINDOW_WIDTH, 10000)
  let height = clamp(requestedHeight, MIN_WINDOW_HEIGHT, 10000)
  const result = { width, height, maximized: saved.maximized === true }

  if (!isNumber(saved.x) || !isNumber(saved.y) || areas.length === 0) return result

  const rawX = Math.round(saved.x)
  const rawY = Math.round(saved.y)
  const area = nearestArea(rawX, rawY, width, height, areas)
  width = Math.min(width, Math.max(MIN_WINDOW_WIDTH, Math.floor(area.width)))
  height = Math.min(height, Math.max(MIN_WINDOW_HEIGHT, Math.floor(area.height)))
  const visibleWidth = Math.min(140, width)
  const visibleHeight = Math.min(80, height)
  result.x = Math.round(clamp(
    rawX,
    Math.ceil(area.x - width + visibleWidth),
    Math.floor(area.x + area.width - visibleWidth)
  ))
  result.y = Math.round(clamp(
    rawY,
    Math.ceil(area.y),
    Math.floor(area.y + area.height - visibleHeight)
  ))
  result.width = width
  result.height = height
  return result
}

export function loadWindowState(file, displayAreas) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
    return normalizeWindowState(parsed, displayAreas)
  } catch {
    return normalizeWindowState({}, displayAreas)
  }
}

export function saveWindowState(file, value, displayAreas) {
  const normalized = normalizeWindowState(value, displayAreas)
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(temporary, `${JSON.stringify(normalized, null, 2)}\n`, "utf8")
    fs.renameSync(temporary, file)
    return true
  } catch {
    try {
      fs.rmSync(temporary, { force: true })
    } catch {
      // 临时状态写入失败不影响窗口使用
    }
    return false
  }
}
