import Big from 'big.js'

// Qm.n 另有一个符号位。分母最大为 2^31，精确表示需要 31 位小数。
const Decimal = Big()
Decimal.DP = 31

function format(m, n) {
  if (![m, n].every(v => Number.isInteger(v) && v >= 0 && v <= 31)) {
    throw new RangeError('整数位和小数位应为 0 到 31 的整数')
  }
  const limit = 1n << BigInt(m + n)
  return { limit, scale: 2 ** n, bits: m + n + 1 }
}

export function floatToQ(value, m, n) {
  const { limit, scale } = format(m, n)
  const text = String(value).trim()
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
    throw new TypeError('请输入有效的十进制数')
  }
  const scaled = new Decimal(text.replace(/^\+/, '')).times(scale)
  // 保留原有 Math.round 的中点规则，负半数向正方向舍入。
  let rounded = scaled.round(0)
  if (rounded.lt(0) && scaled.minus(rounded).eq('0.5')) rounded = rounded.plus(1)
  if (rounded.gte(String(limit))) return { value: limit - 1n, clamped: true }
  if (rounded.lt(String(-limit))) return { value: -limit, clamped: true }
  return { value: BigInt(rounded.toFixed()), clamped: false }
}

export function qToFloat(qValue, m, n) {
  const { limit, scale, bits } = format(m, n)
  const text = String(qValue).trim()
  if (!/^(?:[+-]?\d+|0x[0-9a-f]+)$/i.test(text)) {
    throw new TypeError('Q 值应为十进制整数或 0x 开头的十六进制数')
  }
  const raw = BigInt(text)
  if (raw < -limit || raw >= 2n * limit) throw new RangeError(`Q 值超出 ${bits} 位范围`)
  return new Decimal(String(BigInt.asIntN(bits, raw))).div(scale).toFixed()
}

export function qToHex(qValue, bits) {
  return '0x' + BigInt.asUintN(bits, BigInt(qValue)).toString(16).toUpperCase().padStart(Math.ceil(bits / 4), '0')
}

export function qRange(m, n) {
  const { limit, scale } = format(m, n)
  return {
    min: -(2 ** m),
    max: new Decimal(String(limit - 1n)).div(scale).toFixed(),
    resolution: 1 / scale,
  }
}
