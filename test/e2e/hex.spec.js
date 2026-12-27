import { test, expect } from '@playwright/test'

const sparse = ':01000000AA55\n:01000200CC31\n:00000001FF'
const middle = ':01000100BB43\n:00000001FF'

async function openHex(page, files, paths = Object.keys(files), entryPath) {
  await page.addInitScript(({ files, paths, entryPath }) => {
    localStorage.setItem('emtools-active-tool', 'hex-tool')
    const io = window.io = { files, paths, dialogs: 0, writes: [] }
    window.services = {
      isPluginHost: () => !!entryPath,
      onPluginEnter(callback) {
        io.enter = path => callback({ code: 'hex-tool', type: 'files', payload: [{ path }] })
        io.enter(entryPath)
      },
      onPluginOut() {},
      showOpenDialog: () => io.paths,
      readFileBuffer(path) {
        const data = io.files[path]
        if (!data) throw new Error('ENOENT')
        return typeof data === 'string' ? new TextEncoder().encode(data) : Uint8Array.from(data)
      },
      showSaveDialog({ defaultPath }) {
        io.dialogs++
        return io.cancel ? null : io.savePath || 'copy-' + defaultPath
      },
      writeFile(path, data) {
        if (io.readOnly) throw new Error('EACCES')
        io.writes.push({ path, data: typeof data === 'string' ? data : [...data] })
      },
    }
  }, { files, paths, entryPath })
  await page.goto('/')
}

test('固件入口首次打开和再次唤起均进入编辑器，按另存扩展名转换', async ({ page }) => {
  const files = { '固件.ihx': sparse, 'boot.mot': 'S1040000AA51\nS9031234B6' }
  await openHex(page, files, [], '固件.ihx')
  const path = page.getByPlaceholder('请选择固件文件')
  await expect(path).toHaveValue('固件.ihx')
  await page.evaluate(() => { window.io.savePath = '固件.bin' })
  await page.getByText('另存为').click()
  await page.getByText('文件工具').click()
  await page.evaluate(() => {
    window.io.savePath = 'boot.hex'
    window.io.enter('boot.mot')
  })
  await expect(path).toHaveValue('boot.mot')
  await page.getByText('另存为').click()
  expect(await page.evaluate(() => window.io.writes)).toEqual([
    { path: '固件.bin', data: [0xaa, 0, 0xcc] },
    { path: 'boot.hex', data: ':020000040000FA\n:01000000AA55\n:0400000500001234B1\n:00000001FF' },
  ])
})

test('ASCII 搜索与绝对地址跳转对准非零基址，键盘翻页后能回到起点', async ({ page }) => {
  const source = ':020000040800F2\n:0100000041BE\n:0210000041426B\n:00000001FF'
  await openHex(page, { 'app.hex': source })
  await page.getByText('打开文件').click()
  const viewer = page.locator('.hex-container')
  const scroll = () => viewer.evaluate(el => el.scrollTop)
  const search = page.getByPlaceholder('搜索: FF 00 ?? 或 ASCII')
  await page.locator('.hex-tool select').selectOption('ascii')
  await search.fill('AB')
  await page.getByRole('button', { name: '搜索' }).click()
  await expect(page.getByText('1/1', { exact: true })).toBeVisible()
  const end = await scroll()
  expect(end).toBeGreaterThan(4000)
  const jump = page.getByPlaceholder('0x...', { exact: true })
  for (const value of ['0x1000', '0x8001002', 'invalid']) {
    await jump.fill(value)
    await jump.press('Enter')
    expect(await scroll()).toBe(end)
  }
  await jump.fill('0x08000000')
  await page.getByRole('button', { name: '跳转' }).click()
  expect(await scroll()).toBe(0)
  await viewer.press('PageDown')
  await viewer.press('PageDown')
  expect(await scroll()).toBeGreaterThan(0)
  await viewer.press('PageUp')
  await viewer.press('PageUp')
  expect(await scroll()).toBe(0)
  await jump.fill('0x08001000')
  await jump.press('Enter')
  expect(await scroll()).toBe(end)
  await search.fill('BA')
  await search.press('Enter')
  await expect(page.getByRole('button', { name: '>', exact: true })).toBeDisabled()
})

