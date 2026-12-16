import sharp from "sharp"

// 项目已经自行管理缩略图结果，不保留原生缓存
// 修复可能出现的文件被占用的bug
sharp.cache(false)

export default sharp
