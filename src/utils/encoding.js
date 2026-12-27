import { bytesToHex } from './charenc.js'

// 输入框中的字符串已是 Unicode。分别按源编码、目标编码往返，避免把源字节按另一种编码解读。
export async function convertText(services, input, from, to) {
  const source = await services.encodeText(input, from)
  const text = await services.decodeText(source, from)
  if (text !== input) throw new Error(`源编码 ${from} 无法表示输入中的部分字符`)
  const output = await services.encodeText(text, to)
  const result = await services.decodeText(output, to)
  if (result !== text) throw new Error(`目标编码 ${to} 无法表示输入中的部分字符`)
  return { text: result, hex: bytesToHex(output) }
}

export function isBatchInput(path) {
  return /\.(c|h|cpp|hpp|s|txt|md|json|xml|html|css|js|py|java)$/i.test(path)
    && !/_utf8\.\w+$/i.test(path)
}

export async function saveConvertedText(services, path, text, encoding) {
  const target = path.replace(/(\.\w+)?$/, `_${encoding}$1`)
  const bytes = await services.encodeText(text, encoding)
  return services.writeFile(target, bytes, { overwrite: false })
}

export async function convertBatchFile(services, file, sourceEncoding = '') {
  const bytes = await services.readFileBuffer(file)
  // 目录中可能混有已转换的 UTF-8。无 BOM 的 UTF-16 需按用户指定的字节序解读。
  if (!/^utf16/.test(sourceEncoding)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      return null
    } catch {
      // 非 UTF-8，继续按指定编码或检测结果处理。
    }
  }
  let encoding = sourceEncoding
  if (!encoding) {
    const detected = await services.detectEncoding(bytes)
    encoding = detected.encoding
    // 短 GBK 可能被高置信度地误判为西文编码，不能单靠分值决定写出。
    if (!/^(gb2312|gbk|gb18030|utf-16(le|be)?)$/i.test(encoding) || detected.confidence < 0.99) {
      return { enc: encoding || '未知', status: '编码不确定，已跳过，请指定源编码' }
    }
  }
  const text = await services.decodeText(bytes, encoding)
  if (text.includes('\uFFFD')) return { enc: encoding, status: '解码出现替换字符，已跳过' }
  const saved = await saveConvertedText(services, file, text, 'utf8')
  return { enc: encoding, status: saved ? '已转换' : '目标已存在，已跳过', saved }
}
