import test from 'node:test'
import assert from 'node:assert/strict'
import { floatToQ, qToFloat, qToHex, qRange } from '../src/utils/qformat.js'
import { hexToBcd, bcdToHex, hexToBcdBytes, decToBcd, bcdToDec, isValidBcdByte } from '../src/utils/bcd.js'
import { reverseBytes, swap16, swap32, swap64, bytesToUint16BE, bytesToUint16LE, bytesToUint32BE, bytesToUint32LE } from '../src/utils/endian.js'
import { hexToFloat, hexToDouble, floatToHex, doubleToHex, decomposeFloat, decomposeDouble } from '../src/utils/ieee754.js'
import { timestampToDate, dateToTimestamp, currentTimestamp } from '../src/utils/timestamp.js'
import { formatIpAddress } from '../src/utils/ip.js'
import { describeCharacter } from '../src/utils/charenc.js'
import { convertRadix, padHex } from '../src/utils/radix.js'
import { parseRegisterHex, normalizeFieldRange, buildFieldMask, toggleRegisterBit } from '../src/utils/bitfield.js'
import { bitAnd, bitOr, bitXor, bitShl, bitShr, bitClear, bitToggle, formatBits, bitsToUint32Array } from '../src/utils/bitops.js'

test('进制转换忽略空格，拒绝不支持的进制，补位不截断高位', () => {
  assert.equal(convertRadix('0X FF FF', 16, 10), '65535')
  assert.equal(convertRadix(null, 16, 10), '')
  for (const [from, to] of [[1, 2], [37, 2], [2, 1], [2, 37], [2.5, 10]]) {
    assert.equal(convertRadix('10', from, to), '')
  }
  assert.equal(padHex(0xABn, 16), '00AB')
  assert.equal(padHex(0x1234n, 8), '1234')
})

test('寄存器输入、位段归一化和掩码保留有效位，越界翻转不改变低位', () => {
  assert.equal(parseRegisterHex(' 0X AA 55 '), 0xAA55n)
  assert.equal(parseRegisterHex(null), 0n)
  assert.throws(() => parseRegisterHex('0xFG'), /Invalid hex/)
  assert.deepEqual(normalizeFieldRange(6, 2, 8), { start: 2, end: 6 })
  assert.deepEqual(normalizeFieldRange(-1, 32, 16), { start: 0, end: 15 })
  assert.deepEqual(normalizeFieldRange('', '', 8), { start: 0, end: 0 })
  assert.equal(buildFieldMask({ start: 5, end: 6 }, 8), '0x60')
  assert.equal(buildFieldMask({ start: -1, end: 2 }, 8), '0x00')
  assert.equal(buildFieldMask({ start: 5, end: 4 }, 8), '0x00')
  for (const index of [-1, 8]) assert.equal(toggleRegisterBit(0x1ABn, index, 8), 0xABn)
})

test('位运算跨越 32 位边界，位数组按最高位到最低位排列', () => {
  const high = 0x8000000000000000n
  assert.equal(bitAnd(high | 0xAn, high | 0xCn), high | 0x8n)
  assert.equal(bitOr(high | 0xAn, 0xCn), high | 0xEn)
  assert.equal(bitXor(high | 0xAn, high | 0xCn), 0x6n)
  assert.equal(bitShl(1n, 63), high)
  assert.equal(bitShr(high, 63), 1n)
  assert.equal(bitClear(high | 1n, 63), 1n)
  assert.equal(bitToggle(high, 63), 0n)
  assert.equal(formatBits(5n), '00000101')
  assert.equal(formatBits(3n, 4), '0011')
  assert.equal(bitsToUint32Array(0xAC0000001n).join(''), '11000000000000000000000000000001')
})

test('Q31.31 精确表示两个端点、饱和与补码', () => {
  const max = '2147483647.9999999995343387126922607421875'
  const limit = 1n << 62n
  assert.equal(qRange(31, 31).max, max)
  assert.deepEqual(floatToQ(max, 31, 31), { value: limit - 1n, clamped: false })
  assert.deepEqual(floatToQ('2147483648', 31, 31), { value: limit - 1n, clamped: true })
  assert.deepEqual(floatToQ('-2147483649', 31, 31), { value: -limit, clamped: true })
  assert.equal(qToHex(limit - 1n, 63), '0x3FFFFFFFFFFFFFFF')
  assert.equal(qToFloat('0x3FFFFFFFFFFFFFFF', 31, 31), max)
  assert.equal(qToFloat('0x4000000000000000', 31, 31), '-2147483648')
})

test('Q 格式解析十六进制、负数和中点，拒绝非法格式和越界', () => {
  assert.equal(qToFloat('0x0180', 8, 8), '1.5')
  assert.equal(qToFloat('255', 0, 7), '-0.0078125')
  assert.equal(qToFloat('-128', 0, 7), '-1')
  assert.equal(floatToQ('-1.5', 2, 0).value, -1n)
  assert.equal(qToHex(-1n, 8), '0xFF')
  for (const input of ['256', '-129', '0x', '1G', '1.5']) assert.throws(() => qToFloat(input, 0, 7))
  for (const width of ['', 1.5, -1, 32]) assert.throws(() => qRange(width, 1))
  for (const input of ['1a', 'NaN', '-.']) assert.throws(() => floatToQ(input, 1, 1))
})

