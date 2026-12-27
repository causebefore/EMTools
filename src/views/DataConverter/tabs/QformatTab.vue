<script setup>
import { ref, computed, inject } from 'vue'
import { floatToQ, qToFloat, qToHex, qRange } from '../../../utils/qformat.js'

const copyText = inject('copyText', () => {})

const qm = ref(8)
const qn = ref(8)
const qFloatInput = ref('1.5')
const qIntInput = ref('384')
const qResult = computed(() => {
  const m = qm.value
  const n = qn.value
  const result = {}
  try {
    const r = qRange(m, n)
    result.range = `范围: [${r.min}, ${r.max}]  分辨率: ${r.resolution.toExponential(5)}`
  } catch (e) {
    return { error: e.message }
  }
  try {
    if (qFloatInput.value.trim()) {
      const q = floatToQ(qFloatInput.value, m, n)
      result.qValue = String(q.value)
      result.qHex = qToHex(q.value, m + n + 1)
      result.qClamped = q.clamped
    }
  } catch (e) {
    result.floatError = e.message
  }
  try {
    if (qIntInput.value.trim()) result.floatValue = qToFloat(qIntInput.value, m, n)
  } catch (e) {
    result.intError = e.message
  }
  return result
})
</script>

<template>
  <div class="card">
    <p class="tab-desc">定点数 Qm.n 格式与浮点数互转。上行为浮点→Q值，下行支持十进制整数或 0x 十六进制补码。</p>
    <div class="form-row">
      <label>Q格式:</label>
      <span>Q</span><input v-model.number="qm" type="number" min="0" max="31" style="width:60px" />
      <span>.</span><input v-model.number="qn" type="number" min="0" max="31" style="width:60px" />
      <small style="color:var(--text-muted)">{{ qResult.range }}</small>
      <span role="alert" v-if="qResult.error" style="color:var(--danger)">{{ qResult.error }}</span>
    </div>
    <div class="form-row">
      <label>浮点数:</label>
      <input v-model="qFloatInput" placeholder="1.5" style="width:120px" />
      <span style="color:var(--text-muted);margin:0 4px">→</span>
      <label style="min-width:auto">Q值:</label>
      <input :value="qResult.qValue ?? ''" readonly class="mono" style="width:185px;background:var(--bg-secondary)" />
      <label style="min-width:auto">Hex:</label>
      <input :value="qResult.qHex ?? ''" readonly class="mono" style="width:185px;background:var(--bg-secondary)" />
      <button class="copy-btn" @click="copyText(qResult.qValue)" v-if="qResult.qValue">复制</button>
      <span v-if="qResult.qClamped" style="color:var(--warning);font-size:11px">[饱和]</span>
    </div>
    <div v-if="qResult.floatError" role="alert" style="color:var(--danger)">{{ qResult.floatError }}</div>
    <div class="form-row">
      <label>Q值:</label>
      <input v-model="qIntInput" placeholder="384" style="width:120px" />
      <span style="color:var(--text-muted);margin:0 4px">→</span>
      <label style="min-width:auto">浮点数:</label>
      <input :value="qResult.floatValue ?? ''" readonly class="mono" style="flex:1;background:var(--bg-secondary)" />
      <button class="copy-btn" @click="copyText(qResult.floatValue)" v-if="qResult.floatValue">复制</button>
    </div>
    <div v-if="qResult.intError" role="alert" style="color:var(--danger)">{{ qResult.intError }}</div>
  </div>
</template>
