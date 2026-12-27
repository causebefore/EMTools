import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { services } from './preload.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const card = (page, name) => page.locator('.card').filter({ has: page.getByRole('heading', { name, exact: true }) })
const set = async (field, value) => {
  await field.fill(value)
  await field.blur()
}

async function openTool(page, info, code, files = {}, entry) {
  const dir = info.outputPath('files')
  mkdirSync(dir, { recursive: true })
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes)
  const file = path => {
    expect(dirname(resolve(path))).toBe(dir)
    return path
  }
  await page.exposeFunction('readBytes', path => [...services.readFileBuffer(file(path))])
  await page.exposeFunction('listFiles', () => services.readDir(dir, true))
  await page.exposeFunction('saveBytes', (path, data, opts) => services.writeFile(file(path), data, opts))
  await page.exposeFunction('encodeBytes', (text, enc) => [...services.encodeText(text, enc)])
  await page.exposeFunction('decodeBytes', (bytes, enc) => services.decodeText(bytes, enc))
  await page.exposeFunction('guess', bytes => services.detectEncoding(bytes))
  await page.exposeFunction('digestFile', (path, algo) => services.getFileHash(file(path), algo))
  await page.addInitScript(({ dir, code, selected, entry }) => {
    window.selected = selected
    window.utools = { copyText: value => { window.copied = value } }
    window.services = {
      isPluginHost: () => true,
      onPluginEnter: fn => {
        window.enter = fn
        fn(entry ? { code, type: 'files', payload: [{ path: entry }] } : { code })
      },
      onPluginOut: () => {},
      getPath: () => dir,
      showOpenDialog: ({ properties }) => properties.includes('openDirectory') ? [dir] : [window.selected],
      readDir: window.listFiles,
      readFileBuffer: async path => Uint8Array.from(await window.readBytes(path)),
      writeFile: (path, data, opts) => window.saveBytes(path, typeof data === 'string' ? data : [...data], opts),
      encodeText: async (text, enc) => Uint8Array.from(await window.encodeBytes(text, enc)),
      decodeText: (bytes, enc) => window.decodeBytes([...bytes], enc),
      detectEncoding: bytes => window.guess([...bytes]),
      getFileHash: window.digestFile,
    }
  }, {
    dir, code, entry: entry && join(dir, entry),
    selected: join(dir, Object.keys(files)[0] || 'missing'),
  })
  await page.goto('/')
  return dir
}

test('四种校验和在文本和文件上得到相同结果，非法字节清除旧值', async ({ page }, info) => {
  await openTool(page, info, 'crc-calculator', { 'data.bin': 'ABC' })
  const data = card(page, '数据输入')
  const file = card(page, '文件校验和')
  await data.locator('textarea').fill('41 0x42,43')
  for (const [algorithm, expected] of Object.entries({
    xor: '0x40', 'sum-low': '0xC6', 'twos-complement': '0x3A', fletcher16: '0x8BC6',
  })) {
    await page.getByRole('combobox').selectOption(algorithm)
    await expect(file.locator('input').last()).toHaveValue('')
    await button(data, '计算').click()
    const fields = data.locator('input')
    if (algorithm === 'fletcher16') {
      await expect(fields.nth(0)).toHaveValue('0xC6')
      await expect(fields.nth(1)).toHaveValue('0x8B')
      await expect(fields.nth(2)).toHaveValue(expected)
    } else {
      await expect(fields.first()).toHaveValue(expected)
      await expect(fields.last()).toHaveValue(String(Number(expected)))
    }
    await button(file, '选择文件').click()
    await expect(file.locator('input').last()).toHaveValue(expected)
    await expect(file.locator('input').nth(1)).toHaveValue('3 B')
  }
  await data.locator('textarea').fill('01 zz')
  await button(data, '计算').click()
  await expect(data.getByRole('alert')).toContainText('第 2 个字节')
  await expect(data.locator('input').last()).toHaveValue('')
})

