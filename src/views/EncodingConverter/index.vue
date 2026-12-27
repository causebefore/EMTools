<script setup>
import { ref, shallowRef, watch, inject } from 'vue'
import { useEntryFile } from '../../useEntryFile.js'
import { convertText, convertBatchFile, isBatchInput, saveConvertedText } from '../../utils/encoding.js'

const inputText = ref('')
const inputEncoding = ref('gbk')
const textOutputEncoding = ref('utf8')
const decodeResult = ref('')
const outputHex = ref('')
const textError = ref('')

// 单文件转换
const filePath = ref('')
const fileBytes = shallowRef(null)
const fileStatus = ref('')
const filePreview = ref(null)
const detected = ref(null)
const fileInputEncoding = ref('')
const fileOutputEncoding = ref('utf8')

// 批量目录转换
const dirPath = ref('')
const batchInputEncoding = ref('')
const batchResults = ref([])
const batchRunning = ref(false)
const batchProgress = ref('')

const encodings = [
  { id: 'utf8', name: 'UTF-8' },
  { id: 'utf16le', name: 'UTF-16 LE' },
  { id: 'utf16be', name: 'UTF-16 BE' },
  { id: 'gbk', name: 'GBK' },
  { id: 'gb2312', name: 'GB2312' },
  { id: 'gb18030', name: 'GB18030' },
  { id: 'latin1', name: 'ISO-8859-1 (Latin1)' },
  { id: 'ascii', name: 'ASCII' },
]
const batchEncodings = encodings.filter(e => !['ascii', 'utf8'].includes(e.id))

function clearTextResult() {
  decodeResult.value = ''
  outputHex.value = ''
  textError.value = ''
}
watch([inputText, inputEncoding, textOutputEncoding], clearTextResult)

async function decodeText() {
  clearTextResult()
  if (!inputText.value) return
  try {
    const result = await convertText(window.services, inputText.value, inputEncoding.value, textOutputEncoding.value)
    decodeResult.value = result.text
    outputHex.value = result.hex
  } catch (e) {
    textError.value = e.message
  }
}

async function previewFile() {
  filePreview.value = null
  fileStatus.value = ''
  const encoding = fileInputEncoding.value || detected.value?.encoding
  if (!encoding) {
    fileStatus.value = '未识别编码，请手动选择源编码'
    return
  }
  try {
    filePreview.value = await window.services.decodeText(fileBytes.value, encoding)
  } catch (e) {
    fileStatus.value = '无法解码，请选择源编码。' + e.message
  }
}

async function selectFile(path) {
  try {
    path ??= (await window.services.showOpenDialog({ properties: ['openFile'] }))?.[0]
    if (!path) return
    const bytes = await window.services.readFileBuffer(path)
    detected.value = await window.services.detectEncoding(bytes)
    filePath.value = path
    fileBytes.value = bytes
    fileInputEncoding.value = ''
    await previewFile()
  } catch (e) {
    fileStatus.value = '打开失败，' + e.message
  }
}

useEntryFile('encoding-converter', selectFile)

async function convertSingleFile() {
  if (filePreview.value === null) return
  try {
    const saved = await saveConvertedText(window.services, filePath.value, filePreview.value, fileOutputEncoding.value)
    fileStatus.value = saved ? `已保存: ${saved}` : '目标文件已存在，未覆盖'
  } catch (e) {
    fileStatus.value = '错误: ' + e.message
  }
}

async function selectDir() {
  try {
    const result = await window.services.showOpenDialog({ properties: ['openDirectory'] })
    if (result && result[0]) {
      dirPath.value = result[0]
    }
  } catch (e) {
    batchProgress.value = '错误: ' + e.message
  }
}

async function batchConvert() {
  if (!dirPath.value) return
  batchRunning.value = true
  batchResults.value = []
  batchProgress.value = '扫描文件中...'
  try {
    const files = await window.services.readDir(dirPath.value, true)
    const textFiles = files.filter(isBatchInput)
    batchProgress.value = `找到 ${textFiles.length} 个文件，开始转换...`
    let converted = 0
    let failed = 0
    for (let i = 0; i < textFiles.length; i++) {
      const file = textFiles[i]
      try {
        const result = await convertBatchFile(window.services, file, batchInputEncoding.value)
        if (result) batchResults.value.push({ file, ...result })
        if (result?.saved) converted++
      } catch (e) {
        failed++
        batchResults.value.push({ file, enc: '?', status: '失败，' + e.message })
      }
      batchProgress.value = `处理中: ${i + 1}/${textFiles.length}`
    }
    batchProgress.value = `完成: 已转换 ${converted} 个，跳过 ${textFiles.length - converted - failed} 个，失败 ${failed} 个`
  } catch (e) {
    batchProgress.value = '错误: ' + e.message
  }
  batchRunning.value = false
}

