/**
 * 固件文件格式工具
 * Intel HEX / Motorola S-Record 解析与生成
 */

export function checkAddressRange(baseAddr, size, lineNo) {
  if (!Number.isInteger(baseAddr) || baseAddr < 0 || baseAddr > 0xffffffff || baseAddr + size > 0x100000000) {
    throw new RangeError('固件起止地址必须在 0 到 0xFFFFFFFF 之间' + (lineNo ? ` (line ${lineNo})` : ''))
  }
  return baseAddr
}

function assembleRecords(records, entry) {
  if (!records.length) return { baseAddr: 0, data: new Uint8Array(0) }

  records.sort((a, b) => a.address - b.address)
  const baseAddr = records[0].address
  let end = 0
  for (const record of records) {
    checkAddressRange(record.address, record.data.length, record.lineNo)
    end = Math.max(end, record.address + record.data.length)
  }
  // 编辑器和 BIN 仍使用补零缓冲区，稀疏固件另存相对基址的有效区间 [start, end)。
  const data = new Uint8Array(end - baseAddr)
  const ranges = []
  for (const record of records) {
    const start = record.address - baseAddr
    const stop = start + record.data.length
    const last = ranges.at(-1)
    if (!last || start > last[1]) {
      ranges.push([start, stop])
    } else {
      for (let i = start; i < Math.min(last[1], stop); i++) {
        if (data[i] !== record.data[i - start]) {
          throw new Error(`Data conflict at 0x${(baseAddr + i).toString(16)} at line ${record.lineNo}`)
        }
      }
      last[1] = Math.max(last[1], stop)
    }
    data.set(record.data, start)
  }
  return { baseAddr, data, ...entry, ...(ranges.length > 1 && { ranges }) }
}

/**
 * 解析 Intel HEX 格式
 * @returns {{ baseAddr: number, data: Uint8Array, ranges?: number[][], startAddr?: number, startSegment?: number[] }}
 */
export function parseIntelHex(content) {
  if (typeof content !== 'string') {
    throw new TypeError('Intel HEX content must be a string')
  }
  const records = []
  let upperAddr = 0
  let entry
  let eof = false

  let lineNo = 0
  for (const raw of content.split(/\r?\n/)) {
    lineNo++
    const line = raw.trim()
    if (!line) continue
    if (eof) throw new Error(`Unexpected Intel HEX record after EOF at line ${lineNo}`)

    if (!/^:[0-9A-Fa-f]+$/.test(line) || line.length < 11 || line.length % 2 !== 1) {
      throw new Error(`Invalid Intel HEX record at line ${lineNo}: malformed hex`)
    }

    const byteCount = parseInt(line.slice(1, 3), 16)
    const expectedLen = 1 + (byteCount + 5) * 2
    if (line.length !== expectedLen) {
      throw new Error(`Invalid Intel HEX record length at line ${lineNo}`)
    }

    const bytes = []
    for (let i = 1; i < line.length; i += 2) {
      bytes.push(parseInt(line.slice(i, i + 2), 16))
    }
    if ((bytes.reduce((sum, byte) => sum + byte, 0) & 0xFF) !== 0) {
      throw new Error(`Invalid Intel HEX checksum at line ${lineNo}`)
    }

    const address = (bytes[1] << 8) + bytes[2]
    const recordType = bytes[3]
    const data = bytes.slice(4, 4 + byteCount)

    if (recordType > 5 || (recordType !== 0 && address !== 0)) {
      throw new Error(`Invalid Intel HEX type or address at line ${lineNo}`)
    }
    if (entry && (recordType === 3 || recordType === 5)) {
      throw new Error(`Duplicate Intel HEX start address at line ${lineNo}`)
    }
    if (recordType === 0x00) {
      if (data.length) records.push({ address: upperAddr + address, data, lineNo })
    } else if (recordType === 0x01) {
      if (byteCount !== 0) throw new Error(`Invalid Intel HEX EOF length at line ${lineNo}`)
      eof = true
    } else if (recordType === 0x02) {
      if (byteCount !== 2) throw new Error(`Invalid Intel HEX segment address length at line ${lineNo}`)
      upperAddr = ((data[0] << 8) + data[1]) * 16
    } else if (recordType === 0x03) {
      if (byteCount !== 4) throw new Error(`Invalid Intel HEX start segment length at line ${lineNo}`)
      const cs = (data[0] << 8) + data[1]
      const ip = (data[2] << 8) + data[3]
      entry = { startAddr: cs * 16 + ip, startSegment: data }
    } else if (recordType === 0x04) {
      if (byteCount !== 2) throw new Error(`Invalid Intel HEX linear address length at line ${lineNo}`)
      upperAddr = ((data[0] << 8) + data[1]) * 0x10000
    } else if (recordType === 0x05) {
      if (byteCount !== 4) throw new Error(`Invalid Intel HEX start linear length at line ${lineNo}`)
      entry = { startAddr: data.reduce((value, byte) => value * 0x100 + byte, 0) }
    }
  }

  if (!eof) throw new Error(`Missing Intel HEX EOF after line ${lineNo}`)
  return assembleRecords(records, entry)
}