test('CRC 自定义位宽、多项式、初值、反转、异或及参数错误恢复', async ({ page }, info) => {
  await openTool(page, info, 'crc-calculator')
  await button(page, 'CRC 计算').click()
  const params = card(page, 'CRC 参数')
  const data = card(page, '数据输入')
  const fields = params.getByRole('textbox')
  const hex = data.locator('input').first()
  await data.locator('textarea').fill('31 32 33 34 35 36 37 38 39')
  await button(data, '计算 CRC').click()
  await expect(hex).toHaveValue('0xCBF43926')
  await expect(data.locator('input').nth(1)).toHaveValue('3421780262')
  await expect(data.locator('input').last()).toHaveValue((0xcbf43926).toString(2))
  await params.getByRole('combobox').last().selectOption('8')
  await expect(data.getByRole('alert')).toContainText('8 位')
  await set(fields.nth(0), '0x31')
  await set(fields.nth(1), '0')
  await set(fields.nth(2), '00')
  await expect(hex).toHaveValue('0xA1')
  for (const input of await params.getByRole('checkbox').all()) await input.uncheck()
  await set(fields.nth(0), '07')
  await expect(hex).toHaveValue('0xF4')
  await set(fields.nth(2), 'FF')
  await expect(hex).toHaveValue('0x0B')
  await data.locator('textarea').fill('xx')
  await expect(hex).toHaveValue('')
  await button(data, '计算 CRC').click()
  await expect(data.getByRole('alert')).toContainText('第 1 个字节')
})

test('文件 CRC 按字节选区计算，切换预设联动代码和复制，越界与缺失文件可见', async ({ page }, info) => {
  const dir = await openTool(page, info, 'crc-calculator', { 'sample.bin': 'x123456789!' })
  await button(page, 'CRC 计算').click()
  const file = card(page, '文件 CRC 计算')
  const result = file.locator('input').last()
  await button(file, '选择文件').click()
  await set(page.locator('#crc-offset'), '0x1')
  await set(page.locator('#crc-length'), '9')
  await expect(result).toHaveValue('0xCBF43926')
  await page.getByRole('combobox').first().selectOption('CRC-16/MODBUS')
  await expect(result).toHaveValue('0x4B37')
  await button(page, '代码生成').click()
  const code = page.locator('.crc-page textarea')
  await expect(code).toHaveValue(/crc_16_modbus_calc/)
  await page.getByRole('combobox').selectOption('CRC-8')
  await expect(code).toHaveValue(/crc_8_table\[256\]/)
  await button(page, '复制代码').click()
  expect(await page.evaluate(() => window.copied)).toBe(await code.inputValue())
  await button(page, 'CRC 计算').click()
  await set(page.locator('#crc-length'), '11')
  await expect(file.getByRole('alert')).toContainText('超出')
  await expect(result).toHaveValue('')
  await page.evaluate(path => { window.selected = path }, join(dir, 'missing.bin'))
  await button(file, '选择文件').click()
  await expect(file.getByRole('alert')).toContainText('ENOENT')
  await expect(file.getByPlaceholder('选择文件...')).toHaveValue('')
})

test('文本、GBK、Hex 和 Base64 对照相同字节的哈希，格式错误不能复制', async ({ page }, info) => {
  await openTool(page, info, 'hash-calculator')
  const textCard = card(page, '文本哈希')
  const input = textCard.locator('textarea')
  const selects = textCard.getByRole('combobox')
  const output = textCard.locator('input[readonly]')
  const compute = button(textCard, '计算')
  const expected = createHash('sha256').update(Buffer.from('d6d0cec4', 'hex')).digest('hex')
  await input.fill('中文')
  await selects.nth(2).selectOption('gbk')
  await compute.click()
  await expect(output).toHaveValue(expected)
  await selects.nth(2).selectOption('utf8')
  await expect(output).toHaveValue('')
  await compute.click()
  await expect(output).toHaveValue(createHash('sha256').update('中文').digest('hex'))
  for (const [format, sample, bad] of [['hex', '0xD6 D0 CE C4', 'AB0'], ['base64', '1tDOxA==', '%']]) {
    await selects.nth(1).selectOption(format)
    await expect(selects).toHaveCount(2)
    await expect(output).toHaveValue('')
    await input.fill(sample)
    await compute.click()
    await expect(output).toHaveValue(expected)
    await input.fill(bad)
    await compute.click()
    await expect(textCard.getByRole('alert')).toContainText('无效')
    await expect(button(textCard, '复制')).toHaveCount(0)
  }
})

