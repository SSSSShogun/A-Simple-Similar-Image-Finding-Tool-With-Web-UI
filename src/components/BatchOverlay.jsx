import Button from "@mui/material/Button"
import CircularProgress from "@mui/material/CircularProgress"
import { useTranslation } from "react-i18next"
import { useApp } from "../context/AppContext"
import "../styles/computing.scss"

function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

// 删除与下载的准备/保存进度。删除取消后等待当前已发出的请求返回。
function BatchOverlay() {
  const { t } = useTranslation()
  const { batch, cancelBatch } = useApp()
  if (!batch || batch.phase === "done") return null

  const isDownload = batch.type === "download"
  const saving = isDownload && batch.stage === "saving"
  const pct = saving && batch.totalBytes > 0
    ? Math.min(100, Math.round((batch.bytes / batch.totalBytes) * 100))
    : batch.total > 0
      ? Math.min(100, Math.round((batch.completed / batch.total) * 100))
      : 0

  return (
    <div className="computing-overlay">
      <div className="computing-overlay__box">
        <CircularProgress
          size={72}
          thickness={4}
          variant="determinate"
          value={pct}
          sx={{ "& .MuiCircularProgress-circle": { transition: "none" } }}
        />
        <div className="computing-overlay__text">
          {saving
            ? t("batch-download-waiting")
            : t(isDownload ? "batch-download-preparing" : "batch-delete-running")}
        </div>
        <div className="computing-overlay__count">
          {saving
            ? `${formatBytes(batch.bytes)} / ${formatBytes(batch.totalBytes)} · ${pct}%`
            : `${batch.completed} / ${batch.total}`}
        </div>
        {batch.phase === "cancelling" && (
          <div className="computing-overlay__text">{t("batch-waiting-cancel")}</div>
        )}
        {!saving && batch.phase === "running" && (
          <Button variant="outlined" color="error" onClick={cancelBatch}>
            {t("computingOverlay-2")}
          </Button>
        )}
      </div>
    </div>
  )
}

export default BatchOverlay
