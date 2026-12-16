import fs from "node:fs"
import path from "node:path"

export const LANGUAGE_STATE_VERSION = 1
export const LANGUAGE_MODE_SYSTEM = "system"
export const LANGUAGE_MODE_EXPLICIT = "explicit"
export const FALLBACK_LANGUAGE = "en-US"
export const SUPPORTED_LANGUAGES = Object.freeze(["zh-CN", "en-US"])

let temporarySequence = 0

function isSupportedLanguage(value) {
  return typeof value === "string" && SUPPORTED_LANGUAGES.includes(value)
}

export function normalizeDetectedLanguage(locale) {
  if (typeof locale !== "string" || !locale.trim()) return null
  const lower = locale.trim().toLowerCase()
  if (lower.startsWith("zh")) return "zh-CN"
  if (lower.startsWith("en")) return "en-US"
  return FALLBACK_LANGUAGE
}

export function normalizeLanguageState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  if (value.version !== LANGUAGE_STATE_VERSION) return null
  if (![LANGUAGE_MODE_SYSTEM, LANGUAGE_MODE_EXPLICIT].includes(value.mode)) {
    return null
  }
  if (!isSupportedLanguage(value.language)) return null
  if (
    value.lastSystemLanguage !== null
    && !isSupportedLanguage(value.lastSystemLanguage)
  ) {
    return null
  }
  return {
    version: LANGUAGE_STATE_VERSION,
    mode: value.mode,
    language: value.language,
    lastSystemLanguage: value.lastSystemLanguage
  }
}

export function resolveStartupLanguage(savedValue, detectLocale) {
  const stored = normalizeLanguageState(savedValue)
  const discardedState = savedValue !== null
    && savedValue !== undefined
    && !stored
  const fallbackHint = savedValue
      && typeof savedValue === "object"
      && !Array.isArray(savedValue)
      && isSupportedLanguage(savedValue.lastSystemLanguage)
    ? savedValue.lastSystemLanguage
    : null
  if (stored?.mode === LANGUAGE_MODE_EXPLICIT) {
    return {
      language: stored.language,
      state: stored,
      source: "explicit",
      discardedState: false
    }
  }

  let detected = null
  try {
    detected = normalizeDetectedLanguage(
      typeof detectLocale === "function" ? detectLocale() : null
    )
  } catch {
    // 系统区域信息不可用时使用已保存的检测结果，再退到英文。
  }
  if (detected) {
    return {
      language: detected,
      state: {
        version: LANGUAGE_STATE_VERSION,
        mode: LANGUAGE_MODE_SYSTEM,
        language: detected,
        lastSystemLanguage: detected
      },
      source: "system",
      discardedState
    }
  }

  const fallback = fallbackHint || FALLBACK_LANGUAGE
  return {
    language: fallback,
    state: {
      version: LANGUAGE_STATE_VERSION,
      mode: LANGUAGE_MODE_SYSTEM,
      language: fallback,
      lastSystemLanguage: fallbackHint
    },
    source: fallbackHint ? "fallback" : "default",
    discardedState
  }
}

export function makeExplicitLanguageState(language, previousState) {
  if (!isSupportedLanguage(language)) return null
  const previous = normalizeLanguageState(previousState)
  return {
    version: LANGUAGE_STATE_VERSION,
    mode: LANGUAGE_MODE_EXPLICIT,
    language,
    lastSystemLanguage: previous?.lastSystemLanguage ?? null
  }
}

export function readLanguageStateFile(file) {
  let text
  try {
    text = fs.readFileSync(file, "utf8")
  } catch (error) {
    return {
      value: null,
      status: error?.code === "ENOENT" ? "missing" : "unreadable",
      error
    }
  }
  try {
    return { value: JSON.parse(text), status: "ok" }
  } catch (error) {
    return { value: null, status: "invalid", error }
  }
}

// 全同步串行写入：同目录临时文件完整写盘并 fsync 后再替换正式文件。
export function saveLanguageState(file, state) {
  const normalized = normalizeLanguageState(state)
  if (!normalized) return false
  temporarySequence += 1
  const temporary = `${file}.${process.pid}.${temporarySequence}.tmp`
  let descriptor = null
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    descriptor = fs.openSync(temporary, "wx", 0o600)
    fs.writeFileSync(descriptor, `${JSON.stringify(normalized)}\n`, "utf8")
    fs.fsyncSync(descriptor)
    fs.closeSync(descriptor)
    descriptor = null
    fs.renameSync(temporary, file)
    return true
  } catch {
    if (descriptor !== null) {
      try {
        fs.closeSync(descriptor)
      } catch {
        // 保留原始写入错误。
      }
    }
    try {
      fs.rmSync(temporary, { force: true })
    } catch {
      // 清理失败不覆盖保存结果。
    }
    return false
  }
}
