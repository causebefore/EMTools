import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildFillPreview,
  buildSlicePreview,
  convertFirmware,
  fillBuffer,
  mergeFirmwareSegments,
  parseFirmwareBytes,
  replaceByte,
  sliceBuffer,
} from '../src/utils/hex_filetools.js'
import { parseIntelHex, parseSrec } from '../src/utils/hextools.js'
import { formatAddr, formatRange, formatSize, readFirmwareForConvert } from '../src/views/HexTool/firmware.js'

test('firmware entry refuses malformed and empty files', async (t) => {
  const bytes = new TextEncoder()
  globalThis.window = { services: { readFileBuffer: path => bytes.encode(
    path === 'empty.hex' ? ':00000001FF' : ':01000000AA55\n01000100BB43\n:00000001FF',
  ) } }
  t.after(() => { delete globalThis.window })
  await assert.rejects(readFirmwareForConvert('empty.hex'), /没有固件数据/)
  await assert.rejects(readFirmwareForConvert('broken.hex'), /line 2/)
})

test('firmware entry reads S-Record aliases and formats sizes and address ranges', async (t) => {
  const data = new TextEncoder().encode('S30608000000AA47\nS70508000123CE')
  globalThis.window = { services: { readFileBuffer: async () => data.buffer } }
  t.after(() => { delete globalThis.window })
  for (const path of ['app.S19', 'app.srec', 'app.mot', 'unknown.img']) {
    assert.deepEqual(await readFirmwareForConvert(path), {
      baseAddr: 0x08000000, data: Uint8Array.of(0xaa), startAddr: 0x08000123,
    })
  }
  assert.equal(formatAddr(0xffffffff), '0xFFFFFFFF')
  assert.equal(formatRange(0, 0xab), '0x0 - 0xAB')
  assert.deepEqual([1023, 1024, 1536, 1048576].map(formatSize), ['1023 B', '1.0 KB', '1.5 KB', '1.0 MB'])
})

test('auto-detects Intel HEX, exports holes as zero bytes and preserves unrecognized binary data', () => {
  const hex = new TextEncoder().encode('  \n:01000000AA55\n:01000200CC31\n:00000001FF')
  for (const name of ['app.ihx', 'firmware']) {
    const parsed = parseFirmwareBytes(hex, name)
    assert.deepEqual(convertFirmware(parsed, { outputFmt: 'bin' }), {
      extension: 'bin', baseAddr: 0, data: Uint8Array.of(0xaa, 0, 0xcc),
    })
  }
  const data = Uint8Array.of(0, 0xff, 0x53)
  assert.deepEqual(parseFirmwareBytes(data.buffer), { baseAddr: 0, data })
})

test('parses text firmware and binary firmware through one file-tool path', () => {
  const hex = new TextEncoder().encode(':020000040800F2\n:02000000AABB99\n:00000001FF')
  const bin = new Uint8Array([0x01, 0x02, 0x03])

  const parsedHex = parseFirmwareBytes(hex, 'app.hex')
  const parsedBin = parseFirmwareBytes(bin, 'app.bin')

  assert.equal(parsedHex.baseAddr, 0x08000000)
  assert.deepEqual([...parsedHex.data], [0xAA, 0xBB])
  assert.deepEqual([...parsedBin.data], [0x01, 0x02, 0x03])
})

test('treats explicit .bin files as binary even when the first byte looks like HEX or S19', () => {
  for (const first of [0x3a, 0x53]) {
    const data = Uint8Array.of(first, 0x80, 0x00, 0x5a)
    assert.deepEqual(parseFirmwareBytes(data, 'firmware.BIN'), { baseAddr: 0, data })
  }
})

test('converts firmware without losing the original parsed base address by default', () => {
  const source = parseFirmwareBytes(
    new TextEncoder().encode(':020000040800F2\n:020010000102EB\n:00000001FF'),
    'app.hex',
  )
  const converted = convertFirmware(source, { outputFmt: 'hex', baseAddrText: '' })
  const reparsed = parseIntelHex(converted.data)

  assert.equal(converted.extension, 'hex')
  assert.equal(reparsed.baseAddr, 0x08000010)
  assert.deepEqual([...reparsed.data], [0x01, 0x02])

  const s19 = convertFirmware(source, { outputFmt: 's19' })
  assert.deepEqual(parseSrec(s19.data), { ...source, startAddr: 0 })
  const moved = convertFirmware(source, { outputFmt: 's19', baseAddrText: '0x08004000' })
  assert.deepEqual(parseSrec(moved.data), { ...source, baseAddr: 0x08004000, startAddr: 0 })
})

test('only blank input uses the original base and invalid ranges never wrap', () => {
  const source = { baseAddr: 0x1000, data: Uint8Array.of(1, 2) }
  for (const outputFmt of ['hex', 's19']) {
    assert.equal(convertFirmware(source, { outputFmt, baseAddrText: ' ' }).baseAddr, 0x1000)
    assert.equal(convertFirmware(source, { outputFmt, baseAddrText: '0' }).baseAddr, 0)
    for (const baseAddrText of ['0x0800G000', '-1', '1e2', '0x', '1.5', '0x100000000', '4294967295', '9'.repeat(310)]) {
      assert.throws(() => convertFirmware(source, { outputFmt, baseAddrText }), /地址/)
    }
  }
  assert.throws(() => mergeFirmwareSegments([{ ...source, baseAddr: 0xffffffff }]), /地址/)
})

