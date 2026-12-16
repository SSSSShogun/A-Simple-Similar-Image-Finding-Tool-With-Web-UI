# 简易相似图片查找工具

[English](README.md) | [中文](README.zh-CN.md)

基于感知哈希的相似图片查找工具

## 功能

- 以文件夹为基础的图片相似性计算+比较
- 相似图片自动分组+标记
- 相似图片下载+永久删除（浏览器模式与桌面版均可使用）
- 内置图片预览功能

## 快速开始

### 环境要求

- windows 10+
- Node.js 20+
- npm

### 运行

```
git clone https://github.com/SSSSShogun/A-Simple-Similar-Image-Finding-Tool-With-Web-UI.git

cd image-similarity

npm install

npm run build

npm start

在浏览器访问 http://localhost:3000
```

### 免安装桌面版

```
npm install
npm run release
```

Windows 发布流程使用系统自带的 .NET Framework 4.x 编译器生成外层启动器，不需要安装 .NET SDK。将 `release` 中的 `SimilarImageFinder-<版本>-portable.exe` 和 `SimilarImageFinder-payload.exe` 一起复制到任意可访问的目录，双击带版本号的 portable exe 即可；不要单独移动或重命名 payload。`Start-SimilarImageFinder.cmd` 只是可选兼容入口。

启动器先尝试标准沙箱，应用未就绪便异常退出时才自动以无沙箱模式重试并记住结果；显式传入 `--no-sandbox` 可直接启动。用户数据、Chromium 缓存、日志和窗口状态只写入所选普通用户目录，临时文件和解压内容写入系统临时目录。启动器不会在 exe 同级创建 `user-data`、`temp` 或其他运行时文件；普通用户目录和系统临时目录均不可写时会直接显示错误并退出。默认日志位于 `%APPDATA%\Similar Image Finder\logs\main.log`，启动器状态位于 `%LOCALAPPDATA%\Similar Image Finder`。回归使用 `npm run test:launcher` 和 `npm run test:window-state`。当前交付物尚未进行代码签名。

### 语言

桌面版支持简体中文（`zh-CN`）和英语（`en-US`）。首次启动跟随系统语言：`zh-*` 使用中文资源，`en-*` 使用英文，其他语言回退英文。点击界面顶部现有的语言缩写仍是唯一切换方式，切换后会保存为显式偏好。偏好保存在 `%APPDATA%\Similar Image Finder\language-state.json`；退出应用后删除该文件即可恢复跟随系统。状态文件损坏或无效时会重新检测系统语言，不会阻止启动。浏览器模式保持原有浏览器语言检测，不读取或写入此桌面偏好。

### 使用

#### 输入区

![输入](./docs/输入.png)

- 点击“添加文件夹”添加图片；运行时添加的文件夹在应用退出后不会保留
- 点击菜单图标查看/移除文件夹
- 点击语言缩写切换中/英文

#### 结果区

![输入](./docs/结果.png)

- 点击“配置”更改采样尺寸、相似阈值等参数
- 点击“计算相似”开始计算
- 手动点击相似组图片的右下角将图片标记为已选择
- 点击“自动标记”按文件要素自动标记相似图片
- “清除选择”会将所有图片标记为未选择
- “下载所选“会下载所有已选择图片
- “删除所选”会永久删除所选图片，不进入回收站，操作前需要明确确认且不可恢复。浏览器模式与桌面版采用相同的删除行为。

## 性能

配置：14700k@4.8Ghz关超线程，32GB DDR4@3866Mhz；工具使用至多8个worker

- 未加载任何图片时内存占用约100MB
- 加载2225张图片共6.2GB，完成缩略图加载约10s，缩略图完全加载后占用约400MB；大核心占用满，小核心占用不到一半。内存占用上升至400MB左右
- 以128（最大）采样大小计算相似性，占用同上，耗时约40秒。内存占用少许增加

注：默认电源设置可能让计算跑在小核心上（AMD YES!），更改电源计划或将终端置于前台可能解决。

## 许可

MIT License
