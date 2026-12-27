import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const read = file => JSON.parse(readFileSync(new URL('../../' + file, import.meta.url), 'utf8'))
const { features } = read('dist/plugin.json')
const pages = {
  main: '数据转换',
  'data-converter': '数据转换',
  'crc-calculator': '校验计算',
  'hash-calculator': '哈希计算器',
  'encoding-converter': '编码转换',
  'bitfield-calculator': '位域计算器',
  'hex-tool': 'Hex 工具',
  'font-generator': '点阵字库生成器',
  'map-analyzer': 'MAP 文件分析器',
}

// 新增入口或标签时同步补充对应的操作与输出断言。MAP 的标签在读取文件后校验。
const tabs = {
  'data-converter': ['进制转换', '浮点数', '位操作', '字节序', 'Q格式', 'BCD码', '时间戳', '字节数组', 'ASCII码表', '字符编码', 'IP地址'],
  'crc-calculator': ['校验和', 'CRC 计算', '代码生成'],
  'hex-tool': ['Hex编辑器', '文件工具', '文件合并'],
}

test('打包后的所有 uTools 入口可唤起对应页面，退出后可再次进入', async ({ page }) => {
  expect(features.map(f => f.code).sort()).toEqual(Object.keys(pages).sort())
  const fileEntries = features.filter(f => f.cmds.some(cmd => cmd.type === 'files'))
  expect(fileEntries.map(f => f.code).sort()).toEqual(['encoding-converter', 'font-generator', 'hex-tool', 'map-analyzer'])
  await page.addInitScript(() => {
    window.utools = {
      dbStorage: sessionStorage,
      shellOpenExternal: url => { window.externalURL = url },
      copyText: text => { window.copied = text },
    }
    window.services = {
      isPluginHost: () => true,
      onPluginEnter: handler => { window.enter = handler },
      onPluginOut: handler => { window.leave = handler },
    }
  })
  await page.goto('/')
  await expect(page.locator('.app-placeholder')).toBeVisible()
  for (const { code } of features) {
    await page.evaluate(code => window.enter({ code, type: 'text' }), code)
    await expect(page.locator('.tool-title')).toHaveText(pages[code])
    await expect(page.locator('nav button.active')).toHaveCount(1)
    if (tabs[code]) await expect(page.locator('main .tabs button')).toHaveText(tabs[code])
    await page.evaluate(() => window.leave())
    await expect(page.locator('main')).toHaveCount(0)
  }
  await page.evaluate(() => window.enter({ code: 'unknown' }))
  await expect(page.locator('.tool-title')).toHaveText(pages.main)
  await page.getByRole('button', { name: '复制' }).first().click()
  await expect(page.getByText('已复制', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.copied)).toBe('11111111')
  await page.getByRole('button', { name: 'GitHub' }).click()
  expect(await page.evaluate(() => window.externalURL)).toBe('https://github.com/causebefore/EMTools')
})

test('侧栏折叠和最近工具跨刷新保留，页脚版本匹配构建输入', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.footer-info')).toContainText('v' + read('package.json').version)
  const nav = page.locator('nav button')
  await expect(nav).toHaveCount(8)
  await nav.filter({ hasText: '校验计算' }).click()
  await page.getByTitle('收起').click()
  await page.reload()
  await expect(page.locator('.tool-title')).toHaveText('校验计算')
  await expect(page.getByTitle('展开')).toBeVisible()
  await page.getByTitle('哈希计算', { exact: true }).click()
  await expect(page.locator('.tool-title')).toHaveText('哈希计算器')
  await page.getByTitle('展开').click()
  await expect(page.locator('.sidebar-footer')).toBeVisible()
})

test('浏览器复制失败后可重试，打开外部链接使用独立窗口', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(value) {
      if (!window.allowCopy) throw new Error('denied')
      window.copied = value
    } } })
    window.open = (...args) => { window.opened = args }
  })
  await page.goto('/')
  const copy = page.getByRole('button', { name: '复制' }).first()
  await copy.click()
  await expect(page.getByText('复制失败')).toBeVisible()
  await page.evaluate(() => { window.allowCopy = true })
  await copy.click()
  await expect(page.getByText('已复制', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.copied)).toBe('11111111')
  await page.getByRole('button', { name: 'GitHub' }).click()
  expect(await page.evaluate(() => window.opened)).toEqual(['https://github.com/causebefore/EMTools', '_blank'])
})
