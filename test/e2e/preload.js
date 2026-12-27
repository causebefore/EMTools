import { createRequire } from 'node:module'

// 生产预加载脚本挂载在 window 上，每个测试工作进程只初始化一次。
globalThis.window ??= {}
createRequire(import.meta.url)('../../dist/preload/services.js')
export const { services } = window
