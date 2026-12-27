import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { services } from './preload.js'

const { findSymbolByAddress, getTopSymbols } = createRequire(import.meta.url)('../../dist/preload/map_parser.js')

const keil = `ARM Linker, 6.18
Removing Unused input sections from the image.
  Removing main.o(i.debug), (40 bytes).
  Removing io.o(i.reset), (16 bytes).
  Removing main.o(i.unused), (24 bytes).
  4 unused section(s) (total 100 bytes) removed from the image.
Local Symbols
  buffer  0x20000040   Data        128  io.o(.bss)
Global Symbols
  main    0x08000101   Thumb Code  256  main.o(.text)
  setup   0x08000201   Thumb Code    8  init.o(.init)
  mode    0x20000000   Data         32  main.o(.data)
Memory Map of the image
  Load Region LR_IROM1 (Base: 0x08000000, Size: 0x168, Max: 0x400)
  Execution Region ER_IROM1 (Base: 0x08000000, Size: 0x148, Max: 0x400)
  Execution Region RW_IRAM1 (Base: 0x20000000, Size: 0xa0, Max: 0x200)
Image component sizes
  Code (inc. data) RO Data RW Data ZI Data Debug Object Name
     8  0  0  0    0  0  init.o
   256  0 64 32    0  0  main.o
     0  0  0  0  128  0  io.o`

const iar = `IAR Linker
*** MODULE SUMMARY
    Module  Code Data Const
    dma.o   1024  512  256
*** ENTRY LIST
dma_start   0x800'0080  0x200  Code  Gb  dma.o [1]
dma_buffer  0x2000'0000 0x100  Data  Lc  dma.o [1]`

const gcc = `Linker script and memory map
.text  0x08000000 0x40
       0x08000000 start
       run 0x08000010 0x30`

const button = (page, name) => page.getByRole('button', { name, exact: true })
const cells = page => page.locator('.tab-content:visible tbody td')
const address = page => page.getByPlaceholder('输入十六进制地址', { exact: false })
const search = page => page.getByPlaceholder('搜索符号名称', { exact: false })

async function choose(page, name) {
  await page.evaluate(name => { window.paths = name ? [name] : null }, name)
  await button(page, '选择文件').click()
}

test.beforeEach(async ({ page }, info) => {
  for (const [name, text] of Object.entries({ '固件.map': keil, 'iar.map': iar, 'gnu.map': gcc, 'empty.map': '' })) {
    writeFileSync(info.outputPath(name), text)
  }
  // 文件读写和解析走实际 preload，同步反查和排名直接在浏览器中使用原函数。
  await page.exposeFunction('readMap', name => services.parseMapFile(info.outputPath(name)))
  await page.addInitScript({ content: `
    window.services = {
      isPluginHost: () => true,
      onPluginEnter(enter) {
        window.openMap = path => enter({ code: 'map-analyzer', type: 'files', payload: [{ path }] })
        enter({ code: 'map-analyzer' })
      },
      onPluginOut() {},
      showOpenDialog: () => window.paths,
      parseMapFile: path => window.readMap(path),
      findSymbolByAddress: ${findSymbolByAddress},
      getTopSymbols: ${getTopSymbols},
    }
  ` })
  await page.goto('/')
})

test('选择和取消文件，解析中禁止重复选择，读取失败后重新打开', async ({ page }) => {
  const path = page.getByPlaceholder('请选择一个 .map 文件')
  await choose(page, null)
  await expect(path).toHaveValue('')
  await expect(page.getByText('点击上方按钮选择一个 .map 文件开始分析')).toBeVisible()
  await page.evaluate(() => {
    const parse = window.services.parseMapFile
    window.services.parseMapFile = async path => {
      window.services.parseMapFile = parse
      await new Promise(resolve => { window.finish = resolve })
      return parse(path)
    }
  })
  await choose(page, '固件.map')
  await expect(button(page, '解析中...')).toBeDisabled()
  await expect(page.getByText('正在解析 MAP 文件...')).toBeVisible()
  await page.evaluate(() => window.finish())
  await expect(page.locator('.summary-value').first()).toHaveText('Keil')
  await choose(page, null)
  await expect(path).toHaveValue('固件.map')
  await expect(page.getByText('共 4 个符号')).toBeVisible()
  await choose(page, 'missing.map')
  await expect(page.locator('.error-card')).toContainText(/解析失败.*ENOENT/s)
  await expect(page.locator('.summary-bar')).toHaveCount(0)
  await choose(page, 'gnu.map')
  await expect(page.locator('.summary-value').first()).toHaveText('GCC')
  await expect(page.locator('.error-card')).toHaveCount(0)
})

