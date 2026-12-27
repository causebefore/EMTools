import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4173'

export default defineConfig({
  testDir: './test/e2e',
  use: { baseURL, channel: process.env.PLAYWRIGHT_CHANNEL, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' },
  webServer: {
    command: 'vite preview --host 127.0.0.1 --port 4173 --strictPort',
    url: baseURL,
  },
})