/**
 * 解析 Motorola S-Record (S19) 格式
 */
export function parseSrec(content) {
  if (typeof content !== 'string') {
    throw new TypeError('S-Record content must be a string')
  }
  const records = []
  let entry

  let lineNo = 0
  for (const raw of content.split(/\r?\n/)) {
    lineNo++
    const line = raw.trim()
    if (!line) continue
    if (entry) throw new Error(`Unexpected S-Record after termination at line ${lineNo}`)
    if (!/^S[0-9][0-9A-Fa-f]+$/.test(line) || line.length < 4 || line.length % 2 !== 0) {
      throw new Error(`Invalid S-Record at line ${lineNo}: malformed hex`)
    }

    const recordType = line[1]
    const byteCount = parseInt(line.slice(2, 4), 16)
    if (line.length !== 4 + byteCount * 2) {
      throw new Error(`Invalid S-Record length at line ${lineNo}`)
    }

    const bytes = []
    for (let i = 2; i < line.length; i += 2) {
      bytes.push(parseInt(line.slice(i, i + 2), 16))
    }
    if ((bytes.reduce((sum, byte) => sum + byte, 0) & 0xFF) !== 0xFF) {
      throw new Error(`Invalid S-Record checksum at line ${lineNo}`)
    }

    if ('056'.includes(recordType)) continue
    const addrBytes = { 1: 2, 2: 3, 3: 4, 7: 4, 8: 3, 9: 2 }[recordType]
    if (!addrBytes || byteCount < addrBytes + 1) throw new Error(`Invalid S-Record type or length at line ${lineNo}`)

    const payload = bytes.slice(1, -1)
    const addressBytes = payload.slice(0, addrBytes)
    const dataBytes = payload.slice(addrBytes)
    const address = addressBytes.reduce((value, byte) => (value * 0x100) + byte, 0)

    if ('789'.includes(recordType)) {
      if (dataBytes.length) throw new Error(`Invalid S-Record termination at line ${lineNo}`)
      entry = { startAddr: address }
    } else if (dataBytes.length) {
      records.push({ address, data: dataBytes, lineNo })
    }
  }

  return assembleRecords(records, entry)
}

/**
 * 自动检测并解析固件文件
 */
export function detectAndParse(content, filename) {
  if (content instanceof Uint8Array) {
    return { baseAddr: 0, data: content }
  }
  if (content instanceof ArrayBuffer) {
    return { baseAddr: 0, data: new Uint8Array(content) }
  }
  if (typeof content !== 'string') {
    return { baseAddr: 0, data: new Uint8Array(0) }
  }
  const trimmed = content.trim()
  if (trimmed.startsWith(':')) return parseIntelHex(content)
  if (trimmed.startsWith('S')) return parseSrec(content)
  return { baseAddr: 0, data: new Uint8Array(0) }
}

function addressBytes(addr, width) {
  return Array.from({ length: width }, (_, i) => (addr >>> ((width - i - 1) * 8)) & 0xff)
}

function hexBytes(bytes) {
  return bytes.map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
}

function* firmwareChunks(data, baseAddr, ranges) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  checkAddressRange(baseAddr, bytes.length)
  for (const [start, end] of ranges ?? [[0, bytes.length]]) {
    for (let i = start; i < end;) {
      const addr = baseAddr + i
      // Intel HEX 的扩展地址在下一条记录生效，不能让单条记录跨过 64 KiB。
      const size = Math.min(16, end - i, 0x10000 - (addr & 0xffff))
      yield [addr, bytes.subarray(i, i + size)]
      i += size
    }
  }
}

function intelRecord(addr, type, data) {
  const bytes = [data.length, ...addressBytes(addr, 2), type, ...data]
  bytes.push(-bytes.reduce((sum, byte) => sum + byte, 0) & 0xff)
  return ':' + hexBytes(bytes)
}

/**
 * 生成 Intel HEX 格式
 */