test('符号支持名称、段、类型和作用域筛选，按文本、地址和字节数双向排序', async ({ page }) => {
  await choose(page, '固件.map')
  const names = page.locator('.tab-content:visible tbody td:first-child')
  for (const [query, expected] of [
    ['  MAiN  ', ['main']], ['.INIT', ['setup']], ['变量', ['buffer', 'mode']],
    ['local', ['buffer']], ['missing', ['无匹配符号']],
  ]) {
    await search(page).fill(query)
    await expect(names).toHaveText(expected)
  }
  await search(page).clear()
  for (const [column, ascending, descending] of [
    ['名称', ['buffer', 'main', 'mode', 'setup'], ['setup', 'mode', 'main', 'buffer']],
    ['地址', ['main', 'setup', 'mode', 'buffer'], ['buffer', 'mode', 'setup', 'main']],
    ['大小', ['setup', 'mode', 'buffer', 'main'], ['main', 'buffer', 'mode', 'setup']],
    ['段', ['buffer', 'mode', 'setup', 'main'], ['main', 'setup', 'mode', 'buffer']],
    ['作用域', ['main', 'setup', 'mode', 'buffer'], ['buffer', 'main', 'setup', 'mode']],
  ]) {
    const header = page.locator('.tab-content:visible th').filter({ hasText: column })
    await header.click()
    await expect(names).toHaveText(ascending)
    await header.click()
    await expect(names).toHaveText(descending)
  }
  await page.locator('.tab-content:visible th').filter({ hasText: '类型' }).click()
  await expect(page.locator('.tab-content:visible tbody td:nth-child(5)')).toHaveText(['变量', '变量', '函数', '函数'])
})

test('模块统计和柱状图按实际 Code、RO、RW、ZI 展示', async ({ page }) => {
  await choose(page, '固件.map')
  await expect(page.locator('main .tabs button')).toHaveText([
    '符号列表', '模块统计', '内存布局图', '模块柱状图', '地址反查', '大符号', '死代码',
  ])
  await expect(page.locator('.summary-value')).toHaveText(['Keil', '360 B / 1.0 KB (35.2%)', '160 B / 512 B (31.3%)', '4', '3'])
  await button(page, '模块统计').click()
  await expect(page.locator('.tab-content:visible .card > div:last-child')).toHaveText([
    '264 B', '64 B', '32 B', '128 B', '360 B', '160 B',
  ])
  await expect(cells(page)).toHaveText([
    'init.o', '8 B', '0 B', '0 B', '0 B', '8 B', '8 B',
    'main.o', '256 B', '64 B', '32 B', '0 B', '352 B', '352 B',
    'io.o', '0 B', '0 B', '0 B', '128 B', '0 B', '128 B',
  ])
  await button(page, '模块柱状图').click()
  await expect(page.getByText('Flash 占用 Top 3 (Code + RO Data + RW Data)')).toBeVisible()
  await expect(page.locator('.bar-label')).toHaveText(['main.o', 'init.o', 'io.o'])
  await expect(page.locator('.bar-fill').first()).toHaveText('352 B')
  await expect(page.locator('.bar-value-outside')).toHaveText(['8 B', '0 B'])
  const widths = await page.locator('.bar-fill').evaluateAll(bars => bars.map(bar => parseFloat(bar.style.width)))
  expect(widths[0]).toBe(100)
  expect(widths[1]).toBeCloseTo(100 * 8 / 352)
  expect(widths[2]).toBe(0)
})

