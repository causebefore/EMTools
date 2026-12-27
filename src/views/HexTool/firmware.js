import { parseFirmwareBytes } from '../../utils/hex_filetools.js'

export async function readFirmwareForConvert(path) {
  const bytes = await window.services.readFileBuffer(path)
  const parsed = parseFirmwareBytes(bytes, path)
  if (!parsed.data.length) throw new Error('文件中没有固件数据')
  return parsed
}

export function formatSize(bytes) {
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB'
  if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return bytes + ' B'
}

export function formatAddr(addr) {
  return '0x' + Number(addr || 0).toString(16).toUpperCase()
}

export function formatRange(start, end) {
  return `${formatAddr(start)} - ${formatAddr(end)}`
}
