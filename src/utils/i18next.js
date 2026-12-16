import i18next from "i18next"
import detector from "i18next-browser-languagedetector"
import { initReactI18next } from "react-i18next"
import en from "../constants/en.json" with { type: "json" }
import zh from "../constants/zh.json" with { type: "json" }

const desktopLanguage = window.desktop?.isDesktop
  ? window.desktop.language
  : ""
const hasDesktopLanguage = ["en-US", "zh-CN"].includes(desktopLanguage)
const options = {
  resources: {
    "en-US": { translation: en },
    "zh-CN": { translation: zh }
  },
  suppoertedLngs: ["en-US", "zh-CN"],
  nonExplicitSupportedLngs: true,
  fallbackLng: "en-US",
  interpolation: { escapeValue: false }
}

if (hasDesktopLanguage) {
  options.lng = desktopLanguage
} else {
  // 浏览器模式保持原有 navigator 检测顺序、映射与回退规则。
  i18next.use(detector)
  options.detection = {
    order: ["navigator"],
    convertDetectedLanguage: (lng) => {
      const lower = String(lng).toLowerCase()
      if (lower.startsWith("zh")) return "zh-CN"
      if (lower.startsWith("en")) return "en-US"
      return "en-US"
    }
  }
}

i18next.use(initReactI18next).init(options)

export default i18next