test('取消和非法输入保留原字节，失焦提交后清除旧匹配，写入失败可重试', async ({ page }) => {
  await openHex(page, { 'app.bin': [0x41, 0x42] })
  await page.getByText('打开文件').click()
  const search = page.getByPlaceholder('搜索: FF 00 ?? 或 ASCII')
  await search.fill('42')
  await search.press('Enter')
  const match = page.getByText('1/1', { exact: true })
  const editor = page.locator('.hex-edit-input')
  const canvas = page.locator('.hex-container canvas')
  for (const [value, key] of [['EE', 'Escape'], ['G0', 'Enter']]) {
    await canvas.dblclick({ position: { x: 96, y: 32 } })
    await expect(editor).toHaveValue('41')
    await editor.fill(value)
    await editor.press(key)
    await expect(match).toBeVisible()
  }
  await canvas.dblclick({ position: { x: 120, y: 32 } })
  await editor.fill('f')
  await editor.blur()
  await expect(match).toHaveCount(0)
  await page.evaluate(() => { window.io.readOnly = true })
  const save = page.getByText('另存为')
  await save.click()
  await expect(page.getByRole('alert')).toContainText('保存失败（EACCES）')
  await page.evaluate(() => { window.io.readOnly = false })
  await save.click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await page.evaluate(() => window.io.writes)).toEqual([{ path: 'copy-app.bin', data: [0x41, 0x0f] }])
})

test('地址合并按有效区间预览，重读出现新冲突时暂停并更新预览', async ({ page }) => {
  await openHex(page, { 'a.hex': sparse, 'b.hex': middle })
  await page.getByText('文件合并', { exact: true }).click()
  await page.getByText('添加文件').click()
  await expect(page.getByText('没有地址重叠')).toBeVisible()
  await expect(page.locator('.merge-file-track-block')).toHaveCount(3)
  await expect(page.locator('.merge-track-title-file')).toHaveCount(2)
  const merge = page.getByText('合并并保存', { exact: true })
  const base = page.locator('.merge-addr-input').first()
  await base.fill('0x0800G000')
  await expect(merge).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('地址')
  await base.fill('')
  await page.evaluate(() => { window.io.files['a.hex'] = ':03000000AADDCCAA\n:00000001FF' })
  await merge.click()
  await expect(page.getByRole('alert')).toContainText('暂停合并')
  await expect(page.locator('.merge-conflict-item')).toContainText('0x1 - 0x1')
  expect(await page.evaluate(() => window.io.dialogs)).toBe(0)
  await merge.click()
  expect(await page.evaluate(() => window.io.writes)).toEqual([
    { path: 'copy-merged.bin', data: [0xaa, 0xbb, 0xcc] },
  ])
})

test('合并总览能定位冲突、文件和空隙，适应全部后显示完整地址范围', async ({ page }) => {
  await openHex(page, { 'boot.bin': [1, 2], 'app.bin': [0xaa] })
  await page.getByText('文件合并', { exact: true }).click()
  await page.getByText('添加文件').click()
  const map = page.getByRole('img', { name: '文件合并总览' })
  const conflict = map.locator('.merge-conflict-block')
  await conflict.hover()
  await expect(page.locator('.merge-tooltip')).toContainText('boot.bin、app.bin')
  await conflict.click()
  await expect(page.locator('.merge-conflict-item.selected')).toContainText('0x0 - 0x0')
  await page.locator('.merge-addr-input').last().fill('0x100')
  await expect(page.locator('.merge-stats')).toContainText('空隙 254 B')
  const right = map.locator('.merge-hit-area').last()
  await right.hover()
  await expect(page.locator('.merge-tooltip')).toContainText('0x100 - 0x100')
  await right.click()
  await expect(page.locator('.merge-file-row.selected')).toContainText('app.bin')
  await expect(page.locator('.merge-track-title-file')).toHaveText('2. app.bin')
  await map.locator('.merge-gap-block').click()
  await expect(page.locator('.merge-track-title-file')).toHaveCount(0)
  await expect(page.locator('.merge-detail .merge-gap-block')).toHaveCount(1)
  await page.getByText('适应全部').click()
  await expect(page.locator('.merge-detail-title')).toContainText('0x0 - 0x100')
  await expect(page.locator('.merge-track-title-file')).toHaveText(['1. boot.bin', '2. app.bin'])
})

