<script setup>
import { ref, computed, inject } from 'vue'
import { convertRadix, RADIX_NAMES } from '../../../utils/radix.js'

const copyText = inject('copyText', () => {})

const radixInput = ref('255')
const radixFrom = ref(10)
const commonRadices = [2, 8, 10, 16]
const allRadices = Array.from({ length: 35 }, (_, i) => i + 2)
const otherRadices = allRadices.filter(r => !commonRadices.includes(r))
const extraRadix = ref(36)
const rows = computed(() => [...commonRadices, extraRadix.value].map(radix => ({
  radix,
  value: convertRadix(radixInput.value, radixFrom.value, radix),
})))
</script>

<template>
  <div class="card">
    <p class="tab-desc">在任意进制间转换数值，支持二进制到三十六进制。</p>
    <div class="form-row">
      <label>输入值:</label>
      <input v-model="radixInput" class="mono" style="flex:1;max-width:300px" />
      <select v-model.number="radixFrom" aria-label="输入进制" style="width:140px">
        <option v-for="r in allRadices" :key="r" :value="r">{{ RADIX_NAMES[r] || r + ' 进制' }}</option>
      </select>
    </div>
    <p v-if="radixInput.trim() && !rows[0].value" style="color:var(--danger)">请输入有效的 {{ radixFrom }} 进制数</p>
    <table class="data-table" style="max-width:500px">
      <thead><tr><th>进制</th><th>值</th><th></th></tr></thead>
      <tbody>
        <tr v-for="row in rows" :key="row.radix">
          <td v-if="RADIX_NAMES[row.radix]">{{ RADIX_NAMES[row.radix] }}</td>
          <td v-else>
            <select v-model.number="extraRadix" aria-label="其他输出进制">
              <option v-for="r in otherRadices" :key="r" :value="r">{{ r }} 进制</option>
            </select>
          </td>
          <td class="mono">{{ row.value }}</td>
          <td><button class="copy-btn" @click="copyText(row.value)">复制</button></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
