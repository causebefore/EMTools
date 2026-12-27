<script setup>
import { ref, provide } from 'vue'
import EditorTab from './tabs/EditorTab.vue'
import FiletoolsTab from './tabs/FiletoolsTab.vue'
import MergeTab from './tabs/MergeTab.vue'
import { readFirmwareForConvert } from './firmware.js'
import { convertFirmware } from '../../utils/hex_filetools.js'
import { useEntryFile } from '../../useEntryFile.js'

defineOptions({ name: 'HexTool' })

const activeTab = ref('editor')

// ===== Hex编辑器 =====
const filePath = ref('')
const fileData = ref(new Uint8Array(0))
const fileBaseAddr = ref(0)
const fileFormat = ref('bin')
const fileError = ref('')
let metadata = {}
let dirty = false

// ===== 编辑器操作 =====
function onByteEdited(offset) {
  dirty = true
  // 用户主动写入空隙（包括写入 00）时，另存也要保留这个地址。
  const ranges = metadata.ranges
  if (ranges && !ranges.some(([start, end]) => offset >= start && offset < end)) {
    ranges.push([offset, offset + 1])
    ranges.sort((a, b) => a[0] - b[0])
  }
}

async function openFile(path) {
  try {
    if (!path) {
      const result = await window.services.showOpenDialog({ properties: ['openFile'] })
      if (!result?.[0]) return
      path = result[0]
    }
    if (dirty && !window.confirm('当前文件有未保存的修改，确定放弃修改并打开所选文件吗？')) return
    const { data, baseAddr, ...entry } = await readFirmwareForConvert(path)
    filePath.value = path
    fileData.value = data
    fileBaseAddr.value = baseAddr
    fileFormat.value = formatFromPath(path)
    metadata = entry
    dirty = false
    fileError.value = ''
  } catch (e) {
    fileError.value = `打开失败 ${path || ''}（${e.message}）`
  }
}

useEntryFile('hex-tool', path => {
  activeTab.value = 'editor'
  return openFile(path)
})

async function saveFile() {
  if (!fileData.value.length) return
  try {
    const path = await window.services.showSaveDialog({ defaultPath: filePath.value || 'output.bin' })
    if (!path) return
    const fmt = formatFromPath(path) || fileFormat.value || 'bin'
    const converted = convertFirmware(
      { ...metadata, baseAddr: fileBaseAddr.value, data: fileData.value },
      { outputFmt: fmt },
    )
    await window.services.writeFile(path, converted.data)
    dirty = false
    fileError.value = ''
  } catch (e) {
    fileError.value = `保存失败（${e.message}）`
  }
}

provide('hexState', { fileData, filePath, fileBaseAddr, fileError, openFile, saveFile, onByteEdited })

function formatFromPath(path) {
  const ext = path.split('.').pop()?.toLowerCase()
  if (ext === 'hex' || ext === 'ihx') return 'hex'
  if (ext === 's19' || ext === 'srec' || ext === 'mot') return 's19'
  if (ext === 'bin') return 'bin'
  return ''
}
</script>

<template>
  <div class="hex-tool">
    <h2 class="tool-title">Hex 工具</h2>

    <div class="tabs">
      <button :class="{ active: activeTab === 'editor' }" class="tab-btn" @click="activeTab = 'editor'">Hex编辑器</button>
      <button :class="{ active: activeTab === 'filetools' }" class="tab-btn" @click="activeTab = 'filetools'">文件工具</button>
      <button :class="{ active: activeTab === 'merge' }" class="tab-btn" @click="activeTab = 'merge'">文件合并</button>
    </div>

    <KeepAlive>
      <EditorTab v-if="activeTab === 'editor'" />
      <FiletoolsTab v-else-if="activeTab === 'filetools'" />
      <MergeTab v-else />
    </KeepAlive>
  </div>
</template>