test('地址合并按指定值填充，导出 HEX 和 S19 的地址、数据与校验字节一致', async ({ page }) => {
  await openHex(page, { 'boot.bin': [1, 2], 'app.bin': [0xaa] })
  await page.getByText('文件合并', { exact: true }).click()
  await page.getByText('添加文件').click()
  const addresses = page.locator('.merge-addr-input')
  await addresses.first().fill('0x1000')
  await addresses.last().fill('0x1003')
  await page.locator('.merge-card .form-row input').fill('0x5A')
  await expect(page.locator('.merge-stats')).toContainText('空隙 1 B')
  await expect(page.locator('.merge-stats')).toContainText('输出 4 B')
  for (const format of ['hex', 's19']) {
    await page.locator('.merge-card select').last().selectOption(format)
    await page.getByText('合并并保存').click()
  }
  expect(await page.evaluate(() => window.io.writes)).toEqual([
    { path: 'copy-merged.hex', data: ':020000040000FA\n:0410000001025AAAE5\n:00000001FF' },
    { path: 'copy-merged.s19', data: 'S00600004844521B\nS107100001025AAAE1\nS9030000FC' },
  ])
})

test('顺序拼接忽略原始地址，拖动改变实际输出顺序，移除与清空会禁用保存', async ({ page }) => {
  await openHex(page, { 'boot.bin': [1, 2], 'app.hex': sparse })
  await page.getByText('文件合并', { exact: true }).click()
  await page.getByText('添加文件').click()
  await page.locator('.merge-card select').first().selectOption('concat')
  await expect(page.locator('.merge-addr-input').first()).toBeDisabled()
  await expect(page.locator('.merge-stats')).toContainText('输出 5 B')
  const rows = page.locator('.merge-file-row')
  await rows.last().locator('.merge-drag-handle').dragTo(rows.first())
  await expect(rows.locator('.merge-filename')).toHaveText(['app.hex', 'boot.bin'])
  const merge = page.getByText('合并并保存')
  await merge.click()
  expect(await page.evaluate(() => window.io.writes)).toEqual([
    { path: 'copy-merged.bin', data: [0xaa, 0, 0xcc, 1, 2] },
  ])
  await rows.first().getByTitle('移除').click()
  await expect(rows).toHaveCount(1)
  await expect(merge).toBeDisabled()
  await page.getByRole('button', { name: '清空', exact: true }).click()
  await expect(page.locator('.merge-empty')).toBeVisible()
  await expect(rows).toHaveCount(0)
})

test('合并去重并报告空文件，重读失败时不保存，写入失败后可恢复', async ({ page }) => {
  const files = { 'one.bin': [1], 'two.bin': [2], 'empty.bin': [] }
  await openHex(page, files, ['one.bin', 'empty.bin', 'one.bin', 'two.bin'])
  await page.getByText('文件合并', { exact: true }).click()
  await page.getByText('添加文件').click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('未添加 empty.bin（文件中没有固件数据）')
  await expect(page.locator('.merge-file-row')).toHaveCount(2)
  await page.locator('.merge-addr-input').last().fill('1')
  const merge = page.getByText('合并并保存')
  await page.evaluate(() => { delete window.io.files['two.bin'] })
  await merge.click()
  await expect(alert).toContainText('无法读取 two.bin（ENOENT）')
  expect(await page.evaluate(() => window.io.dialogs)).toBe(0)
  await page.evaluate(() => { window.io.files['two.bin'] = [3]; window.io.readOnly = true })
  await merge.click()
  await expect(alert).toContainText('合并失败（EACCES）')
  await page.evaluate(() => { window.io.readOnly = false })
  await merge.click()
  await expect(alert).toHaveCount(0)
  expect(await page.evaluate(() => window.io.writes)).toEqual([{ path: 'copy-merged.bin', data: [1, 3] }])
})

test('损坏记录拒绝打开，转换地址越界时不进入保存', async ({ page }) => {
  await openHex(page, { 'bad.hex': sparse.replace(':010002', '010002'), 'ok.bin': [1, 2] }, ['bad.hex'])
  await page.getByText('打开文件').click()
  await expect(page.getByRole('alert')).toContainText('line 2')
  await expect(page.getByText('另存为')).toBeDisabled()
  await page.evaluate(() => { window.io.paths = ['ok.bin'] })
  await page.getByText('文件工具').click()
  await page.getByRole('button', { name: '选择', exact: true }).first().click()
  for (const value of ['0x0800G000', '0xFFFFFFFF', '0x100000000', '-1']) {
    await page.getByPlaceholder('留空沿用原地址').fill(value)
    await page.getByText('转换并保存').click()
    await expect(page.getByRole('alert')).toContainText('地址')
  }
  expect(await page.evaluate(() => window.io.dialogs)).toBe(0)
})

