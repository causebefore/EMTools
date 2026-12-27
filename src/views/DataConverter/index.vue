<script setup>
import { ref } from 'vue'
import RadixTab from './tabs/RadixTab.vue'
import FloatTab from './tabs/FloatTab.vue'
import BitTab from './tabs/BitTab.vue'
import EndianTab from './tabs/EndianTab.vue'
import QformatTab from './tabs/QformatTab.vue'
import BcdTab from './tabs/BcdTab.vue'
import TimestampTab from './tabs/TimestampTab.vue'
import ByteArrayTab from './tabs/ByteArrayTab.vue'
import AsciiTab from './tabs/AsciiTab.vue'
import CharEncTab from './tabs/CharEncTab.vue'
import IpTab from './tabs/IpTab.vue'

const activeTab = ref(0)
const tabs = [
  { name: '进制转换', component: RadixTab },
  { name: '浮点数', component: FloatTab },
  { name: '位操作', component: BitTab },
  { name: '字节序', component: EndianTab },
  { name: 'Q格式', component: QformatTab },
  { name: 'BCD码', component: BcdTab },
  { name: '时间戳', component: TimestampTab },
  { name: '字节数组', component: ByteArrayTab },
  { name: 'ASCII码表', component: AsciiTab },
  { name: '字符编码', component: CharEncTab },
  { name: 'IP地址', component: IpTab },
]
</script>

<template>
  <div class="data-converter">
    <h2 class="tool-title">数据转换</h2>

    <div class="tabs" style="flex-wrap:wrap">
      <button v-for="(tab, index) in tabs" :key="tab.name"
        :class="{ active: activeTab === index }"
        class="tab-btn" @click="activeTab = index">{{ tab.name }}</button>
    </div>

    <KeepAlive>
      <component :is="tabs[activeTab].component" />
    </KeepAlive>
  </div>
</template>