test('同一文件四行摘要使用预加载层文件流，失败后旧值和复制入口一起消失', async ({ page }, info) => {
  const bytes = Buffer.from([0, 127, 128, 255])
  const dir = await openTool(page, info, 'hash-calculator', { 'firmware.bin': bytes })
  await button(page, '选择文件').click()
  const rows = page.locator('.hash-page tbody tr')
  await expect(rows).toHaveCount(4)
  for (const algo of ['MD5', 'SHA-1', 'SHA-256', 'SHA-512']) {
    const row = rows.filter({ hasText: algo })
    const expected = createHash(algo.toLowerCase().replace('-', '')).update(bytes).digest('hex')
    await expect(row.locator('.mono')).toHaveText(expected)
    await button(row, '复制').click()
    expect(await page.evaluate(() => window.copied)).toBe(expected)
  }
  await page.evaluate(path => { window.selected = path }, join(dir, 'missing.bin'))
  await button(page, '选择文件').click()
  await expect(rows.locator('.mono')).toHaveText(['N/A', 'N/A', 'N/A', 'N/A'])
  await expect(rows.locator('button')).toHaveCount(0)
})

test('编码页文本转换输出正确字节，不可表示字符触发源或目标提示', async ({ page }, info) => {
  await openTool(page, info, 'encoding-converter')
  const text = card(page, '文本编解码')
  const input = text.locator('textarea').first()
  const output = text.locator('textarea').last()
  const selectors = text.getByRole('combobox')
  await input.fill('中文')
  for (const [encoding, hex] of Object.entries({
    utf8: 'E4 B8 AD E6 96 87', gbk: 'D6 D0 CE C4', gb2312: 'D6 D0 CE C4',
    gb18030: 'D6 D0 CE C4', utf16le: '2D 4E 87 65', utf16be: '4E 2D 65 87',
  })) {
    await selectors.last().selectOption(encoding)
    await button(text, '转换').click()
    await expect(output).toHaveValue('中文')
    await expect(text.locator('input[readonly]')).toHaveValue(hex)
  }
  await selectors.last().selectOption('latin1')
  await button(text, '转换').click()
  await expect(text.getByRole('alert')).toContainText('目标编码')
  await selectors.first().selectOption('ascii')
  await button(text, '转换').click()
  await expect(text.getByRole('alert')).toContainText('源编码')
  await expect(output).toHaveValue('')
  await expect(text.locator('input[readonly]')).toHaveCount(0)
  await input.fill('A')
  await button(text, '转换').click()
  await expect(output).toHaveValue('A')
  await expect(text.getByRole('alert')).toHaveCount(0)
})

test('文件唤起自动预览、手选 GBK 后另存两种编码，重入不覆盖已有输出', async ({ page }, info) => {
  const gbk = Buffer.from('b1b1bea9', 'hex')
  const dir = await openTool(page, info, 'encoding-converter', {
    'city.c': gbk, 'hello.txt': '中文测试',
  }, 'hello.txt')
  const file = card(page, '文件编码检测')
  const preview = file.locator('textarea')
  const encoding = file.getByRole('combobox')
  await expect(preview).toHaveValue('中文测试')
  await expect(file).toContainText(/UTF-8/i)
  await button(file, '选择文件').click()
  await expect(file.getByPlaceholder('选择文件...')).toHaveValue(join(dir, 'city.c'))
  await encoding.first().selectOption('gbk')
  await expect(preview).toHaveValue('北京')
  for (const enc of ['utf8', 'utf16le']) {
    await encoding.last().selectOption(enc)
    await button(file, '转换并保存').click()
    const target = join(dir, 'city_' + enc + '.c')
    await expect(file.getByRole('status')).toContainText(target)
    expect(readFileSync(target)).toEqual(Buffer.from('北京', enc))
  }
  writeFileSync(join(dir, 'city_utf16le.c'), 'edited')
  await button(file, '转换并保存').click()
  await expect(file.getByRole('status')).toContainText('未覆盖')
  expect(readFileSync(join(dir, 'city_utf16le.c'), 'utf8')).toBe('edited')
  expect(readFileSync(join(dir, 'city.c'))).toEqual(gbk)
  await page.evaluate(path => window.enter({ code: 'encoding-converter', type: 'files', payload: [{ path }] }), join(dir, 'hello.txt'))
  await expect(encoding.first()).toHaveValue('')
  await expect(preview).toHaveValue('中文测试')
})

