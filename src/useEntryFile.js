import { inject, watch } from 'vue'

// 兼顾异步组件首次挂载和同一工具再次被唤起，文件只交给目标页面一次。
export function useEntryFile(code, open) {
  const entryFile = inject('entryFile')
  watch(entryFile, file => {
    if (file?.code !== code) return
    entryFile.value = null
    return open(file.path)
  }, { immediate: true })
}
