import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  LANGUAGE_MODE_EXPLICIT,
  LANGUAGE_MODE_SYSTEM,
  LANGUAGE_STATE_VERSION,
  makeExplicitLanguageState,
  normalizeDetectedLanguage,
  normalizeLanguageState,
  readLanguageStateFile,
  resolveStartupLanguage,
  saveLanguageState
} from "../electron/language-state.mjs"
import { MAIN_COPY } from "../electron/main-copy.mjs"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const tempParent = path.join(projectRoot, "temp")
const testRoot = fs.mkdtempSync(path.join(tempParent, "g10-language-"))

try {
  assert.equal(normalizeDetectedLanguage("zh-CN"), "zh-CN")
  assert.equal(normalizeDetectedLanguage("zh-TW"), "zh-CN")
  assert.equal(normalizeDetectedLanguage("en-GB"), "en-US")
  assert.equal(normalizeDetectedLanguage("fr-FR"), "en-US")
  assert.equal(normalizeDetectedLanguage(""), null)
  assert.equal(normalizeDetectedLanguage(null), null)

  const explicit = {
    version: 1,
    mode: "explicit",
    language: "zh-CN",
    lastSystemLanguage: "en-US"
  }
  assert.deepEqual(resolveStartupLanguage(explicit, () => "en-US"), {
    language: "zh-CN",
    state: explicit,
    source: "explicit",
    discardedState: false
  })

  const systemEnglish = {
    version: 1,
    mode: "system",
    language: "en-US",
    lastSystemLanguage: "en-US"
  }
  const redetected = resolveStartupLanguage(systemEnglish, () => "zh-HK")
  assert.equal(redetected.language, "zh-CN")
  assert.deepEqual(redetected.state, {
    version: 1,
    mode: "system",
    language: "zh-CN",
    lastSystemLanguage: "zh-CN"
  })
  assert.equal(redetected.source, "system")

  const unknownVersion = {
    version: 99,
    mode: "explicit",
    language: "en-US",
    lastSystemLanguage: "zh-CN"
  }
  const migrated = resolveStartupLanguage(unknownVersion, () => "en-US")
  assert.equal(migrated.language, "en-US")
  assert.equal(migrated.state.mode, "system")
  assert.equal(migrated.source, "system")
  assert.equal(migrated.discardedState, true)

  const fallback = resolveStartupLanguage(unknownVersion, () => {
    throw new Error("locale unavailable")
  })
  assert.equal(fallback.language, "zh-CN")
  assert.equal(fallback.source, "fallback")
  assert.equal(fallback.state.lastSystemLanguage, "zh-CN")

  const noHistory = resolveStartupLanguage(null, () => "de-DE")
  assert.equal(noHistory.language, "en-US")
  assert.equal(noHistory.source, "system")
  const detectionFailure = resolveStartupLanguage(null, () => {
    throw new Error("locale unavailable")
  })
  assert.equal(detectionFailure.language, "en-US")
  assert.equal(detectionFailure.source, "default")
  assert.equal(detectionFailure.state.lastSystemLanguage, null)

  assert.equal(
    normalizeLanguageState({
      version: 1,
      mode: "system",
      language: "ja-JP",
      lastSystemLanguage: "en-US"
    }),
    null
  )
  assert.equal(
    normalizeLanguageState({
      version: 1,
      mode: "custom",
      language: "en-US",
      lastSystemLanguage: "en-US"
    }),
    null
  )
  const injected = makeExplicitLanguageState("../../evil", systemEnglish)
  assert.equal(injected, null)
  assert.deepEqual(makeExplicitLanguageState("zh-CN", systemEnglish), {
    version: LANGUAGE_STATE_VERSION,
    mode: LANGUAGE_MODE_EXPLICIT,
    language: "zh-CN",
    lastSystemLanguage: "en-US"
  })
  assert.deepEqual(makeExplicitLanguageState("en-US", null), {
    version: LANGUAGE_STATE_VERSION,
    mode: LANGUAGE_MODE_EXPLICIT,
    language: "en-US",
    lastSystemLanguage: null
  })

  const stateFile = path.join(testRoot, "profile", "language-state.json")
  assert.equal(readLanguageStateFile(stateFile).status, "missing")
  const explicitState = makeExplicitLanguageState("zh-CN", systemEnglish)
  assert.equal(saveLanguageState(stateFile, explicitState), true)
  assert.deepEqual(readLanguageStateFile(stateFile), {
    value: explicitState,
    status: "ok"
  })
  assert.equal(
    fs.readdirSync(path.dirname(stateFile)).some((name) => name.endsWith(".tmp")),
    false
  )
  assert.equal(saveLanguageState(stateFile, { ...explicitState, language: "xx" }), false)
  assert.equal(saveLanguageState(path.join(stateFile, "child.json"), explicitState), false)
  fs.writeFileSync(stateFile, "{ broken json")
  assert.equal(readLanguageStateFile(stateFile).status, "invalid")
  assert.equal(resolveStartupLanguage(null, () => "en-US").state.mode, LANGUAGE_MODE_SYSTEM)

  function keyShape(value, prefix = "") {
    return Object.entries(value).flatMap(([key, child]) => {
      const id = prefix ? `${prefix}.${key}` : key
      return child && typeof child === "object" && typeof child !== "function"
        ? [id, ...keyShape(child, id)]
        : [id]
    }).sort()
  }
  assert.deepEqual(keyShape(MAIN_COPY["zh-CN"]), keyShape(MAIN_COPY["en-US"]))
  assert.equal(MAIN_COPY["zh-CN"].appName, "简易相似图片查找工具")
  assert.equal(MAIN_COPY["en-US"].appName, "A Simple Similar Image Finding Tool")
  assert.match(MAIN_COPY["zh-CN"].menu.about, /ASSIFT/)
  assert.match(MAIN_COPY["en-US"].menu.about, /ASSIFT/)
  assert.notEqual(MAIN_COPY["zh-CN"].menu.file, MAIN_COPY["en-US"].menu.file)
  assert.match(MAIN_COPY["zh-CN"].devLoadFailure("http://localhost", 30, "reason"), /30/)
  assert.match(MAIN_COPY["en-US"].devLoadFailure("http://localhost", 30, "reason"), /30/)

  const splashZh = fs.readFileSync(path.join(projectRoot, "electron", "splash.html"), "utf8")
  const splashEn = fs.readFileSync(path.join(projectRoot, "electron", "splash-en.html"), "utf8")
  assert.match(splashZh, /<html lang="zh-CN">/)
  assert.match(splashZh, /正在准备图片查找工具/)
  assert.match(splashZh, /简易相似图片查找工具/)
  assert.match(splashEn, /<html lang="en-US">/)
  assert.match(splashEn, /Preparing the image finder/)
  assert.match(splashEn, /A Simple Similar Image Finding Tool/)
  assert.match(splashZh, /Content-Security-Policy/)
  assert.match(splashEn, /Content-Security-Policy/)
  console.log("LANGUAGE STATE TEST PASSED")
} finally {
  const resolved = path.resolve(testRoot)
  const expectedPrefix = path.join(path.resolve(tempParent), "g10-language-")
  if (resolved.startsWith(expectedPrefix)) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}