test('conversions preserve execution entries separately from data addresses', () => {
  for (const [entry, address] of [
    [':0400000508000123CB', 0x08000123],
    [':0400000312345678E5', 0x179b8],
    [':0400000500000000F7', 0],
  ]) {
    const source = parseIntelHex(`:020000040800F2\n:01000000AA55\n${entry}\n:00000001FF`)
    assert.equal(source.startAddr, address)
    const output = convertFirmware(source, { outputFmt: 'hex' })
    assert.deepEqual(output.data.split('\n'), [':020000040800F2', ':01000000AA55', entry, ':00000001FF'])
  }
  for (const [record, entry, address] of [
    ['S30608000000AA47', 'S70508000123CE', 0x08000123],
    ['S205010000AA4F', 'S804010203F5', 0x010203],
    ['S1040000AA51', 'S9031234B6', 0x1234],
  ]) {
    const source = parseSrec(`${record}\n${entry}`)
    assert.equal(source.startAddr, address)
    const output = convertFirmware(source, { outputFmt: 's19' })
    assert.deepEqual(output.data.split('\n').slice(-2), [record, entry])
  }
})

test('address merge only writes occupied ranges, including explicit zero bytes', () => {
  const middle = parseIntelHex(':01000100BB43\n:00000001FF')
  for (const [source, outputFmt, parse] of [
    [parseIntelHex(':01000000AA55\n:01000200CC31\n:00000001FF'), 'hex', parseIntelHex],
    [parseSrec('S1040000AA51\nS1040002CC2D\nS9030000FC'), 's19', parseSrec],
  ]) {
    for (const pair of [[source, middle], [middle, source]]) {
      assert.deepEqual([...mergeFirmwareSegments(pair).data], [0xaa, 0xbb, 0xcc])
    }
    const moved = convertFirmware(source, { outputFmt, baseAddrText: '0x1000' })
    assert.deepEqual(parse(moved.data).ranges, [[0, 1], [2, 3]])
    assert.deepEqual([...mergeFirmwareSegments([source], { fillValueText: '0xFF' }).data], [0xaa, 0xff, 0xcc])
    assert.deepEqual([...mergeFirmwareSegments([source, middle], { mode: 'concat' }).data], [0xaa, 0, 0xcc, 0xbb])
  }
  const zero = parseIntelHex(':0100010000FE\n:00000001FF')
  assert.deepEqual([...mergeFirmwareSegments([middle, zero]).data], [0])
})

test('slices and fills buffers with hex-style numeric inputs', () => {
  assert.deepEqual([...sliceBuffer(new Uint8Array([0, 1, 2, 3, 4]), {
    startText: '0x1',
    endText: '0x4',
    lengthText: '',
  })], [1, 2, 3])

  assert.deepEqual([...fillBuffer(new Uint8Array([0xAA, 0xBB]), {
    sizeText: '0x4',
    fillValueText: '0xFF',
    position: 'head',
  })], [0xFF, 0xFF, 0xAA, 0xBB])
})

test('builds slice previews with clamped byte ranges and percentages', () => {
  const preview = buildSlicePreview(0x1000, {
    startText: '0x100',
    endText: '0x500',
    lengthText: '',
  })

  assert.equal(preview.start, 0x100)
  assert.equal(preview.end, 0x500)
  assert.equal(preview.outputSize, 0x400)
  assert.equal(preview.beforeSize, 0x100)
  assert.equal(preview.afterSize, 0xB00)
  assert.equal(preview.selectionLeftPct, 6.25)
  assert.equal(preview.selectionWidthPct, 25)
})

test('slice length overrides end, clamps to the file and matches the preview for empty slices', () => {
  const source = Uint8Array.of(1, 2, 3, 4)
  for (const [startText, lengthText, expected] of [
    ['1', '0x2', [2, 3]], ['2', '10', [3, 4]], ['3', '-1', []], ['8', '1', []],
  ]) {
    const options = { startText, lengthText, endText: '0' }
    assert.deepEqual([...sliceBuffer(source.buffer, options)], expected)
    assert.equal(buildSlicePreview(source.length, options).outputSize, expected.length)
  }
  assert.equal(buildSlicePreview(0).selectionWidthPct, 0)
})

test('head and tail truncation keep opposite ends and alignment never discards bytes', () => {
  const data = Uint8Array.of(1, 2, 3, 4)
  for (const [position, expected] of [['head', [3, 4]], ['tail', [1, 2]]]) {
    const options = { position, sizeText: '2' }
    assert.deepEqual([...fillBuffer(data.buffer, options)], expected)
    assert.equal(buildFillPreview(data.length, options).truncatedSize, 2)
  }
  for (const sizeText of ['0', '2', '4']) {
    assert.deepEqual(fillBuffer(data, { position: 'align', sizeText }), data)
  }
})

