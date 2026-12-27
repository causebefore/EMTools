import test from 'node:test'
import assert from 'node:assert/strict'
import { CRC_PRESETS, crcByteRange, crcCompute, parseCrcParams, parseHexData } from '../src/utils/crc.js'
import { convertRadix } from '../src/utils/radix.js'
import { bitExtract, bitNot, bitSet, bitTest } from '../src/utils/bitops.js'

test('only strips a prefix belonging to the selected input radix', () => {
  assert.equal(convertRadix('0B10', 16, 10), '2832')
  assert.equal(convertRadix('0B10', 2, 10), '2')
  assert.equal(convertRadix('0b', 16, 10), '11')
  assert.equal(convertRadix('0X0B10', 16, 10), '2832')
  assert.equal(convertRadix('0o10', 8, 10), '8')
  assert.equal(convertRadix('0x', 16, 10), '')
  assert.equal(convertRadix('0B10', 10, 2), '')
  assert.equal(convertRadix('0X', 36, 10), '33')
})

test('round-trips values larger than Number precision in every supported radix', () => {
  const value = 'FFFFFFFFFFFFFFFF'
  for (let radix = 2; radix <= 36; radix++) {
    const encoded = convertRadix(value, 16, radix)
    assert.equal(convertRadix(encoded, radix, 16), value)
  }
})

test('bit operations preserve the most significant bit in a 64-bit word', () => {
  const word = bitSet(1n, 63)
  assert.equal(bitTest(word, 63), true)
  assert.equal(bitExtract(word, 60, 4), 8n)
  assert.equal(bitNot(word, 64), 0x7FFFFFFFFFFFFFFEn)
})

test('checksums and CRC reject invalid bytes instead of skipping or truncating them', () => {
  assert.deepEqual(parseHexData('0x01, 02\n0Xff 0'), [1, 2, 255, 0])
  assert.deepEqual(parseHexData('  '), [])
  for (const invalid of ['GG', '2Z', '0x', '100', '-1', '0102']) {
    assert.throws(() => parseHexData(`01 ${invalid} 02`), /第 2 个字节无效/)
  }
})

test('rejects malformed or out-of-width CRC parameters', () => {
  const fields = { ...CRC_PRESETS['CRC-8'], poly: '07', init: '0x00', xorOut: '0' }
  assert.deepEqual(parseCrcParams(fields), CRC_PRESETS['CRC-8'])
  assert.throws(() => parseCrcParams({ ...fields, poly: '07ZZ' }), /CRC 参数/)
  assert.throws(() => parseCrcParams({ ...fields, xorOut: '100' }), /CRC 参数/)
})

test('file CRC uses the requested byte range and defaults to the entire buffer', () => {
  const data = new TextEncoder().encode('xy123456789!')
  assert.deepEqual(crcByteRange(data), data)
  assert.deepEqual(crcByteRange(data, '10'), data.slice(10))
  const bytes = crcByteRange(data, '0x2', '9')
  assert.equal(crcCompute(bytes, CRC_PRESETS['CRC-32']), 0xCBF43926n)
  assert.equal(crcCompute(bytes, CRC_PRESETS['CRC-8']), 0xF4n)
  for (const [start, length] of [['-1', '3'], ['0x', ''], ['0', '2z'], ['13', ''], ['2', '11']]) {
    assert.throws(() => crcByteRange(data, start, length))
  }
})
