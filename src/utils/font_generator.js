/**
 * 点阵字库生成算法
 * 使用 Canvas 渲染字符并提取像素点阵
 */

export const SCAN_DESCRIPTIONS = {
  逐列: '每列从上到下，取完一列再向右',
  逐行: '每行从左到右，取完一行再向下',
  行列: '横取 8 点，向下逐行，取完再向右',
  列行: '竖取 8 点，向右逐列，取完再向下',
}
export const SCAN_MODES = Object.keys(SCAN_DESCRIPTIONS)

// PCtoLCD2002 的行列、列行按 8 点分组，列行 + LSB 对应 SSD1306 的分页布局。
export function forEachBitmapPixel(size, { scanMode = '逐列', lsbFirst = true }, visit) {
  const vertical = scanMode === '逐列' || scanMode === '列行'
  const grouped = scanMode === '行列' || scanMode === '列行'
  const bytesPerLine = Math.ceil(size / 8)
  for (let line = 0; line < size; line++) {
    for (let offset = 0; offset < size; offset++) {
      const group = Math.floor(offset / 8)
      const index = grouped ? group * size + line : line * bytesPerLine + group
      const bit = offset % 8
      const mask = lsbFirst ? 1 << bit : 0x80 >> bit
      if (vertical) visit(line, offset, index, mask)
      else visit(offset, line, index, mask)
    }
  }
}

export function decodeFontText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\s/g, '')
  } catch {
    throw new Error('文件包含无效的 UTF-8 字节，请先转为 UTF-8 再加载')
  }
}

export function fontCharError(chars) {
  for (const c of chars) {
    const code = c.codePointAt(0)
    if (code > 0xffff || (code >= 0xd800 && code <= 0xdfff)) {
      return `16 位字库索引不支持 U+${code.toString(16).toUpperCase()}（${c}），请仅使用 Unicode 基本多文种平面（BMP）字符`
    }
    if (c.length !== 1) return '每个字模只支持一个字符'
  }
  return ''
}

function sortedFontChars(fontData) {
  const chars = Object.keys(fontData)
  const error = fontCharError(chars)
  if (error) throw new Error(error)
  return chars.sort()
}

/**
 * 生成单个字符的点阵数据
 * @param {string} char - 单个字符
 * @param {number} size - 分辨率 (12/16/24/32)
 * @param {object} opts - { negative, scanMode, lsbFirst, fontFamily, bold, xOffset, yOffset, threshold }
 * @returns {number[]} 字节数组
 */
export function generateBitmap(char, size, opts = {}) {
  const {
    negative = true,
    fontFamily = '"SimSun", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif',
    bold = false,
    xOffset = 0,
    yOffset = 0,
    threshold = 128,
  } = opts
  const thresholdValue = Math.max(0, Math.min(255, Number(threshold) || 0))

  // 离屏 Canvas 渲染字符
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')

  // 黑底白字（阴码用白色画字，像素=1表示亮点）
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, size, size)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${fontFamily}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(char, size / 2 + Number(xOffset || 0), size / 2 + Number(yOffset || 0))

  // 读取像素
  const imageData = ctx.getImageData(0, 0, size, size)
  const pixels = imageData.data

  const bitmap = new Array(size * Math.ceil(size / 8)).fill(0)
  forEachBitmapPixel(size, opts, (x, y, index, mask) => {
    const idx = (y * size + x) * 4
    const bright = ((pixels[idx] + pixels[idx + 1] + pixels[idx + 2]) / 3) > thresholdValue
    if (negative ? bright : !bright) bitmap[index] |= mask
  })

  return bitmap
}

/**
 * 生成 C 头文件内容
 */
