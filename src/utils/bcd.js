/**
 * BCD码转换
 * 8421 BCD: 每4位代表一个十进制数字 (0-9)
 */

export function hexToBcd(hexStr) {
  const digits = hexStr.trim().replace(/^0x/i, '').replace(/\s/g, '')
  if (!/^\d+$/.test(digits)) return null
  return digits.replace(/^0+/, '') || '0'
}

export function bcdToHex(decStr) {
  const digits = decStr.replace(/\s/g, '')
  return /^\d+$/.test(digits) ? digits : null
}

export function hexToBcdBytes(hexStr) {
  const bcd = hexToBcd(hexStr)
  if (bcd === null) return null
  return bcd
}

export function decToBcd(dec, digits) {
  const decStr = String(dec).padStart(digits || 0, '0')
  return bcdToHex(decStr)
}

export function bcdToDec(bcdHex) {
  const dec = hexToBcd(bcdHex)
  if (dec === null) return null
  return parseInt(dec, 10)
}

export function isValidBcdByte(byte) {
  return ((byte >> 4) <= 9) && ((byte & 0x0F) <= 9)
}
