export const MAIN_COPY = {
  "zh-CN": {
    appName: "简易相似图片查找工具",
    selectFolderTitle: "选择图片文件夹",
    saveArchiveTitle: "保存图片压缩包",
    zipFilterName: "ZIP 压缩包",
    startupFailureTitle: "启动失败",
    unhandledErrorTitle: "程序发生未处理的错误",
    fatalErrorTitle: "程序发生严重错误",
    aboutTitle: "关于",
    ok: "确定",
    devLoadFailure: (url, seconds, reason) =>
      `无法加载开发页面：${url}\n`
      + `已等待 ${seconds} 秒。请确认 Vite 开发服务器已启动。\n${reason}`,
    menu: {
      file: "文件",
      addFolder: "添加图片文件夹...",
      quit: "退出",
      edit: "编辑",
      undo: "撤销",
      redo: "重做",
      cut: "剪切",
      copy: "复制",
      paste: "粘贴",
      selectAll: "全选",
      view: "视图",
      reload: "重新加载",
      forceReload: "强制重新加载",
      actualSize: "实际大小",
      zoomIn: "放大",
      zoomOut: "缩小",
      toggleFullscreen: "切换全屏",
      developerTools: "开发者工具",
      window: "窗口",
      minimize: "最小化",
      closeWindow: "关闭窗口",
      help: "帮助",
      about: "关于简易相似图片查找工具（ASSIFT）"
    }
  },
  "en-US": {
    appName: "A Simple Similar Image Finding Tool",
    selectFolderTitle: "Select image folder",
    saveArchiveTitle: "Save image archive",
    zipFilterName: "ZIP archive",
    startupFailureTitle: "Startup failed",
    unhandledErrorTitle: "Unhandled application error",
    fatalErrorTitle: "Fatal application error",
    aboutTitle: "About",
    ok: "OK",
    devLoadFailure: (url, seconds, reason) =>
      `Unable to load the development page: ${url}\n`
      + `Waited ${seconds} seconds. Check that the Vite development server is running.\n${reason}`,
    menu: {
      file: "File",
      addFolder: "Add image folder...",
      quit: "Quit",
      edit: "Edit",
      undo: "Undo",
      redo: "Redo",
      cut: "Cut",
      copy: "Copy",
      paste: "Paste",
      selectAll: "Select All",
      view: "View",
      reload: "Reload",
      forceReload: "Force Reload",
      actualSize: "Actual Size",
      zoomIn: "Zoom In",
      zoomOut: "Zoom Out",
      toggleFullscreen: "Toggle Full Screen",
      developerTools: "Developer Tools",
      window: "Window",
      minimize: "Minimize",
      closeWindow: "Close Window",
      help: "Help",
      about: "About A Simple Similar Image Finding Tool (ASSIFT)"
    }
  }
}

export function getMainCopy(language) {
  return MAIN_COPY[language] || MAIN_COPY["en-US"]
}