export function generateHeader(fontData, size, opts = {}) {
  const {
    negative = true,
    scanMode = '逐列',
    lsbFirst = true,
    fontFamily = '"SimSun", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif',
    bold = false,
    xOffset = 0,
    yOffset = 0,
    threshold = 128,
  } = opts
  const bytesPerChar = size * Math.ceil(size / 8)
  const arrayName = `font_cn_${size}`
  const macroPrefix = arrayName.toUpperCase()
  const guardName = `${macroPrefix}_H`
  const attrName = `${macroPrefix}_ATTR`
  const sortedChars = sortedFontChars(fontData)

  const formatType = negative ? '阴码' : '阳码'
  const bitOrder = lsbFirst ? '低位在前' : '高位在前'

  const lines = [
    '/*',
    ' * 汉字点阵字库 (适配 OLED/LCD)',
    ` * 字体大小: ${size}x${size} 像素`,
    ` * 每字符: ${bytesPerChar} 字节`,
    ` * 点阵格式: ${formatType}`,
    ` * 取模方式: ${scanMode}（${SCAN_DESCRIPTIONS[scanMode]}）`,
    ` * 取模方向: ${bitOrder}`,
    ` * 字体: ${fontFamily}${bold ? ' (粗体)' : ''}`,
    ` * 字形偏移: X=${xOffset}, Y=${yOffset}`,
    ` * 二值阈值: ${threshold}`,
    ' * 自动生成，请勿手动修改',
    ' */',
    '',
    `#ifndef ${guardName}`,
    `#define ${guardName}`,
    '',
    '#include <stdint.h>',
    '',
    `#ifndef ${attrName}`,
    `#define ${attrName}`,
    '#endif',
    '',
    `#define ${macroPrefix}_WIDTH  ${size}`,
    `#define ${macroPrefix}_HEIGHT ${size}`,
    `#define ${macroPrefix}_BYTES  ${bytesPerChar}`,
    `#define ${macroPrefix}_COUNT  ${sortedChars.length}`,
    '',
    '/* Unicode 索引表 (升序，支持二分查找) */',
    `static const uint16_t ${arrayName}_unicode[] ${attrName} = {`,
  ]

  for (let i = 0; i < sortedChars.length; i += 8) {
    const chunk = sortedChars.slice(i, i + 8)
    const vals = chunk.map(c => '0x' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))
    lines.push(`    ${vals.join(', ')},`)
  }

  lines.push('};', '', '/* 点阵数据 */', `static const uint8_t ${arrayName}_data[][${bytesPerChar}] ${attrName} = {`)

  for (const c of sortedChars) {
    const bitmap = fontData[c]
    const hex = bitmap.map(b => '0x' + b.toString(16).toUpperCase().padStart(2, '0')).join(', ')
    lines.push(`    {${hex}}, /* U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')} ${JSON.stringify(c)} */`)
  }

  lines.push('};', '', '/* 二分查找 */',
    `static inline const uint8_t* ${arrayName}_find(uint16_t unicode) {`,
    `    int32_t l = 0, r = ${macroPrefix}_COUNT - 1;`,
    '    while (l <= r) {',
    '        int32_t m = (l + r) >> 1;',
    `        uint16_t v = ${arrayName}_unicode[m];`,
    `        if (v == unicode) return ${arrayName}_data[m];`,
    '        if (v < unicode) l = m + 1; else r = m - 1;',
    '    }',
    '    return 0;',
    '}',
    '',
    `#endif /* ${guardName} */`,
  )

  return lines.join('\n')
}

/**
 * 生成二进制数据（索引+数据分离）
 */
export function generateBinary(fontData, size) {
  const sortedChars = sortedFontChars(fontData)
  const bytesPerChar = size * Math.ceil(size / 8)

  // 索引区：每个字符2字节 Unicode
  const indexSize = sortedChars.length * 2
  // 数据区
  const dataSize = sortedChars.length * bytesPerChar
  const totalSize = indexSize + dataSize
  const buf = new Uint8Array(totalSize)

  let off = 0
  // 写入索引
  for (const c of sortedChars) {
    const code = c.charCodeAt(0)
    buf[off++] = code & 0xFF
    buf[off++] = (code >> 8) & 0xFF
  }
  // 写入数据
  for (const c of sortedChars) {
    const bitmap = fontData[c]
    for (const b of bitmap) {
      buf[off++] = b
    }
  }

  return { buffer: buf, charCount: sortedChars.length, bytesPerChar, chars: sortedChars }
}

export const CHARSETS = {
  '默认常用': '你好世界电机电源数据参数配置设置状态显示模式运行停止启动错误警告正常完成速度位置角度温度电流电压功率频率时间距离方向控制零一二三四五六七八九十百千万毫微秒分钟小时度伏安瓦上下左右前后开关增减升降高低快慢大小正反顺逆菜单返回确认取消退出保存主页选项调节校准测试',
  '数字+字母': '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  '常用符号': '+-*/=<>≤≥≠.,:;!?@#$%^&()[]{}|\\"\'`~_',
  '常用单位': '℃°%‰μnpfmkMGT·ΩΔΣπ±→←↑↓√∞≈',
  '数字中文': '零一二三四五六七八九十百千万亿点负正第',
  '时间日期': '年月日时分秒星期周一二三四五六天今明昨前后上午下晚早',
}

export const FONT_SIZES = [12, 16, 24, 32]
export const FONT_FAMILIES = [
  { name: '宋体', value: 'SimSun' },
  { name: '微软雅黑', value: '"Microsoft YaHei"' },
  { name: '黑体', value: 'SimHei' },
  { name: '等线', value: 'DengXian' },
  { name: '苹方', value: '"PingFang SC"' },
  { name: 'Noto Sans CJK', value: '"Noto Sans CJK SC"' },
]