const copyText = inject('copyText', () => {})
</script>

<template>
  <div class="encoding-page">
    <h2 class="tool-title">编码转换</h2>

    <!-- 文本编解码 -->
    <div class="card" style="margin-bottom:12px">
      <h4 style="margin:0 0 10px">文本编解码</h4>
      <div class="form-row">
        <label>从:</label>
        <select v-model="inputEncoding">
          <option v-for="e in encodings" :key="e.id" :value="e.id">{{ e.name }}</option>
        </select>
        <span>→</span>
        <select v-model="textOutputEncoding">
          <option v-for="e in encodings" :key="e.id" :value="e.id">{{ e.name }}</option>
        </select>
        <button class="btn btn-primary btn-sm" @click="decodeText">转换</button>
      </div>
      <div class="form-row">
        <textarea v-model="inputText" class="mono" placeholder="输入文本..." rows="3" style="flex:1"></textarea>
      </div>
      <div class="form-row">
        <textarea :value="decodeResult" readonly class="mono" rows="3" style="flex:1;background:var(--bg-secondary)"></textarea>
        <button class="copy-btn" @click="copyText(decodeResult)" v-if="decodeResult">复制</button>
      </div>
      <div v-if="textError" role="alert" style="color:var(--danger)">{{ textError }}</div>
      <div v-if="outputHex" class="form-row">
        <label>目标字节</label>
        <input class="mono" readonly :value="outputHex" style="flex:1" />
        <button class="copy-btn" @click="copyText(outputHex)">复制</button>
      </div>
    </div>

    <!-- 单文件检测 -->
    <div class="card" style="margin-bottom:12px">
      <h4 style="margin:0 0 10px">文件编码检测</h4>
      <div class="form-row">
        <label>文件:</label>
        <input :value="filePath" readonly placeholder="选择文件..." style="flex:1;background:var(--bg-secondary)" />
        <button class="btn btn-secondary" @click="selectFile()">选择文件</button>
      </div>
      <div class="form-row">
        <label>源编码</label>
        <select v-model="fileInputEncoding" :disabled="!fileBytes" @change="previewFile">
          <option value="">自动检测</option>
          <option v-for="e in encodings" :key="e.id" :value="e.id">{{ e.name }}</option>
        </select>
        <span v-if="detected?.encoding">{{ detected.encoding }} ({{ (detected.confidence * 100).toFixed(0) }}%)</span>
      </div>
      <div class="form-row">
        <select v-model="fileOutputEncoding" style="width:140px">
          <option value="utf8">转为 UTF-8</option>
          <option value="utf16le">转为 UTF-16 LE</option>
        </select>
        <button class="btn btn-primary btn-sm" @click="convertSingleFile" :disabled="filePreview === null">转换并保存</button>
        <span v-if="fileStatus" role="status" style="overflow-wrap:anywhere">{{ fileStatus }}</span>
      </div>
      <textarea :value="filePreview" readonly class="mono" rows="6" style="width:100%;margin-top:8px;font-size:12px;background:var(--bg-secondary)"></textarea>
    </div>

    <!-- 批量目录转换 -->
    <div class="card">
      <h4 style="margin:0 0 10px">批量目录转 UTF-8</h4>
      <p class="tab-desc">在原目录生成带 _utf8 后缀的文件，保留原文件和已有目标。自动模式跳过 UTF-8、ASCII 与不确定的编码。指定 UTF-16 时请确认目录内文件编码一致。</p>
      <div class="form-row">
        <label>目录:</label>
        <input :value="dirPath" readonly placeholder="选择目录..." style="flex:1;background:var(--bg-secondary)" />
        <button class="btn btn-secondary" @click="selectDir" :disabled="batchRunning">选择目录</button>
        <label for="batch-source">源编码</label>
        <select id="batch-source" v-model="batchInputEncoding" :disabled="batchRunning">
          <option value="">自动检测</option>
          <option v-for="e in batchEncodings" :key="e.id" :value="e.id">{{ e.name }}</option>
        </select>
        <button class="btn btn-primary" @click="batchConvert" :disabled="batchRunning">{{ batchRunning ? '转换中...' : '批量转换' }}</button>
      </div>
      <div v-if="batchProgress" style="color:var(--text-secondary);margin-bottom:8px">{{ batchProgress }}</div>
      <div v-if="batchResults.length" style="max-height:200px;overflow-y:auto">
        <table class="data-table">
          <thead><tr><th>文件</th><th>原编码</th><th>状态</th></tr></thead>
          <tbody>
            <tr v-for="r in batchResults" :key="r.file">
              <td class="mono" style="font-size:11px">{{ r.file }}</td>
              <td>{{ r.enc }}</td>
              <td>{{ r.status }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
h4 {
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
}
</style>