test('builds fill previews for tail fill, head fill, and truncation', () => {
  const tail = buildFillPreview(0x100, {
    sizeText: '0x180',
    fillValueText: '0xFF',
    position: 'tail',
  })
  const head = buildFillPreview(0x100, {
    sizeText: '0x180',
    fillValueText: '0x00',
    position: 'head',
  })
  const truncated = buildFillPreview(0x100, {
    sizeText: '0x80',
    fillValueText: '0xAA',
    position: 'tail',
  })

  assert.deepEqual(tail.segments.map(segment => [segment.kind, segment.size]), [['data', 0x100], ['fill', 0x80]])
  assert.deepEqual(head.segments.map(segment => [segment.kind, segment.size]), [['fill', 0x80], ['data', 0x100]])
  assert.equal(tail.fillValue, 0xFF)
  assert.equal(head.fillValue, 0x00)
  assert.equal(truncated.truncated, true)
  assert.deepEqual(truncated.segments.map(segment => [segment.kind, segment.size]), [['data', 0x80]])
  assert.equal(truncated.truncatedSize, 0x80)
})

test('align fill pads to the next size boundary instead of acting like tail fill', () => {
  const preview = buildFillPreview(0x1234, {
    sizeText: '0x1000',
    fillValueText: '0xFF',
    position: 'align',
  })
  const filled = fillBuffer(new Uint8Array([0xAA, 0xBB, 0xCC]), {
    sizeText: '0x4',
    fillValueText: '0x00',
    position: 'align',
  })

  assert.equal(preview.position, 'align')
  assert.equal(preview.targetSize, 0x2000)
  assert.equal(preview.fillSize, 0xDCC)
  assert.deepEqual(preview.segments.map(segment => [segment.kind, segment.size]), [['data', 0x1234], ['fill', 0xDCC]])
  assert.deepEqual([...filled], [0xAA, 0xBB, 0xCC, 0x00])
})

test('merges binary and addressed firmware segments by address or concatenation', () => {
  const addressed = [
    { baseAddr: 0x08000002, data: new Uint8Array([0x22, 0x33]) },
    { baseAddr: 0x08000000, data: new Uint8Array([0x00, 0x11]) },
  ]
  const byAddress = mergeFirmwareSegments(addressed, {
    mode: 'address',
    outputFmt: 'bin',
    fillValueText: '0xFF',
  })
  const concatenated = mergeFirmwareSegments(addressed, {
    mode: 'concat',
    outputFmt: 'bin',
    fillValueText: '0xFF',
  })

  assert.equal(byAddress.baseAddr, 0x08000000)
  assert.deepEqual([...byAddress.data], [0x00, 0x11, 0x22, 0x33])
  assert.equal(concatenated.baseAddr, 0)
  assert.deepEqual([...concatenated.data], [0x22, 0x33, 0x00, 0x11])
})

test('text merge preserves base address and gap bytes, empty inputs produce no data', () => {
  const segments = [
    { baseAddr: 0x1000, data: Uint8Array.of(0xaa) },
    { baseAddr: 0x1002, data: Uint8Array.of(0xcc) },
  ]
  for (const [outputFmt, parse] of [['hex', parseIntelHex], ['s19', parseSrec]]) {
    const result = mergeFirmwareSegments(segments, { outputFmt, fillValueText: '0x5a' })
    assert.equal(result.extension, outputFmt)
    const parsed = parse(result.data)
    assert.equal(parsed.baseAddr, 0x1000)
    assert.deepEqual([...parsed.data], [0xaa, 0x5a, 0xcc])
  }
  assert.deepEqual(mergeFirmwareSegments([{ data: new Uint8Array() }]), {
    baseAddr: 0, data: new Uint8Array(), extension: 'bin',
  })
})

test('raw data defaults to address zero when converted or merged with an addressed segment', () => {
  const raw = { data: Uint8Array.of(0xaa, 0) }
  assert.deepEqual(parseIntelHex(convertFirmware(raw).data), { baseAddr: 0, ...raw })
  const merged = mergeFirmwareSegments([raw, { baseAddr: 3, data: Uint8Array.of(0xbb) }])
  assert.equal(merged.baseAddr, 0)
  assert.deepEqual([...merged.data], [0xaa, 0, 0xff, 0xbb])
  assert.deepEqual([...sliceBuffer(merged.data)], [0xaa, 0, 0xff, 0xbb])
})

test('replaces one edited byte without mutating the original buffer', () => {
  const original = new Uint8Array([0x01, 0x02, 0x03])
  const updated = replaceByte(original, 1, 0xAA)

  assert.deepEqual([...original], [0x01, 0x02, 0x03])
  assert.deepEqual([...updated], [0x01, 0xAA, 0x03])
  assert.deepEqual(replaceByte(original.buffer, 1, 0xaa), updated)
  assert.throws(() => replaceByte(original, 3, 0x00), /offset/i)
  assert.throws(() => replaceByte(original, 1, 0x100), /byte/i)
})