test('编辑器原样另存时保留 HEX 和 S19 执行入口', async ({ page }) => {
  const hex = ':020000040800F2\n:01000000AA55\n:0400000508000123CB\n:00000001FF'
  const s19 = 'S30608000000AA47\nS70508000123CE'
  await openHex(page, { 'app.hex': hex, 'app.s19': s19 }, ['app.hex'])
  for (const path of ['app.hex', 'app.s19']) {
    await page.evaluate(path => { window.io.paths = [path] }, path)
    await page.getByText('打开文件').click()
    await page.getByText('另存为').click()
  }
  expect(await page.evaluate(() => window.io.writes)).toEqual([
    { path: 'copy-app.hex', data: hex },
    { path: 'copy-app.s19', data: 'S00600004844521B\n' + s19 },
  ])
})

test('切换侧栏、取消保存和取消替换保留编辑，重新打开时重置', async ({ page }) => {
  await openHex(page, { 'app.hex': sparse, 'other.bin': [1] }, ['app.hex'])
  const open = page.getByText('打开文件')
  const save = page.getByText('另存为')
  const path = page.getByPlaceholder('请选择固件文件')
  await open.click()
  for (const [x, value] of [[96, 'AF'], [120, '00']]) {
    await page.locator('.hex-container canvas').dblclick({ position: { x, y: 32 } })
    await page.locator('.hex-edit-input').fill(value)
    await page.locator('.hex-edit-input').press('Enter')
  }
  await page.locator('.nav-label').getByText('哈希计算', { exact: true }).click()
  await page.locator('.nav-label').getByText('Hex工具', { exact: true }).click()
  await expect(path).toHaveValue('app.hex')
  await page.evaluate(() => { window.io.cancel = true })
  await save.click()
  await page.evaluate(() => { window.io.paths = ['other.bin'] })
  page.once('dialog', dialog => dialog.dismiss())
  await open.click()
  await expect(path).toHaveValue('app.hex')
  await page.evaluate(() => { window.io.cancel = false })
  await save.click()
  expect(await page.evaluate(() => window.io.writes)).toEqual([{
    path: 'copy-app.hex', data: ':020000040000FA\n:01000000AF50\n:0100010000FE\n:01000200CC31\n:00000001FF',
  }])
  await open.click()
  await expect(path).toHaveValue('other.bin')
  await page.evaluate(() => { window.io.paths = ['app.hex'] })
  await open.click()
  await save.click()
  expect(await page.evaluate(() => window.io.writes.at(-1).data)).toBe(':020000040000FA\n' + sparse)
})

test('连续搜索单一结果时跳转到新位置，向前向后可循环', async ({ page }) => {
  const bytes = Array(8192).fill(0)
  bytes[16] = 0xaa
  bytes[6144] = 0xbb
  bytes[15] = bytes[6143] = 0xcc
  await openHex(page, { 'app.bin': bytes })
  await page.getByText('打开文件').click()
  const search = page.getByPlaceholder('搜索: FF 00 ?? 或 ASCII')
  const scroll = () => page.locator('.hex-container').evaluate(el => el.scrollTop)
  for (const pattern of ['AA', 'BB']) {
    await search.fill(pattern)
    await search.press('Enter')
    await expect(page.getByText('1/1', { exact: true })).toBeVisible()
    if (pattern === 'BB') expect(await scroll()).toBeGreaterThan(6000)
  }
  await search.fill('CC ?? 00')
  await search.press('Enter')
  await expect(page.getByText('1/2', { exact: true })).toBeVisible()
  expect(await scroll()).toBe(0)
  await page.getByRole('button', { name: '<', exact: true }).click()
  await expect(page.getByText('2/2', { exact: true })).toBeVisible()
  expect(await scroll()).toBeGreaterThan(6000)
  await page.getByRole('button', { name: '>', exact: true }).click()
  expect(await scroll()).toBe(0)
})