test('内存图的各段占比正确，缩窗和更换文件后重绘且总计文字完整', async ({ page }) => {
  await choose(page, '固件.map')
  // 记录真实 Canvas 调用的尺寸，避免依赖系统字体、主题色或整页截图。
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const { fillText, fillRect } = proto
    proto.fillText = function (text, x, y) {
      if (text === 'FLASH') this.canvas.layout = { totals: [], widths: [] }
      if (text.startsWith('总计: ')) {
        this.canvas.layout.totals.push({ text, right: x + this.measureText(text).width })
      }
      return fillText.apply(this, arguments)
    }
    proto.fillRect = function (x, y, width, height) {
      if (width >= 1) this.canvas.layout?.widths.push(width)
      return fillRect.apply(this, arguments)
    }
  })
  await button(page, '内存布局图').click()
  await expect(page.locator('.legend-item')).toHaveText(['Code (.text)', 'RO Data (.rodata)', 'RW Data (.data)', 'ZI Data (.bss)', '空闲 (Free)'])
  const canvas = page.locator('canvas')
  const visibleTotals = () => canvas.evaluate(c => {
    if (c.clientWidth > c.parentElement.clientWidth) return []
    return c.layout?.totals.filter(t => t.right <= c.clientWidth).map(t => t.text)
  })
  for (const width of [1280, 850]) {
    await page.setViewportSize({ width, height: 720 })
    await expect.poll(visibleTotals).toEqual(['总计: 1.0 KB', '总计: 512 B'])
    const widths = await canvas.evaluate(c => c.layout.widths)
    const flash = widths.slice(0, 4).reduce((a, b) => a + b)
    const ram = widths.slice(4).reduce((a, b) => a + b)
    expect(widths.slice(0, 4).map(w => Math.round(1024 * w / flash))).toEqual([264, 64, 32, 664])
    expect(widths.slice(4).map(w => Math.round(512 * w / ram))).toEqual([32, 128, 352])
  }
  await choose(page, 'iar.map')
  await expect.poll(visibleTotals).toEqual(['总计: 64.0 KB', '总计: 32.0 KB'])
})

test('地址反查校验输入、按 Thumb 实际地址定位，越界时提示降级匹配', async ({ page }) => {
  await choose(page, '固件.map')
  await button(page, '地址反查').click()
  for (const [input, message] of [
    ['', '请输入地址'], ['0x80ZZ', '无效的地址格式'], ["0x800'0100", '无效的地址格式'],
    ['20000000000000', '无效的地址格式'], ['080000FF', '未找到包含该地址的符号'],
  ]) {
    await address(page).fill(input)
    await button(page, '查询').click()
    await expect(page.locator('.error-card')).toHaveText(message)
    await expect(cells(page)).toHaveCount(0)
  }
  await address(page).fill(' 0X080001FF ')
  await address(page).press('Enter')
  await expect(cells(page)).toHaveText(['main', '0x08000100', '256', '0x000000FF', '.text'])
  await expect(page.getByText(/降级匹配/)).toHaveCount(0)
  await address(page).fill('08000208')
  await expect(cells(page)).toHaveCount(0)
  await button(page, '查询').click()
  await expect(cells(page)).toHaveText(['setup', '0x08000200', '8', '0x00000008', '.init'])
  await expect(page.getByText(/降级匹配/)).toBeVisible()
})

test('死代码按对象分组汇总，链接器总数多于可识别明细时给出提示', async ({ page }) => {
  await choose(page, '固件.map')
  await button(page, '死代码').click()
  const tab = page.locator('.tab-content:visible')
  await expect(tab.getByText('删除段数量').locator('..')).toContainText('4')
  await expect(tab.getByText('总字节数').locator('..')).toContainText('100 B')
  await expect(tab.getByText('以上为链接器汇总，当前文件中可识别 3 条明细。')).toBeVisible()
  await expect(cells(page)).toHaveText([
    /main\.o\s*合计: 64 B/, 'i.debug', '40 B', 'i.unused', '24 B', /io\.o\s*合计: 16 B/, 'i.reset', '16 B',
  ])
  await expect(cells(page).first()).toHaveAttribute('rowspan', '2')
  await choose(page, 'gnu.map')
  await expect(page.getByText('无删除段数据（仅支持 Keil 格式）')).toBeVisible()
})

