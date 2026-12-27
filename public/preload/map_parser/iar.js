/**
 * IAR MAP 文件解析器
 * uTools preload 脚本，遵循 CommonJS 规范
 */
const { computeTotals, createInferredRegions } = require('./utils')

// IAR 7 使用空格分组，IAR 9 使用撇号分组。地址和符号长度可带 0x 前缀。
function parseIARNumber(value) {
  return Number(value.replace(/['\s]/g, ''))
}

function parseModule(line, columns) {
  const row = line.trim().match(/^(.+?)\s+(\d[\d' \t]*)$/)
  if (!row) return null
  const [, name, values] = row

  if (columns) {
    // ILINK 的数字右对齐，零值可留空。按表头位置切列，保留缺失的中间列。
    const [codeStart, roStart, rwStart] = columns
    const cells = [line.slice(codeStart, roStart), line.slice(roStart, rwStart), line.slice(rwStart)].map(s => s.trim())
    if (line.slice(0, codeStart).trim() === name && cells.every(cell => !cell || /^\d+(?:[ ']\d{3})*$/.test(cell))) {
      const [code, ro_data, rw_data] = cells.map(parseIARNumber)
      return { name, code, ro_data, rw_data, zi_data: 0 }
    }
  }

  // 非定宽表的三个数字必须各自完整，只有单个空格或撇号后接三位数字才属于同一数。
  const match = values.match(/^(\d+(?:[ ']\d{3})*)\s+(\d+(?:[ ']\d{3})*)\s+(\d+(?:[ ']\d{3})*)$/)
  if (!match) return null
  const [code, second, third] = match.slice(1).map(parseIARNumber)
  // 旧表头为 Code Data Const，ILINK 为 ro code / ro data / rw data。
  return { name, code, ro_data: columns ? second : third, rw_data: columns ? third : second, zi_data: 0 }
}

function parseEntry(line) {
  const match = line.match(/^(.+?)\s+(0x[\da-f']+)(?:\s+(0x[\da-f']+|\d+(?:[ ']\d{3})*))?(?:\s+(\S+)\s+(\S+))?(?:\s.*)?$/i)
  if (!match) return null
  const [, name, address, size, kind, visibility] = match
  if (name.startsWith('__') && !/^(Code|Data|Const)$/i.test(kind)) return null

  let type = '数据'
  if (/^Code$/i.test(kind)) type = '函数'
  if (/^Data$/i.test(kind)) type = '变量'
  if (/^Const$/i.test(kind)) type = '常量'

  let scope = 'Global'
  if (/^(Lc|Local)$/i.test(visibility)) scope = 'Local'
  if (/^(St|Static)$/i.test(visibility)) scope = 'Static'

  return {
    name,
    address: parseIARNumber(address),
    size: size ? parseIARNumber(size) : 0,
    section: '',
    type,
    scope
  }
}

function parseIAR(content) {
  const symbols = []
  const modules = []
  const summary = {}
  let section = ''
  let columns
  let grandTotal
  const lines = content.split(/\r?\n/)

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const text = line.trim()
    if (!text || /^[*=-]+$/.test(text)) continue

    if (text.startsWith('***')) {
      section = text.replace(/^\*+|\*+$/g, '').trim().toUpperCase()
      continue
    }

    const memory = text.match(/^([\d' ]+)\s+bytes? of (readonly|readwrite)\s+(code|data) memory\b/i)
    if (memory) {
      const [, value, access, kind] = memory
      if (/^readonly$/i.test(access)) {
        summary[/^code$/i.test(kind) ? 'code' : 'roData'] = parseIARNumber(value)
      } else if (/^data$/i.test(kind)) {
        summary.rwData = parseIARNumber(value)
      }
      continue
    }

    if (section === 'MODULE SUMMARY') {
      if (/^Module\s+/i.test(text)) {
        const header = line.toLowerCase()
        columns = ['ro code', 'ro data', 'rw data'].map(label => header.indexOf(label))
        if (columns.includes(-1)) columns = null
        continue
      }
      if (columns === undefined || /^Total:/i.test(text)) continue

      const row = parseModule(line, columns)
      if (!row) continue
      if (/^Grand Total:$/i.test(row.name)) {
        grandTotal = { code: row.code, roData: row.ro_data, rwData: row.rw_data }
      } else {
        modules.push(row)
      }
    } else if (section === 'ENTRY LIST') {
      // 长符号名独占上一行，地址、大小和类型在下一行。
      const entry = /^0x/i.test(text) ? lines[i - 1].trim() + ' ' + text : text
      const symbol = parseEntry(entry)
      if (symbol) symbols.push(symbol)
    }
  }

  // 尾部统计优先，其次为 Grand Total，最后才从模块累加。
  const totals = { ...computeTotals([], modules, []), ...grandTotal, ...summary }
  // IAR 的 RW 包含栈、零初始化区等，初始化镜像已计入只读区。
  totals.flashUsed = totals.code + totals.roData
  totals.ramUsed = totals.rwData
  const memoryRegions = createInferredRegions(totals.flashUsed, totals.ramUsed)
  totals.flashTotal = memoryRegions[0].length
  totals.ramTotal = memoryRegions[1].length

  return { formatType: 'IAR', symbols, sections: [], modules, memoryRegions, totals }
}

module.exports = { parseIAR }
