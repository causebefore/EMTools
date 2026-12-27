import test from 'node:test'
import assert from 'node:assert/strict'

import {
  base64ToHex,
  detectAndParse,
  generateCArray,
  generateIntelHex,
  generateSrec,
  hexToBase64,
  parseIntelHex,
  parseSrec,
  searchAscii,
  searchHex,
} from '../src/utils/hextools.js'

test('parses Intel HEX only when record length and checksum are valid', () => {
  assert.deepEqual([...parseIntelHex(':01000000AA55\n:00000001FF').data], [0xAA])
  assert.throws(
    () => parseIntelHex(':01000000AA56\n:00000001FF'),
    /checksum/i,
  )
  assert.throws(
    () => parseIntelHex(':02000000AA55\n:00000001FF'),
    /length/i,
  )
})

test('round-trips S-Record data without dropping the last byte', () => {
  const data = new Uint8Array([0x01, 0x02, 0x03, 0xFE])
  const generated = generateSrec(data, 0x1000)
  const parsed = parseSrec(generated)

  assert.equal(parsed.baseAddr, 0x1000)
  assert.deepEqual([...parsed.data], [...data])
})

test('round-trips 256 KiB Intel HEX and S19 images above the bootloader', () => {
  const baseAddr = 0x08004000
  const data = Uint8Array.from({ length: 256 * 1024 }, (_, i) => i & 0xff)
  assert.deepEqual(parseIntelHex(generateIntelHex(data, baseAddr)), { baseAddr, data })
  assert.deepEqual(parseSrec(generateSrec(data, baseAddr)), { baseAddr, data, startAddr: 0 })
})

test('assembles out-of-order records at their own addresses and leaves gaps zero-filled', () => {
  const parsed = parseIntelHex(':01000300AA52\n:01000000BB44\n:00000001FF')
  assert.deepEqual(parsed, {
    baseAddr: 0, data: Uint8Array.of(0xbb, 0, 0, 0xaa), ranges: [[0, 1], [3, 4]],
  })
})

test('rejects incomplete or contradictory Intel HEX records with line numbers', () => {
  const first = ':01000000AA55'
  const eof = ':00000001FF'
  assert.throws(() => parseIntelHex([first, '01000100BB43', ':01000200CC31', eof].join('\n')), /line 2/)
  assert.throws(() => parseIntelHex(first), /EOF.*line 1/)
  assert.throws(() => parseIntelHex([first, ':01000000BB44', eof].join('\n')), /conflict.*line 2/i)
  assert.throws(() => parseIntelHex([first, eof, first].join('\n')), /line 3/)
  assert.throws(() => parseIntelHex([first, ':00000006FA', eof].join('\n')), /line 2/)
  assert.deepEqual([...parseIntelHex([first, first, eof].join('\n')).data], [0xaa])
})

test('checks Intel HEX control record lengths and disallows competing entry points', () => {
  assert.throws(() => parseIntelHex(new Uint8Array()), TypeError)
  for (const [record, error] of [
    [':0100000100FE', /EOF length/],
    [':00000002FE', /segment address length/],
    [':00000003FD', /start segment length/],
    [':00000004FC', /linear address length/],
    [':00000005FB', /start linear length/],
  ]) {
    assert.throws(() => parseIntelHex(record), error)
  }
  assert.throws(() => parseIntelHex(':0400000312345678E5\n:0400000500000000F7\n:00000001FF'), /Duplicate.*line 2/)
  assert.deepEqual(parseIntelHex(':020000021234B6\r\n\r\n:01001000AA45\r\n:00000001FF'), {
    baseAddr: 0x12350, data: Uint8Array.of(0xaa),
  })
})

test('S-Record count metadata does not add data and invalid records report the physical line', () => {
  assert.throws(() => parseSrec(new Uint8Array()), TypeError)
  const first = 'S1040000AA51\r\n\r\n'
  assert.deepEqual(parseSrec(first + 'S5030001FB\r\nS9030000FC'), {
    baseAddr: 0, data: Uint8Array.of(0xaa), startAddr: 0,
  })
  for (const [record, error] of [
    ['S1040000AZ51', /line 3: malformed/],
    ['S1050000AA51', /length.*line 3/],
    ['S1040000AA50', /checksum.*line 3/],
    ['S4040000AA51', /type or length.*line 3/],
    ['S9040000AA51', /termination.*line 3/],
    ['S9030000FC\nS1040000AA51', /after termination.*line 4/],
  ]) {
    assert.throws(() => parseSrec(first + record), error)
  }
})