test('BCD 必须完整有效，字节反转按整字节从左侧补零', () => {
  for (const input of ['1G', '0x', '', 'A9']) assert.equal(hexToBcd(input), null)
  assert.equal(hexToBcd('0x00 59'), '59')
  assert.equal(bcdToHex('0089'), '0089')
  assert.equal(reverseBytes('0xABC'), 'BC0A')
  assert.equal(reverseBytes('AB CD'), 'CDAB')
  assert.throws(() => reverseBytes('GG'))
  assert.equal(swap16(0xabcn), 0xbc0an)
  assert.equal(swap32(0x12345678n), 0x78563412n)
  assert.equal(swap64(0x1122334455667788n), 0x8877665544332211n)
})

test('BCD 逐字节验证高低半字节，打包按指定位数补零', () => {
  for (let byte = 0; byte <= 255; byte++) {
    assert.equal(isValidBcdByte(byte), /^\d+$/.test(byte.toString(16)))
  }
  assert.equal(decToBcd(7, 4), '0007')
  assert.equal(decToBcd(0), '0')
  assert.equal(decToBcd(-1), null)
  assert.equal(hexToBcdBytes('0x00 00'), '0')
  assert.equal(bcdToDec('0X 01 23'), 123)
  assert.equal(hexToBcdBytes('1A'), null)
  assert.equal(bcdToDec('FA'), null)
})

test('从非零偏移按大小端读取无符号 16 位和 32 位整数', () => {
  const bytes = Uint8Array.of(0, 0xFE, 0x81, 0x02, 0xA0)
  assert.equal(bytesToUint16BE(bytes, 1), 0xFE81)
  assert.equal(bytesToUint16LE(bytes, 1), 0x81FE)
  assert.equal(bytesToUint32BE(bytes, 1), 0xFE8102A0)
  assert.equal(bytesToUint32LE(bytes, 1), 0xA00281FE)
})

test('IEEE 754 两种精度按位区分有符号零、非正规数、正规数、无穷和 NaN', () => {
  for (const [fromHex, toHex, decompose, negativeZero, smallest, one, inf, nan, exp] of [
    [hexToFloat, floatToHex, decomposeFloat, '80000000', '00000001', '3F800000', '7F800000', '7FC00000', -126],
    [hexToDouble, doubleToHex, decomposeDouble, '8000000000000000', '0000000000000001', '3FF0000000000000', '7FF0000000000000', '7FF8000000000000', -1022],
  ]) {
    assert.equal(fromHex(negativeZero), -0)
    assert.equal(decompose(negativeZero).kind, '零')
    assert.equal(decompose(smallest).expVal, exp)
    assert.equal(toHex(fromHex(smallest)), smallest)
    assert.equal(decompose(one).expVal, 0)
    assert.equal(decompose(inf).kind, '无穷大')
    assert.equal(decompose(nan).kind, 'NaN')
    for (const invalid of ['1G', one.slice(0, -1) + 'G']) {
      assert.equal(fromHex(invalid), null)
      assert.equal(decompose(invalid), null)
    }
  }
  assert.match(decomposeFloat('00000001').mantStr, /^0\./)
})

test('ISO 使用 UTC，显式毫秒单位保留小数和负值', t => {
  const tz = process.env.TZ
  t.after(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz })
  process.env.TZ = 'Asia/Shanghai'
  assert.equal(timestampToDate(0, 'iso', 'sec'), '1970-01-01T00:00:00.000Z')
  assert.equal(timestampToDate(0, undefined, 'sec'), '1970-01-01 08:00:00')
  assert.equal(timestampToDate(1234, undefined, 'ms'), '1970-01-01 08:00:01.234')
  assert.equal(timestampToDate('1.001', undefined, 'sec'), '1970-01-01 08:00:01.001')
  assert.equal(timestampToDate(-1, undefined, 'ms'), '1970-01-01 07:59:59.999')
  assert.deepEqual(dateToTimestamp('1970-01-01T00:00:01.234Z'), { seconds: 1, milliseconds: 1234 })
  assert.equal(timestampToDate('1704067200', 'date'), '2024-01-01')
  assert.equal(timestampToDate('1704067200123', 'time'), '08:00:00')
  assert.equal(timestampToDate('abc'), null)
  assert.equal(dateToTimestamp('abc'), null)
  t.mock.method(Date, 'now', () => 1704067200123)
  assert.deepEqual(currentTimestamp(), {
    seconds: 1704067200, milliseconds: 1704067200123, date: '2024-01-01 08:00:00.123',
  })
})

test('字符编码只取首个码点，保留 UTF-16BE 前导零字节', () => {
  assert.equal(describeCharacter(null), null)
  assert.deepEqual(describeCharacter('AZ'), { unicode: 'U+0041', utf8: '41', utf16be: '00 41' })
  assert.deepEqual(describeCharacter('中'), { unicode: 'U+4E2D', utf8: 'E4 B8 AD', utf16be: '4E 2D' })
})

test('IPv6 完整地址与 IPv4 映射地址的字节结果', () => {
  assert.equal(formatIpAddress('2001:db8:0:0:0:0:0:1').hex, formatIpAddress('2001:db8::1').hex)
  assert.equal(formatIpAddress('::ffff:192.168.1.1').hex, '0x00000000000000000000FFFFC0A80101')
  assert.equal(formatIpAddress('::').int, '0')
  assert.equal(formatIpAddress('2001:db8::').hex, '0x20010DB8000000000000000000000000')
  for (const input of ['', '1.2.3.x', ':1', '1:', '1::2::3', '1:2:3:4:5:6:7:8::', 'abcd0::', '::ffff:256.0.0.1']) {
    assert.equal(formatIpAddress(input), null, input)
  }
})
