import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

globalThis.window = {}
await import('../public/preload/services.js')
const { services } = window

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'emtools-preload-'))
  t.after(() => rmSync(dir, { recursive: true }))
  return dir
}

test('普通浏览器环境可初始化，缺失文件对话框时明确报错', () => {
  assert.equal(services.isPluginHost(), false)
  let entered = 0
  services.onPluginEnter(() => entered++)
  assert.equal(entered, 1)
  services.onPluginOut(() => assert.fail('不应触发退出事件'))
  assert.equal(services.getPath('downloads'), join(homedir(), 'Downloads'))
  assert.equal(services.getPath('home'), homedir())
  assert.equal(services.getPath('other'), homedir())
  assert.throws(() => services.showOpenDialog(), /showOpenDialog/)
  assert.throws(() => services.showSaveDialog(), /showSaveDialog/)
})

test('宿主回调透传原始动作，文件对话框处理单选、多选、保存和取消', t => {
  const host = window.utools = {
    onPluginEnter(fn) { this.enter = fn },
    onPluginOut(fn) { this.out = fn },
    getPath(name) { return '/host/' + name },
    showOpenDialog(opts) { this.options = opts; return this.selection },
    showSaveDialog(opts) { return opts.defaultPath ?? null },
  }
  t.after(() => { delete window.utools })
  const events = []
  const action = { code: 'hex-tool', type: 'files', payload: [{ path: '/data.bin' }] }
  assert.equal(services.isPluginHost(), true)
  services.onPluginEnter(value => events.push(value))
  services.onPluginOut(() => events.push('out'))
  host.enter(action)
  host.out()
  assert.deepEqual(events, [action, 'out'])
  assert.equal(services.getPath('downloads'), '/host/downloads')
  assert.equal(services.showOpenDialog(), null)
  host.selection = '/data.bin'
  assert.deepEqual(services.showOpenDialog(), ['/data.bin'])
  host.selection = ['/a.bin', '/b.hex']
  const options = { properties: ['openFile', 'multiSelections'] }
  assert.deepEqual(services.showOpenDialog(options), host.selection)
  assert.deepEqual(host.options, options)
  assert.equal(services.showSaveDialog({ defaultPath: 'out.hex' }), 'out.hex')
  assert.equal(services.showSaveDialog(), null)
})

test('实际目录读写覆盖中文路径、递归开关、同名保留与读写失败', async t => {
  const dir = workspace(t)
  const text = join(dir, '中文.txt')
  const bin = join(dir, '固件', 'app.bin')
  const data = Uint8Array.of(0, 0xff, 0x80)
  assert.equal(services.writeFile(text, '初始'), text)
  assert.equal(services.writeFile(bin, data), bin)
  assert.deepEqual(services.readDir(dir, false), [text])
  assert.deepEqual(services.readDir(dir).sort(), [bin, text].sort())
  assert.deepEqual(services.readFileBuffer(bin), data)
  assert.equal(services.writeFile(text, '不可覆盖', { overwrite: false }), null)
  assert.equal(services.readFile(text), '初始')
  services.writeFile(text, '已更新')
  assert.equal(services.readFile(text), '已更新')
  assert.throws(() => services.writeFile(dir, data), /EISDIR|EPERM|EACCES/)
  const missing = join(dir, 'missing.bin')
  assert.throws(() => services.readFileBuffer(missing), /ENOENT/)
  await assert.rejects(services.getFileHash(missing), /ENOENT/)
})

test('MAP 文件经过预加载层序列化后仍可按 Thumb 指令反查、排名及查看移除段', t => {
  const path = join(workspace(t), 'demo.map')
  const text = [
    'ARM Linker', 'Removing Unused input sections',
    'Removing demo.o(i.dead), (28 bytes).',
    'Global Symbols',
    'main  0x08000101   Thumb Code   256  demo.o(.text)',
    'buf   0x20000000   Data          16  demo.o(.data)',
  ].join('\n')
  services.writeFile(path, text)
  const result = JSON.parse(services.parseMapFile(path))
  assert.deepEqual(result.removedSummary, { count: 1, totalSize: 28 })
  assert.deepEqual(result.removedSections, services.parseRemovedSections(text).removedSections)
  const hit = services.findSymbolByAddress(result.symbols, 0x08000102)
  assert.equal(hit.name, 'main')
  assert.equal(hit.offset, 2)
  assert.deepEqual(services.getTopSymbols(result.symbols, 1).map(s => [s.name, s.rank]), [['main', 1]])
})
