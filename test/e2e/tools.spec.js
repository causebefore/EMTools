import { test, expect } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const openTool = (page, name) => page.locator('nav button').filter({ hasText: name }).click()

test('改变哈希输入或算法后清空结果，文件计算完成前不能切换文件', async ({ page }) => {
  await page.addInitScript(() => {
    window.services = {
      showOpenDialog: () => ['A.bin'],
      getFileHash: async (path, algo) => {
        if (algo === 'md5') await new Promise(resolve => { window.finishFirst = resolve })
        return path + '-' + algo
      },
    }
  })
  await page.goto('/')
  await openTool(page, '哈希计算')
  const card = page.locator('.hash-page .card').first()
  const text = card.locator('textarea')
  const result = card.locator('input[readonly]')
  await text.fill('abc')
  await button(page, '计算').click()
  await expect(result).toHaveValue(/^[0-9a-f]{64}$/)
  await card.locator('select').first().selectOption('md5')
  await expect(result).toHaveValue('')
  await expect(button(card, '复制')).toHaveCount(0)
  await button(page, '计算').click()
  await expect(result).toHaveValue(/^[0-9a-f]{32}$/)
  await text.fill('new')
  await expect(result).toHaveValue('')
  const file = button(page, '选择文件')
  await file.click()
  await expect(file).toBeDisabled()
  await page.evaluate(() => window.finishFirst())
  await expect(file).toBeEnabled()
  await expect(page.getByPlaceholder('选择文件...')).toHaveValue('A.bin')
  await expect(page.locator('tbody tr').first()).toContainText('A.bin-md5')
})

test('寄存器在原尺寸、窄窗和 64 位分行模式下按实际点击位翻转', async ({ page }) => {
  await page.goto('/')
  await openTool(page, '位域计算')
  const root = page.locator('.bitfield-page')
  await root.locator('select').last().selectOption({ label: 'GPIO控制寄存器' })
  await button(page, '加载').click()
  const canvas = root.locator('canvas')
  const value = root.locator('input')
  for (const width of [1280, 820]) {
    await page.setViewportSize({ width, height: 660 })
    for (const bits of [32, 64]) {
      await root.locator('select').first().selectOption(String(bits))
      await button(page, '清零').click()
      const [sx, sy] = await canvas.evaluate(c => [c.getBoundingClientRect().width / c.width, c.getBoundingClientRect().height / c.height])
      if (width === 820) expect(sx).toBeLessThan(1)
      for (const bit of bits === 64 ? [0, 31, 32, 63] : [0, 31]) {
        const position = { x: (23 + (31 - bit % 32) * 22) * sx, y: (35 + Math.floor((bits - 1 - bit) / 32) * 76) * sy }
        await canvas.click({ position })
        await expect(value).toHaveValue('0x' + (1n << BigInt(bit)).toString(16).toUpperCase().padStart(bits / 4, '0'))
        await button(page, '清零').click()
      }
    }
  }
})

test('Q 格式的边界、十六进制回读及非法位宽提示', async ({ page }) => {
  await page.goto('/')
  await button(page, 'Q格式').click()
  const card = page.locator('.data-converter .card')
  const widths = card.locator('input[type=number]')
  const outputs = card.locator('input[readonly]')
  await page.getByPlaceholder('384').fill('0x0180')
  await expect(outputs.last()).toHaveValue('1.5')
  await widths.first().fill('31')
  await widths.last().fill('31')
  await page.getByPlaceholder('1.5', { exact: true }).fill('2147483648')
  await expect(outputs.nth(1)).toHaveValue('0x3FFFFFFFFFFFFFFF')
  await expect(card).toContainText('饱和')
  await widths.first().fill('1.5')
  await expect(card.getByRole('alert')).toContainText('整数')
  await expect(outputs.first()).toHaveValue('')
})

test('浮点切换精度、BCD 非法输入、字节序与 ASCII 边界', async ({ page }) => {
  await page.goto('/')
  const values = page.locator('.data-converter input[readonly]')
  await button(page, '浮点数').click()
  await button(page, '转换').click()
  await expect(values.last()).toHaveValue('40490FD0')
  await page.locator('.data-converter select').selectOption('double')
  await expect(values.last()).toHaveValue('')
  await button(page, 'BCD码').click()
  await page.getByPlaceholder('0x59').fill('1G')
  await expect(values.first()).toHaveValue('无效BCD')
  await button(page, '字节序').click()
  await page.getByPlaceholder('12345678').fill('0xABC')
  await expect(page.locator('.data-converter td.mono').last()).toHaveText('BC0A')
  await button(page, '字符编码').click()
  await page.getByPlaceholder('Hello World').fill('A😀')
  await expect(button(page, '→ ASCII')).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('非 ASCII')
  await page.getByPlaceholder('0-127').fill('65abc')
  await button(page, '→ 字符').click()
  await expect(values.nth(5)).toHaveValue('无效输入')
})

