import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { decodeFontText, generateBinary, generateBitmap, generateHeader } from '../src/utils/font_generator.js'

test('generated header uses a non-reserved guard and configurable storage attribute', () => {
  const bytesPerChar = 16 * Math.ceil(16 / 8)
  const fontData = {
    '你': new Array(bytesPerChar).fill(0x00),
  }

  const header = generateHeader(fontData, 16, {
    negative: true,
    scanMode: '逐列',
    lsbFirst: true,
  })

  assert.match(header, /#ifndef FONT_CN_16_H\n#define FONT_CN_16_H/)
  assert.doesNotMatch(header, /__FONT_CN_16_H__/)
  assert.match(header, /#ifndef FONT_CN_16_ATTR\n#define FONT_CN_16_ATTR\n#endif/)
  assert.match(header, /static const uint16_t font_cn_16_unicode\[\] FONT_CN_16_ATTR = \{/)
  assert.match(header, /static const uint8_t font_cn_16_data\[\]\[32\] FONT_CN_16_ATTR = \{/)
  assert.match(header, /#endif \/\* FONT_CN_16_H \*\//)
})

function mockCanvas(t, pixels) {
  const originalDocument = globalThis.document
  const calls = []
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })

  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas')
      return {
        width: 0,
        height: 0,
        getContext(type) {
          assert.equal(type, '2d')
          return {
            fillStyle: '',
            font: '',
            textAlign: '',
            textBaseline: '',
            fillRect() {},
            fillText(char, x, y) {
              calls.push({ char, x, y, font: this.font })
            },
            getImageData() {
              return { data: pixels }
            },
          }
        },
      }
    },
  }

  return calls
}

test('bitmap generation applies font, bold, offset, and threshold options', t => {
  const pixels = new Uint8ClampedArray(8 * 8 * 4).fill(100)
  const calls = mockCanvas(t, pixels)
  const defaultBitmap = generateBitmap('A', 8, { negative: true, scanMode: '逐行', lsbFirst: true })
  const tunedBitmap = generateBitmap('A', 8, {
    negative: true,
    scanMode: '逐行',
    lsbFirst: true,
    fontFamily: 'TestFont',
    bold: true,
    xOffset: 2,
    yOffset: -1,
    threshold: 80,
  })

  assert.deepEqual(defaultBitmap, new Array(8).fill(0x00))
  assert.deepEqual(tunedBitmap, new Array(8).fill(0xFF))
  assert.deepEqual(calls.at(-1), {
    char: 'A',
    x: 6,
    y: 3,
    font: 'bold 8px TestFont',
  })
})

test('asymmetric 16x16 pixels produce four distinct scan orders', t => {
  const pixels = new Uint8ClampedArray(16 * 16 * 4)
  for (const [x, y] of [[1, 3], [1, 8], [10, 3], [15, 15]]) {
    const start = (y * 16 + x) * 4
    pixels.fill(255, start, start + 4)
  }
  mockCanvas(t, pixels)
  const layouts = {
    逐列: { 2: 0x08, 3: 0x01, 20: 0x08, 31: 0x80 },
    逐行: { 6: 0x02, 7: 0x04, 16: 0x02, 31: 0x80 },
    行列: { 3: 0x02, 8: 0x02, 19: 0x04, 31: 0x80 },
    列行: { 1: 0x08, 10: 0x08, 17: 0x01, 31: 0x80 },
  }
  for (const [scanMode, bytes] of Object.entries(layouts)) {
    const expected = Object.assign(new Array(32).fill(0), bytes)
    assert.deepEqual(generateBitmap('A', 16, { scanMode }), expected, scanMode)
  }
})

test('12x12 inverted glyphs pad the last four bits with zeros in both bit orders', t => {
  mockCanvas(t, new Uint8ClampedArray(12 * 12 * 4))
  for (const [lsbFirst, tail] of [[true, 0x0f], [false, 0xf0]]) {
    const opts = { negative: false, lsbFirst }
    assert.deepEqual(generateBitmap('A', 12, { ...opts, scanMode: '逐行' }),
      Array(12).fill([0xff, tail]).flat())
    assert.deepEqual(generateBitmap('A', 12, { ...opts, scanMode: '列行' }),
      [...Array(12).fill(0xff), ...Array(12).fill(tail)])
  }
})

test('16-bit font exports reject non-BMP characters and lone surrogates', () => {
  for (const c of ['𠀀', '𠀁', '\uD840', '\uDC00']) {
    const data = { [c]: Array(8).fill(0) }
    assert.throws(() => generateHeader(data, 8, {}), /16 位/)
    assert.throws(() => generateBinary(data, 8), /16 位/)
  }
})

test('font files require valid UTF-8 and keep genuine replacement characters', () => {
  const valid = new TextEncoder().encode('\uFEFF你 好\r\n世界\t\uFFFD')
  assert.equal(decodeFontText(valid), '你好世界\uFFFD')
  const gbk = Uint8Array.of(0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7)
  assert.throws(() => decodeFontText(gbk), /UTF-8/)
  assert.throws(() => decodeFontText(Uint8Array.of(0xe4, 0xbd)), /UTF-8/)
})

test('C11 lookup matches little-endian BIN indices and glyphs including */', t => {
  const data = { 你: Array(8).fill(3), '/': Array(8).fill(2), '*': Array(8).fill(1) }
  const { buffer, chars } = generateBinary(data, 8)
  assert.deepEqual(chars, ['*', '/', '你'])
  assert.deepEqual([...buffer], [0x2a, 0, 0x2f, 0, 0x60, 0x4f, ...data['*'], ...data['/'], ...data.你])
  const dir = mkdtempSync(join(tmpdir(), 'emtools-font-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const exe = join(dir, 'font')
  const input = `${generateHeader(data, 8, {})}
#include <stdio.h>
int main(void) {
    for (int i = 0; i < FONT_CN_8_COUNT; ++i) {
        uint16_t code = font_cn_8_unicode[i];
        putchar(code & 0xff);
        putchar(code >> 8);
    }
    for (int i = 0; i < FONT_CN_8_COUNT; ++i)
        fwrite(font_cn_8_find(font_cn_8_unicode[i]), 1, FONT_CN_8_BYTES, stdout);
    return font_cn_8_find(0x41) != 0;
}`
  const compile = spawnSync('cc', ['-std=c11', '-Werror', '-x', 'c', '-', '-o', exe], { input })
  if (compile.error?.code === 'ENOENT') return t.skip('cc unavailable')
  assert.equal(compile.status, 0, compile.stderr.toString())
  const run = spawnSync(exe)
  assert.equal(run.status, 0)
  assert.deepEqual([...run.stdout], [...buffer])
})