test('宿主再次传入 IAR 文件时清除搜索和查询，支持分组地址，Flash 不含 RW', async ({ page }) => {
  await expect(button(page, '选择文件')).toBeVisible()
  await page.evaluate(() => window.openMap('固件.map'))
  await search(page).fill('main')
  await button(page, '地址反查').click()
  await address(page).fill('08000100')
  await button(page, '查询').click()
  await expect(cells(page).first()).toHaveText('main')
  await page.evaluate(() => window.openMap('iar.map'))
  await expect(page.locator('.summary-value')).toHaveText(['IAR', '1.3 KB / 64.0 KB (2.0%)', '512 B / 32.0 KB (1.6%)', '2', '1'])
  await expect(page.getByText(/总容量、空闲空间和占用比例为估算值/)).toBeVisible()
  await expect(address(page)).toHaveValue('')
  await expect(cells(page)).toHaveCount(0)
  await address(page).fill("0x800'008A")
  await address(page).press('Enter')
  await expect(cells(page)).toHaveText(['dma_start', '0x08000080', '512', '0x0000000A', '-'])
  await button(page, '符号列表').click()
  await expect(search(page)).toHaveValue('')
  await button(page, '模块统计').click()
  await expect(cells(page)).toHaveText(['dma.o', '1.0 KB', '256 B', '512 B', '0 B', '1.3 KB', '1.8 KB'])
  await button(page, '模块柱状图').click()
  await expect(page.getByText('Flash 占用 Top 1 (Code + RO Data)')).toBeVisible()
  await expect(page.locator('.bar-fill')).toHaveText('1.3 KB')
})

test('大符号合并 Flash 和 RAM 排名，跳过 GCC 未知长度并正确显示空文件', async ({ page }) => {
  await choose(page, '固件.map')
  await button(page, '大符号').click()
  await expect(cells(page)).toHaveText([
    '1', 'main', '0x08000101', '256', '.text', '2', 'buffer', '0x20000040', '128', '.bss',
    '3', 'mode', '0x20000000', '32', '.data', '4', 'setup', '0x08000201', '8', '.init',
  ])
  await choose(page, 'gnu.map')
  await expect(page.getByText(/仅统计已标明大小/)).toBeVisible()
  await expect(cells(page)).toHaveText(['1', 'run', '0x08000010', '48', '.text'])
  await button(page, '符号列表').click()
  await expect(cells(page)).toHaveText([
    'start', '0x08000000', '—', '.text', '函数', 'Global',
    'run', '0x08000010', '48', '.text', '函数', 'Global',
  ])
  await choose(page, 'empty.map')
  await expect(page.locator('.summary-value')).toHaveText(['GCC', '0 B / 0 B (-)', '0 B / 0 B (-)', '0', '0'])
  for (const [tab, message] of [['大符号', '无已知大小的符号'], ['模块统计', '无模块数据'], ['模块柱状图', '无模块数据']]) {
    await button(page, tab).click()
    await expect(page.locator('.tab-content:visible').getByText(message)).toBeVisible()
  }
})

test('模块和大符号各取前 20 项，只有 BSS 的模块显示为零 Flash 占用', async ({ page }, info) => {
  const sizes = Array.from({ length: 22 }, (_, i) => i + 1)
  writeFileSync(info.outputPath('top.map'), [
    'ARM Linker', 'Global Symbols',
    ...sizes.map(n => `fn${n}  0x${(0x08000000 + 32 * n).toString(16)}  Code  ${n}  mod${n}.o(.text)`),
    'Image component sizes', 'Code (inc. data) RO Data RW Data ZI Data Debug Object Name',
    ...sizes.map(n => `${n}  0  0  0  0  0  mod${n}.o`),
  ].join('\n'))
  await choose(page, 'top.map')
  await expect(page.getByText('共 22 个符号')).toBeVisible()
  await button(page, '大符号').click()
  const ranked = sizes.slice(2).reverse()
  await expect(page.locator('.tab-content:visible tbody td:nth-child(2)')).toHaveText(ranked.map(n => `fn${n}`))
  await button(page, '模块柱状图').click()
  await expect(page.locator('.bar-label')).toHaveText(ranked.map(n => `mod${n}.o`))
  writeFileSync(info.outputPath('bss.map'), `Linker script and memory map
.bss  0x20000000 0x40
 .bss.dma 0x20000000 0x40 io.o`)
  await choose(page, 'bss.map')
  await expect(page.locator('.bar-label')).toHaveText('io.o')
  await expect(page.locator('.bar-value-outside')).toHaveText('0 B')
  await expect(page.locator('.bar-fill')).toHaveCSS('width', '0px')
})
