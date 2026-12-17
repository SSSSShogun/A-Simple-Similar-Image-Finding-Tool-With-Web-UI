import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import App from "./App"

function reportRendererError(kind, value, source = "") {
  const error = value instanceof Error ? value : null
  const message = error?.message
    || (typeof value === "string" ? value : String(value ?? "Unknown error"))
  console.error(`[renderer:${kind}]`, value)
  window.desktop?.reportError?.({
    kind,
    message,
    stack: error?.stack || "",
    source
  })
}

window.addEventListener("error", (event) => {
  reportRendererError(
    "uncaught-error",
    event.error || event.message,
    event.filename ? `${event.filename}:${event.lineno || 0}:${event.colno || 0}` : ""
  )
})

window.addEventListener("unhandledrejection", (event) => {
  reportRendererError("unhandled-rejection", event.reason, window.location.href)
})

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
)