test('时间戳切换单位保留原时刻和毫秒，不重置到当前时间', async ({ page }) => {
  await page.goto('/')
  await button(page, '时间戳').click()
  await button(page, '毫秒').click()
  await page.getByPlaceholder('毫秒', { exact: true }).fill('1234')
  const output = page.locator('.data-converter input[readonly]').first()
  await expect(output).toHaveValue('1970-01-01 08:00:01.234')
  await button(page, '秒').click()
  await expect(page.getByPlaceholder('秒', { exact: true })).toHaveValue('1.234')
  await expect(output).toHaveValue('1970-01-01 08:00:01.234')
  await button(page, '毫秒').click()
  await expect(page.getByPlaceholder('毫秒', { exact: true })).toHaveValue('1234')
})

test('字库文件入口保留 UTF-8 文本，拒绝错误编码和无法表示的索引', async ({ page }) => {
  await page.addInitScript(() => {
    window.services = {
      isPluginHost: () => true,
      onPluginEnter: cb => cb({ code: 'font-generator', type: 'files', payload: [{ path: 'chars.txt' }] }),
      onPluginOut: () => {},
      getPath: () => '/tmp',
      showOpenDialog: () => ['gbk.txt'],
      readFileBuffer: path => path === 'chars.txt' ? new TextEncoder().encode('固件字库') : Uint8Array.of(0xc4, 0xe3, 0xba, 0xc3),
    }
  })
  await page.goto('/')
  const text = page.getByPlaceholder('输入要生成字库的汉字...')
  await expect(text).toHaveValue('固件字库')
  await button(page, '从文件...').click()
  await expect(page.getByRole('alert')).toContainText('UTF-8')
  await expect(text).toHaveValue('固件字库')
  await text.fill('𠀀𠀁')
  await expect(button(page, '生成 C 头文件 (.h)')).toBeDisabled()
  await expect(button(page, '生成二进制 (.bin)')).toBeDisabled()
})

test('字库页面初始预览和渲染选项反映在指定目录的导出头文件中', async ({ page }) => {
  await page.addInitScript(() => {
    window.services = {
      showOpenDialog: ({ properties }) => properties.includes('openDirectory') ? ['/fonts'] : [],
      writeFile: (path, content) => { window.saved = { path, content } },
    }
  })
  await page.goto('/')
  await openTool(page, '字库')
  const sidebar = page.locator('.font-sidebar')
  await expect(sidebar.locator('.preview-info')).toContainText('U+4F60')
  const contained = await sidebar.evaluate(el => el.scrollWidth <= el.clientWidth)
  expect(contained).toBe(true)
  await sidebar.locator('select').nth(1).selectOption('列行')
  await sidebar.getByRole('checkbox').check()
  await sidebar.getByLabel('X偏移:').fill('2')
  await sidebar.getByLabel('Y偏移:').fill('-1')
  await sidebar.locator('.threshold-controls input[type=number]').fill('145')
  await button(page, '选择目录').click()
  await button(page, '生成 C 头文件 (.h)').click()
  const { path, content } = await page.evaluate(() => window.saved)
  expect(path).toBe('/fonts/font_chinese_16x16.h')
  expect(content).toContain('取模方式: 列行')
  expect(content).toContain('SimSun (粗体)')
  expect(content).toContain('X=2, Y=-1')
  expect(content).toContain('二值阈值: 145')
})

test('目录转换自动跳过误判为西文的样本，选定 GBK 后才写入正确的 UTF-8', async ({ page }) => {
  await page.addInitScript(() => {
    window.writes = []
    window.services = {
      showOpenDialog: () => ['/source'],
      readDir: () => ['/source/city.c'],
      readFileBuffer: () => Uint8Array.of(0xb1, 0xb1, 0xbe, 0xa9),
      detectEncoding: () => ({ encoding: 'windows-1252', confidence: 0.95 }),
      decodeText: (bytes, encoding) => new TextDecoder(encoding).decode(bytes),
      encodeText: text => new TextEncoder().encode(text),
      writeFile: (path, bytes, options) => {
        window.writes.push([path, new TextDecoder().decode(bytes), options.overwrite])
        return path
      },
    }
  })
  await page.goto('/')
  await openTool(page, '编码转换')
  await button(page, '选择目录').click()
  await button(page, '批量转换').click()
  await expect(page.locator('.encoding-page tbody')).toContainText('已跳过')
  expect(await page.evaluate(() => window.writes)).toEqual([])
  await page.locator('#batch-source').selectOption('gbk')
  await button(page, '批量转换').click()
  await expect(page.locator('.encoding-page tbody')).toContainText('已转换')
  expect(await page.evaluate(() => window.writes)).toEqual([['/source/city_utf8.c', '北京', false]])
})