test('批量转码保留源文件和已有结果，只统计实际写入的文件', async ({ page }, info) => {
  const gbk = Buffer.from('d6d0cec4', 'hex')
  const dir = await openTool(page, info, 'encoding-converter', {
    'new.c': gbk, 'old.h': gbk, 'old_utf8.h': 'edited', 'keep.py': '中文', 'skip.bin': gbk,
  })
  await button(page, '选择目录').click()
  await page.locator('#batch-source').selectOption('gbk')
  await button(page, '批量转换').click()
  await expect(page.getByText('完成: 已转换 1 个，跳过 2 个，失败 0 个')).toBeVisible()
  expect(readFileSync(join(dir, 'new_utf8.c'), 'utf8')).toBe('中文')
  await button(page, '批量转换').click()
  await expect(page.getByText('完成: 已转换 0 个，跳过 3 个，失败 0 个')).toBeVisible()
  expect(readFileSync(join(dir, 'new.c'))).toEqual(gbk)
  expect(readFileSync(join(dir, 'old_utf8.h'), 'utf8')).toBe('edited')
  expect(readdirSync(dir).sort()).toEqual(['keep.py', 'new.c', 'new_utf8.c', 'old.h', 'old_utf8.h', 'skip.bin'])
})

test('内置字符集加载、追加和清空，二进制导出生成有序小端索引、点阵和说明', async ({ page }, info) => {
  const dir = await openTool(page, info, 'font-generator')
  const text = page.getByPlaceholder('输入要生成字库的汉字...')
  const sets = card(page, '输入字符').getByRole('combobox')
  await sets.selectOption('数字中文')
  await button(page, '加载').click()
  await expect(text).toHaveValue(/^零一二三/)
  await sets.selectOption('时间日期')
  await button(page, '追加').click()
  await expect(text).toHaveValue(/零一二三.*年月日/)
  await button(page, '清空').click()
  await expect(text).toHaveValue('')
  await text.fill('B A B')
  await button(page, '12×12').click()
  await button(page, '生成二进制 (.bin)').click()
  await expect(page.getByText(/✓ 信息:/)).toBeVisible()
  const base = join(dir, 'font_chinese_12x12')
  expect(readFileSync(base + '_index.bin')).toEqual(Buffer.from([65, 0, 66, 0]))
  const data = readFileSync(base + '_data.bin')
  expect(data.length).toBe(48)
  expect(data.subarray(0, 24)).not.toEqual(data.subarray(24))
  expect(readFileSync(base + '_info.txt', 'utf8')).toContain('字符列表:\nAB')
})

test('批处理遇到消失的文件继续转换其余文件，随后可重试', async ({ page }, info) => {
  const dir = await openTool(page, info, 'encoding-converter', { 'ok.c': Buffer.from('d6d0cec4', 'hex') })
  await page.evaluate(path => {
    window.services.readDir = async () => [path, ...await window.listFiles()]
  }, join(dir, 'gone.c'))
  await button(page, '选择目录').click()
  await page.locator('#batch-source').selectOption('gbk')
  await button(page, '批量转换').click()
  await expect(page.getByText('完成: 已转换 1 个，跳过 0 个，失败 1 个')).toBeVisible()
  await expect(page.locator('tr').filter({ hasText: 'gone.c' })).toContainText('ENOENT')
  expect(readFileSync(join(dir, 'ok_utf8.c'), 'utf8')).toBe('中文')
  await page.evaluate(() => { window.services.readDir = window.listFiles })
  await button(page, '批量转换').click()
  await expect(page.getByText('完成: 已转换 0 个，跳过 1 个，失败 0 个')).toBeVisible()
  await expect(page.getByText('ENOENT', { exact: false })).toHaveCount(0)
})

test('计算过程中切换算法，早先请求完成时不会显示错误的哈希', async ({ page }, info) => {
  await openTool(page, info, 'hash-calculator')
  await page.evaluate(() => {
    const encode = window.services.encodeText
    window.services.encodeText = (...args) => new Promise(resolve => {
      window.releaseEncoding = () => resolve(encode(...args))
    })
  })
  const text = card(page, '文本哈希')
  await text.locator('textarea').fill('中文')
  await text.getByRole('combobox').last().selectOption('gbk')
  await button(text, '计算').click()
  await expect(button(text, '计算中...')).toBeDisabled()
  await text.getByRole('combobox').first().selectOption('md5')
  await page.evaluate(() => window.releaseEncoding())
  await expect(button(text, '计算')).toBeEnabled()
  await expect(text.locator('input[readonly]')).toHaveValue('')
  await expect(button(text, '复制')).toHaveCount(0)
})