test('checks the entire 32-bit address range and splits Intel HEX at 64 KiB boundaries', () => {
  const bytes = Uint8Array.of(1, 2)
  for (const generate of [generateIntelHex, generateSrec]) {
    for (const base of [-1, 1.5, NaN, 0xffffffff, 0x100000000]) {
      assert.throws(() => generate(bytes, base), /地址/)
    }
    assert.doesNotThrow(() => generate(bytes, 0xfffffffe))
  }
  assert.throws(() => parseIntelHex(':02000004FFFFFC\n:02FFFF000102FD\n:00000001FF'), /line 2/)
  assert.deepEqual(generateIntelHex(bytes, 0xffff).split('\n'), [
    ':020000040000FA', ':01FFFF000100', ':020000040001F9', ':0100000002FD', ':00000001FF',
  ])
})

test('searches across display rows and finds every overlapping match', () => {
  const data = new Uint8Array(32)
  data.set([0x41, 0x42, 0x41, 0x42, 0x41], 15)
  assert.deepEqual(searchHex(data, '41 ?? 41'), [15, 17])
  assert.deepEqual(searchAscii(data, 'ABA'), [15, 17])
  assert.deepEqual(searchHex(data.buffer, '41 42 41'), [15, 17])
  assert.deepEqual(searchAscii(data.buffer, 'BAB'), [16])
  assert.deepEqual(searchHex(data, '  '), [])
})

test('raw ArrayBuffers at address zero generate valid HEX and S19 records', () => {
  const bytes = Uint8Array.of(0xaa).buffer
  assert.equal(generateIntelHex(bytes), ':020000040000FA\n:01000000AA55\n:00000001FF')
  assert.equal(generateSrec(bytes), 'S00600004844521B\nS1040000AA51\nS9030000FC')
})

test('detectAndParse accepts binary buffers before text probing', () => {
  const parsed = detectAndParse(new Uint8Array([0x11, 0x22, 0x33]), 'app.bin')

  assert.equal(parsed.baseAddr, 0)
  assert.deepEqual([...parsed.data], [0x11, 0x22, 0x33])
  const bytes = Uint8Array.of(0x3a, 0xff)
  assert.deepEqual(detectAndParse(bytes.buffer), { baseAddr: 0, data: bytes })
  for (const unknown of [null, 'no firmware here']) {
    assert.deepEqual(detectAndParse(unknown), { baseAddr: 0, data: new Uint8Array() })
  }
})

test('Hex and Base64 preserve binary values and reject malformed input', () => {
  assert.equal(hexToBase64('00 ff\n80\t41'), 'AP+AQQ==')
  assert.equal(base64ToHex('AP+AQQ=='), '00 FF 80 41')
  assert.throws(() => hexToBase64('0g'), /十六进制/)
  assert.throws(() => hexToBase64('000'), /十六进制/)
  assert.throws(() => base64ToHex('****'), /invalid/i)
})

test('C array output retains the byte count, leading zeroes and partial final row', () => {
  const bytes = Uint8Array.of(0x00, 0xfe, 0x01)
  assert.equal(generateCArray(bytes), 'const uint8_t data[3] = {\n    0x00, 0xFE, 0x01,\n};')
  assert.equal(generateCArray(bytes.buffer, 'rom', 'unsigned char', 2),
    'const unsigned char rom[3] = {\n    0x00, 0xFE,\n    0x01,\n};')
})

test('generates Intel HEX at the parsed base address', () => {
  const parsed = parseIntelHex(':020000040800F2\n:0400000001020304F2\n:00000001FF')
  const reparsed = parseIntelHex(generateIntelHex(parsed.data, parsed.baseAddr))

  assert.equal(reparsed.baseAddr, 0x08000000)
  assert.deepEqual([...reparsed.data], [0x01, 0x02, 0x03, 0x04])
})

test('rejects malformed hex search patterns', () => {
  assert.throws(() => searchHex(new Uint8Array([0xAA]), 'A'), /hex/i)
  assert.throws(() => searchHex(new Uint8Array([0xAA]), 'ZZ'), /hex/i)
})