export function generateIntelHex(data, baseAddr = 0, { ranges, startAddr, startSegment } = {}) {
  const lines = []
  let currentUpper
  for (const [addr, chunk] of firmwareChunks(data, baseAddr, ranges)) {
    const upper = addr >>> 16
    if (upper !== currentUpper) {
      lines.push(intelRecord(0, 4, addressBytes(upper, 2)))
      currentUpper = upper
    }
    lines.push(intelRecord(addr, 0, chunk))
  }
  if (startSegment) {
    lines.push(intelRecord(0, 3, startSegment))
  } else if (startAddr != null) {
    lines.push(intelRecord(0, 5, addressBytes(checkAddressRange(startAddr, 1), 4)))
  }
  lines.push(':00000001FF')
  return lines.join('\n')
}

function srecRecord(type, addr, width, data = []) {
  const bytes = [width + data.length + 1, ...addressBytes(addr, width), ...data]
  bytes.push(~bytes.reduce((sum, byte) => sum + byte, 0) & 0xff)
  return type + hexBytes(bytes)
}

/**
 * 生成 Motorola S-Record (S19) 格式
 */
export function generateSrec(data, baseAddr = 0, { ranges, startAddr = 0 } = {}) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const lines = [srecRecord('S0', 0, 2, new TextEncoder().encode('HDR'))]
  const maxAddr = Math.max(baseAddr + bytes.length - 1, checkAddressRange(startAddr, 1))
  const width = maxAddr <= 0xffff ? 2 : maxAddr <= 0xffffff ? 3 : 4
  const type = width === 2 ? 'S1' : width === 3 ? 'S2' : 'S3'
  const endType = width === 2 ? 'S9' : width === 3 ? 'S8' : 'S7'
  for (const [addr, chunk] of firmwareChunks(bytes, baseAddr, ranges)) {
    lines.push(srecRecord(type, addr, width, chunk))
  }
  lines.push(srecRecord(endType, startAddr, width))
  return lines.join('\n')
}

/**
 * Hex ↔ Base64
 */
export function hexToBase64(hexStr) {
  const cleaned = hexStr.replace(/\s/g, '')
  if (!/^[0-9A-Fa-f]*$/.test(cleaned) || cleaned.length % 2 !== 0) {
    throw new Error('无效的十六进制字符串')
  }
  const bytes = new Uint8Array(cleaned.length / 2)
  for (let i = 0; i < cleaned.length; i += 2) {
    bytes[i / 2] = parseInt(cleaned.slice(i, i + 2), 16)
  }
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

export function base64ToHex(b64) {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return [...bytes].map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
}

/**
 * 生成 C 数组代码
 */
export function generateCArray(data, name, dtype, perLine) {
  name = name || 'data'
  dtype = dtype || 'uint8_t'
  perLine = perLine || 16
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const lines = [`const ${dtype} ${name}[${bytes.length}] = {`]
  for (let i = 0; i < bytes.length; i += perLine) {
    const chunk = [...bytes.slice(i, Math.min(i + perLine, bytes.length))]
    lines.push('    ' + chunk.map(b => '0x' + b.toString(16).toUpperCase().padStart(2, '0')).join(', ') + ',')
  }
  lines.push('};')
  return lines.join('\n')
}

/**
 * 搜索匹配 — Hex模式支持 ?? 通配符
 * @returns {number[]} 匹配的偏移量数组
 */
export function searchHex(data, pattern) {
  const cleaned = pattern.replace(/\s/g, '')
  if (cleaned.length % 2 !== 0) {
    throw new Error('Invalid hex search pattern')
  }
  const tokens = []
  for (let i = 0; i < cleaned.length; i += 2) {
    const tok = cleaned.slice(i, i + 2).toUpperCase()
    if (tok !== '??' && !/^[0-9A-F]{2}$/.test(tok)) {
      throw new Error('Invalid hex search pattern')
    }
    tokens.push(tok === '??' ? null : parseInt(tok, 16))
  }
  if (!tokens.length) return []

  const results = []
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  for (let i = 0; i <= bytes.length - tokens.length; i++) {
    let match = true
    for (let j = 0; j < tokens.length; j++) {
      if (tokens[j] !== null && bytes[i + j] !== tokens[j]) {
        match = false
        break
      }
    }
    if (match) results.push(i)
  }
  return results
}

export function searchAscii(data, pattern) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const search = new TextEncoder().encode(pattern)
  const results = []
  for (let i = 0; i <= bytes.length - search.length; i++) {
    let match = true
    for (let j = 0; j < search.length; j++) {
      if (bytes[i + j] !== search[j]) { match = false; break }
    }
    if (match) results.push(i)
  }
  return results
}
