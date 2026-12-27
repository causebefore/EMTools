import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { convertBatchFile, convertText, isBatchInput, saveConvertedText } from '../src/utils/encoding.js'

globalThis.window = {}
await import('../public/preload/services.js')
const { services } = window

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'emtools-encoding-'))
  t.after(() => rmSync(dir, { recursive: true }))
  return dir
}

test('text conversion preserves Chinese characters and returns the target bytes', async () => {
  assert.deepEqual(await convertText(services, '中文', 'gbk', 'utf8'), {
    text: '中文', hex: 'E4 B8 AD E6 96 87',
  })
  assert.deepEqual(await convertText(services, '中文', 'utf8', 'gbk'), {
    text: '中文', hex: 'D6 D0 CE C4',
  })
  await assert.rejects(convertText(services, '中文', 'utf8', 'ascii'), /目标编码/)
  await assert.rejects(convertText(services, '中文', 'ascii', 'utf8'), /源编码/)
})

test('repeated batch conversions leave source and edited outputs intact', async t => {
  const dir = tempDir(t)
  const source = join(dir, 'demo.c')
  const target = join(dir, 'demo_utf8.c')
  const text = '中文测试，用来验证编码转换。'
  const gbk = services.encodeText(text, 'gbk')
  writeFileSync(source, gbk)
  assert.equal((await convertBatchFile(services, source)).saved, target)
  assert.equal(readFileSync(target, 'utf8'), text)
  writeFileSync(target, 'edited')
  assert.equal((await convertBatchFile(services, source)).saved, null)
  assert.equal(readFileSync(target, 'utf8'), 'edited')
  assert.deepEqual(services.readFileBuffer(source), gbk)
  assert.deepEqual(services.readDir(dir, true).filter(isBatchInput), [source])
})

test('batch conversion skips ASCII, UTF-8 and previously generated files', async t => {
  const dir = tempDir(t)
  for (const text of ['int x;', '中文']) {
    const path = join(dir, 'hello.c')
    writeFileSync(path, text)
    assert.equal(await convertBatchFile(services, path), null)
  }
  assert.equal(isBatchInput('test_UTF8.H'), false)
  assert.equal(isBatchInput('image.png'), false)
  assert.deepEqual(readdirSync(dir), ['hello.c'])
})

test('single conversion appends the encoding without overwriting a previous result', async t => {
  const path = join(tempDir(t), 'README')
  const target = await saveConvertedText(services, path, '中文', 'utf16le')
  assert.equal(target, path + '_utf16le')
  assert.equal(await saveConvertedText(services, path, 'other', 'utf16le'), null)
  assert.equal(readFileSync(target, 'utf16le'), '中文')
})

test('短 GBK 源文件自动模式不写乱码，指定 GBK 后按原文转为 UTF-8', async t => {
  const dir = tempDir(t)
  for (const [index, text] of ['// 中文\r\n', '北京', 'const char *hello = "你好，世界！";'].entries()) {
    const path = join(dir, index + '.c')
    const bytes = services.encodeText(text, 'gbk')
    writeFileSync(path, bytes)
    const skipped = await convertBatchFile(services, path)
    assert.match(skipped.status, /已跳过/)
    assert.equal(readdirSync(dir).includes(index + '_utf8.c'), false)
    const result = await convertBatchFile(services, path, 'gbk')
    assert.equal(readFileSync(result.saved, 'utf8'), text)
    assert.deepEqual(services.readFileBuffer(path), bytes)
  }
})

test('指定 GBK 时跳过混合目录中的 ASCII、UTF-8 和损坏字节', async t => {
  const dir = tempDir(t)
  const path = join(dir, 'a.c')
  for (const text of ['hello', '中文']) {
    writeFileSync(path, text)
    assert.equal(await convertBatchFile(services, path, 'gbk'), null)
  }
  writeFileSync(path, Uint8Array.of(0x81))
  assert.match((await convertBatchFile(services, path, 'gbk')).status, /替换字符/)
  assert.deepEqual(readdirSync(dir), ['a.c'])
})
