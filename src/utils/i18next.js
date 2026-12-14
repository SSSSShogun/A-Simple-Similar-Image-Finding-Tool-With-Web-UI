import i18next from "i18next"
import detector from "i18next-browser-languagedetector"
import { initReactI18next } from "react-i18next"
import en from "../constants/en.json" with { type: "json" }
import zh from "../constants/zh.json" with { type: "json" }

i18next
  .use(detector)
  .use(initReactI18next)
  .init({
    resources: {
      "en-US": { translation: en },
      "zh-CN": { translation: zh }
    },
    suppoertedLngs: ["en-US", "zh-CN"],
    nonExplicitSupportedLngs: true,
    fallbackLng: "en-US",
    detection: {
      order: ["navigator"],
      convertDetectedLanguage: (lng) => {
        const lower = String(lng).toLowerCase();
        if (lower.startsWith("zh")) return "zh-CN";
        if (lower.startsWith("en")) return "en-US";
        return "en-US";
      },
    },
    interpolation: { escapeValue: false },
  })

export default i18next
