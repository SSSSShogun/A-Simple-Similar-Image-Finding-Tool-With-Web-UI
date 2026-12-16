// 三处缩略图展示共用同一主缩略图资源；版本参数只用于促使浏览器重新验证 ETag。
export function thumbnailUrl(item) {
  const version = `${item.mtime}-${item.size}`
  return `/api/files/thumb?path=${encodeURIComponent(item.path)}&v=${encodeURIComponent(version)}`
}
