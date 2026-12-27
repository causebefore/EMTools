import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, webcrypto } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CRC_PRESETS, crcCompute, crcGenerateCCode } from '../src/utils/crc.js'
import { HASH_ALGOS, hashText, hashTextSync, hashBytes, hexToBytes, base64ToBytes, MAX_HEX_INPUT_CHARS } from '../src/utils/hash.js'

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'emtools-checks-'))
  t.after(() => rmSync(dir, { recursive: true }))
  return dir
}

test('四种哈希的 UTF-8 文本、字节切片、Hex、Base64 与文件流结果一致', async t => {
  globalThis.crypto ??= webcrypto
  globalThis.window = {}
  await import('../public/preload/services.js')
  const file = join(tempDir(t), 'sample.bin')
  const text = '测试abc😊'
  const bytes = new TextEncoder().encode('#' + text + '!').subarray(1, -1)
  writeFileSync(file, bytes)
  for (const { id } of HASH_ALGOS) {
    const name = id.toLowerCase().replace('-', '')
    const expected = createHash(name).update(text).digest('hex')
    assert.equal(await hashText(text, id), expected)
    assert.equal(await hashBytes(bytes, id), expected)
    assert.equal(await hashBytes(hexToBytes(Buffer.from(bytes).toString('hex')), id), expected)
    assert.equal(await hashBytes(base64ToBytes(Buffer.from(bytes).toString('base64')), id), expected)
    assert.equal(await window.services.getFileHash(file, name), expected)
  }
  assert.equal(hexToBytes('ABC'), null)
  assert.equal(base64ToBytes('%'), null)
})

test('同步 MD5、空字节序列和输入长度限制', async () => {
  assert.equal(hashTextSync('abc', 'md5'), createHash('md5').update('abc').digest('hex'))
  assert.equal(hashTextSync('abc', 'SHA-256'), null)
  assert.equal(await hashBytes(new Uint8Array(), 'md5'), createHash('md5').digest('hex'))
  assert.deepEqual(hexToBytes('0x00 FF'), Uint8Array.of(0, 255))
  assert.equal(hexToBytes('0x0G'), null)
  assert.equal(hexToBytes('00'.repeat(MAX_HEX_INPUT_CHARS / 2 + 1)), null)
})

const checkValues = {
  'CRC-8': 0xf4n, 'CRC-8/MAXIM': 0xa1n, 'CRC-16/MODBUS': 0x4b37n,
  'CRC-16/CCITT': 0x29b1n, 'CRC-16/XMODEM': 0x31c3n,
  'CRC-32': 0xcbf43926n, 'CRC-32/MPEG-2': 0x0376e6e7n,
}
const sample = new TextEncoder().encode('123456789')

test('所有 CRC 预设通过 123456789 标准向量', () => {
  for (const [name, params] of Object.entries(CRC_PRESETS)) {
    assert.equal(crcCompute(sample, params), checkValues[name], name)
  }
})

test('实编预设生成的 C 代码，逐项对照 JS 的空数据、标准向量和全部字节值', t => {
  const exe = join(tempDir(t), 'check')
  const names = Object.keys(CRC_PRESETS)
  const source = names.map(crcGenerateCCode)
  source.push('int main(void) {')
  const vectors = [new Uint8Array(), sample, Uint8Array.from({ length: 256 }, (_, i) => i)]
  for (const [i, bytes] of vectors.entries()) {
    source.push(`uint8_t data${i}[] = { ${bytes.join(',') || '0'} };`)
    for (const name of names) {
      const fn = name.replace(/[-/]/g, '_').toLowerCase() + '_calc'
      const expected = crcCompute(bytes, CRC_PRESETS[name])
      source.push(`if (${fn}(data${i}, ${bytes.length}) != ${expected}u) return ${i * names.length + names.indexOf(name) + 1};`)
    }
  }
  source.push('return 0;', '}')
  const compile = spawnSync('cc', ['-std=c11', '-Werror', '-x', 'c', '-', '-o', exe], { input: source.join('\n') })
  if (compile.error?.code === 'ENOENT') return t.skip('cc unavailable')
  assert.equal(compile.status, 0, compile.stderr.toString())
  assert.equal(spawnSync(exe).status, 0)
})
