import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const mapParser = require('../public/preload/map_parser.js')

test('IAR #7 按列读取带千位空格和空列的模块，优先采用文件末尾的内存统计', () => {
  const result = mapParser.parse(`# IAR ELF Linker V7.70 for ARM
*** MODULE SUMMARY
***
    Module                  ro code  ro data  rw data
    ------                  -------  -------  -------
    demo.o                    9 668    1 234    2 345
    buffer.o                                    1 024
    Total:                    9 668    1 234    3 369

*** ENTRY LIST
Entry                      Address   Size  Type      Object

  105 582 bytes of readonly  code memory
   20 882 bytes of readonly  data memory
   15 581 bytes of readwrite data memory`.replaceAll('\n', '\r\n'))

  assert.equal(result.formatType, 'IAR')
  assert.deepEqual(result.modules, [
    { name: 'demo.o', code: 9668, ro_data: 1234, rw_data: 2345, zi_data: 0 },
    { name: 'buffer.o', code: 0, ro_data: 0, rw_data: 1024, zi_data: 0 }
  ])
  const { code, roData, rwData, flashUsed, ramUsed } = result.totals
  assert.deepEqual([code, roData, rwData], [105582, 20882, 15581])
  assert.equal(flashUsed, 126464)
  assert.equal(ramUsed, 15581)
  assert.deepEqual(result.memoryRegions.map(region => region.used), [flashUsed, ramUsed])
  assert.ok(result.memoryRegions.every(region => region.length >= region.used))
})

test('IAR 没有文件末尾统计时读取 Grand Total，不重复统计库小计', () => {
  const { modules, totals } = mapParser.parse(`# IAR ELF Linker V9.20 for ARM
*** MODULE SUMMARY
    Module                  ro code  ro data  rw data
    ------                  -------  -------  -------
    main.o                    3'360      117    2'449
    Total:                    3'360      117    2'449
    Grand Total:              3'360      133    3'473`)
  assert.equal(modules.length, 1)
  assert.deepEqual([totals.code, totals.roData, totals.rwData], [3360, 133, 3473])
})

test('IAR 解读十六进制长度、分组地址和换行的符号名，保留未提供长度的条目', () => {
  const { symbols } = mapParser.parse(`# IAR ELF Linker V9.20 for ARM
*** ENTRY LIST
Entry                       Address   Size  Type      Object
-----                       -------   ----  ----      ------
main                     0x800'0189  0x100  Code  Gb  main.o [1]
long_dma_buffer_name_for_test
                        0x2000'0040   0x40  Data  Lc  io.o [1]
start                    0x800'0100         Code  Gb  boot.o [2]
tick                     0x20000004    0x4  Data  Gb  io.o [1]`)

  assert.deepEqual(symbols.map(s => [s.name, s.address, s.size, s.type, s.scope]), [
    ['main', 0x08000189, 256, '函数', 'Global'],
    ['long_dma_buffer_name_for_test', 0x20000040, 64, '变量', 'Local'],
    ['start', 0x08000100, 0, '函数', 'Global'],
    ['tick', 0x20000004, 4, '变量', 'Global']
  ])
  assert.equal(mapParser.getTopSymbols(symbols, 1)[0].name, 'main')
  const match = mapParser.findSymbolByAddress(symbols, 0x08000288)
  assert.equal(match.offset, 255)
  assert.ok(!match.isApproximate)
})

test('IAR 保留双下划线开头的代码和数据符号', () => {
  const { symbols } = mapParser.parse(`# IAR ELF Linker V7.70 for ARM
*** ENTRY LIST
Entry                      Address    Size  Type      Object
__aeabi_memcpy          0x08004001          Code  Gb  memcpy.o [1]
__dma_buffer            0x20000100    0x40  Data  Gb  io.o [2]
__stack_limit           0x20002000          --    Gb  - Linker created -`)
  assert.deepEqual(symbols.map(s => [s.name, s.address, s.size, s.type]), [
    ['__aeabi_memcpy', 0x08004001, 0, '函数'],
    ['__dma_buffer', 0x20000100, 64, '变量']
  ])
})

test('IAR 保留 Code Data Const 列顺序和十进制符号长度，缺少汇总时按模块求和', () => {
  const { totals, symbols } = mapParser.parse(`IAR Linker
*** MODULE SUMMARY
Module   Code   Data   Const
foo.o    9 668    1 234    2 345
bar.o    16       0        8
*** ENTRY LIST
foo  0x08000189  1 024  Code  Gb`)
  assert.deepEqual([totals.code, totals.roData, totals.rwData], [9684, 2353, 1234])
  assert.equal(symbols[0].size, 1024)
})

test('IAR 非定宽模块行不把数字拼到模块名或相邻列', () => {
  const { modules } = mapParser.parse(`IAR Linker
*** MODULE SUMMARY
Module ro code ro data rw data
foo.o 12 34 56
bar.o  1 024  0   4`)
  assert.deepEqual(modules, [
    { name: 'foo.o', code: 12, ro_data: 34, rw_data: 56, zi_data: 0 },
    { name: 'bar.o', code: 1024, ro_data: 0, rw_data: 4, zi_data: 0 }
  ])
})

test('IAR 忽略缺列的模块，保留静态常量的长度和作用域', () => {
  const { modules, symbols } = mapParser.parse(`*** MODULE SUMMARY
Module Code Data Const
incomplete.o  40  2
*** ENTRY LIST
lut  0x08000040  0x80  Const  St  filter.o [1]`)
  assert.deepEqual(modules, [])
  assert.deepEqual(symbols, [
    { name: 'lut', address: 0x08000040, section: '', size: 128, type: '常量', scope: 'Static' },
  ])
})