test('格式转换在 HEX 与 S19 保留地址空洞，BIN 补零并忽略禁用的基址', async ({ page }) => {
  await openHex(page, { 'app.hex': sparse, 'raw.bin': [0xaa, 0xbb] }, ['app.hex'])
  await page.getByText('文件工具').click()
  const card = page.locator('.filetool-card').filter({ hasText: '格式转换' })
  const save = card.getByText('转换并保存')
  const select = card.getByText('选择', { exact: true })
  const base = card.getByPlaceholder('留空沿用原地址')
  await expect(save).toBeDisabled()
  await select.click()
  await card.locator('select').selectOption('s19')
  await base.fill('0x1000')
  await save.click()
  await base.fill('ZZ')
  await card.locator('select').selectOption('bin')
  await expect(base).toBeDisabled()
  await save.click()
  await page.evaluate(() => { window.io.paths = ['raw.bin'] })
  await select.click()
  await card.locator('select').selectOption('hex')
  await expect(base).toHaveValue('')
  await save.click()
  expect(await page.evaluate(() => window.io.writes)).toEqual([
    { path: 'copy-output.s19', data: 'S00600004844521B\nS1041000AA41\nS1041002CC1D\nS9030000FC' },
    { path: 'copy-output.bin', data: [0xaa, 0, 0xcc] },
    { path: 'copy-output.hex', data: ':020000040000FA\n:02000000AABB99\n:00000001FF' },
  ])
})

test('切片预览显示包含末字节的范围，指定长度后以长度为准并重读数据', async ({ page }) => {
  await openHex(page, { 'src.bin': [0, 1, 2, 3, 4] })
  await page.getByText('文件工具').click()
  const card = page.locator('.filetool-card').filter({ hasText: '文件切片' })
  await card.getByRole('button', { name: '选择' }).click()
  const fields = card.locator('.filetool-inline input')
  await expect(fields.nth(1)).toHaveValue('0x5')
  await fields.first().fill('0x1')
  await fields.nth(1).fill('4')
  await expect(card).toContainText('0x1 - 0x3')
  await card.getByText('切片保存').click()
  await card.getByPlaceholder('可选').fill('2')
  await expect(card).toContainText('0x1 - 0x2')
  await expect(card).toContainText('输出 2 B')
  await expect(card).toContainText('丢弃 3 B')
  await page.evaluate(() => { window.io.files['src.bin'] = [0, 0xaa, 0xbb, 3, 4] })
  await card.getByText('切片保存').click()
  expect(await page.evaluate(() => window.io.writes)).toEqual([
    { path: 'copy-slice.bin', data: [1, 2, 3] },
    { path: 'copy-slice.bin', data: [0xaa, 0xbb] },
  ])
})

test('文件填充在头部、尾部、对齐和截断时保存与预览一致的字节', async ({ page }) => {
  await openHex(page, { 'src.bin': [1, 2, 3] })
  await page.getByText('文件工具').click()
  const card = page.locator('.filetool-card').filter({ hasText: '文件填充' })
  await card.getByRole('button', { name: '选择' }).click()
  const fields = card.locator('.filetool-inline input')
  await fields.last().fill('0xAA')
  for (const [mode, size, summary, data] of [
    ['tail', '0x5', '填充 2 B', [1, 2, 3, 0xaa, 0xaa]],
    ['head', '5', '填充 2 B', [0xaa, 0xaa, 1, 2, 3]],
    ['align', '2', '填充 1 B', [1, 2, 3, 0xaa]],
    ['head', '2', '截断 1 B', [2, 3]],
  ]) {
    await card.locator('select').selectOption(mode)
    await fields.first().fill(size)
    await expect(card).toContainText(summary)
    await expect(card).toContainText(`目标 ${data.length} B`)
    await card.getByText('填充保存').click()
    expect(await page.evaluate(() => window.io.writes.at(-1))).toEqual({ path: 'copy-filled.bin', data })
  }
})

for (const action of ['切片', '填充']) {
  test(`${action}时显示重读和写入错误，取消后没有多余写入`, async ({ page }) => {
    await openHex(page, { 'src.bin': [0xaa] })
    await page.getByText('文件工具').click()
    const card = page.locator('.filetool-card').filter({ hasText: '文件' + action })
    await card.getByRole('button', { name: '选择' }).click()
    const save = card.getByText(action + '保存')
    await page.evaluate(() => { delete window.io.files['src.bin'] })
    await save.click()
    await expect(page.getByRole('alert')).toContainText(action + '失败（ENOENT）')
    expect(await page.evaluate(() => window.io.dialogs)).toBe(0)
    await page.evaluate(() => { window.io.files['src.bin'] = [0xaa]; window.io.readOnly = true })
    await save.click()
    await expect(page.getByRole('alert')).toContainText(action + '失败（EACCES）')
    await page.evaluate(() => { window.io.readOnly = false; window.io.cancel = true })
    await save.click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(await page.evaluate(() => window.io.writes)).toEqual([])
  })
}
