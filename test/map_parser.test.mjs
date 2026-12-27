import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const mapParser = require('../public/preload/map_parser.js')

test('空输入和未识别的文件均返回完整的空分析结果', () => {
  for (const content of ['', null, 123, 'No linker output']) {
    assert.equal(mapParser.detectFormat(content), 'GCC')
    assert.deepEqual(mapParser.parse(content), {
      formatType: 'GCC', symbols: [], sections: [], modules: [], memoryRegions: [],
      totals: {
        code: 0, roData: 0, rwData: 0, ziData: 0,
        flashTotal: 0, flashUsed: 0, ramTotal: 0, ramUsed: 0,
      },
    })
  }
})

test('GNU ld 自定义段按内存区权限归类，区间外的符号不计入 Flash 或 RAM', () => {
  const { sections, symbols, modules, memoryRegions, totals } = mapParser.parse(`
Memory Configuration
FLASH  0x08000000 0x1000 xr
RAM    0x20000000 0x0800 xrw
Linker script and memory map
.config         0x08000000 0x20
 .cfg.settings  0x08000000 0x20 io.o
                0x08000000 settings
.shared         0x20000000 0x08 load address 0x08000020
 .sh.state      0x20000000 0x08 io.o
                0x20000000 state
.reserved       0x20000800 0x04
                0x20000800 marker
`)
  assert.deepEqual(sections.map(s => [s.name, s.type, s.attributes]), [
    ['.config', '只读数据', 'RO'], ['.shared', '数据', 'RW'], ['.reserved', '其他', ''],
  ])
  assert.deepEqual(symbols.map(s => [s.name, s.type, s.size]), [
    ['settings', '变量', 32], ['state', '变量', 8], ['marker', '其他', 0],
  ])
  assert.deepEqual(modules, [{ name: 'io.o', code: 0, ro_data: 32, rw_data: 8, zi_data: 0 }])
  assert.deepEqual(memoryRegions.map(r => r.used), [40, 8])
  assert.deepEqual([totals.flashUsed, totals.ramUsed], [40, 8])
})

test('GNU ld 保留绝对符号及省略段名的对象，忽略链接指令、填充和空输入段', () => {
  const { symbols, modules, totals } = mapParser.parse(`
Linker script and memory map
                0x20010000 _estack
LOAD startup.o
.text           0x08000000 0x20
                0x08000000 0x10 startup.o
                0x08000000 reset
 .text.empty    0x08000010 0x00 empty.o
 .gnu.linkonce.t.main 0x08000010 0x08 main.o
                0x08000010 main
 .text          0x08000018 0x08 .
 *fill*         0x08000018 0x08
                0x08000020 .=ALIGN(4)
                0x08000020 PROVIDE (end = .)
                0x00000000 0x00000000
                0x00000001 1234
.discarded
OUTPUT(app.elf elf32-littlearm)
`)
  assert.deepEqual(symbols.map(s => [s.name, s.section, s.type]), [
    ['_estack', '', '其他'], ['reset', '.text', '函数'], ['main', '.text', '函数'],
  ])
  assert.deepEqual(modules.map(m => [m.name, m.code]), [['startup.o', 16], ['main.o', 8]])
  assert.equal(totals.flashUsed, 32)
})

test('Keil 仅从全局表补录缺少长度的符号，去重且不纳入大符号排名', () => {
  const { symbols } = mapParser.parse(`
ARM Linker, 6.18
Local Symbols
    private_label   0x08000000   Label
Global Symbols
    Module Name    Value
    -----           -----       ----
    Image$$RW$$Base 0x20000000   Number         0  ABSOLUTE
    main            0x08000001   Thumb Code   32  main.o(.text)
    main            0x08000001   Label
    next_handler    0x08000020   Label
    __Vectors       0x08000000   Label
    Image$$RO$$Base  0x08000000   Label
    flags           0x20000000   Static Data   4  main.o(.data)
`)
  assert.equal(symbols.length, 3)
  assert.deepEqual(symbols[1], {
    name: 'next_handler', address: 0x08000020, size: 0, section: '', type: '函数', scope: 'Global',
  })
  assert.equal(symbols[2].scope, 'Local')
  assert.deepEqual(mapParser.getTopSymbols(symbols).map(s => s.name), ['main', 'flags'])
})

test('Keil 仅有模块明细时累计各列占用并向上推算容量', () => {
  const { memoryRegions, totals } = mapParser.parse(`
Image component sizes
Code (inc. data) RO Data RW Data ZI Data Debug Object Name
-----  --------- ------- ------- ------- ----- -----------
65536  0  0  0  0      0  boot.o
    0  0  8  4  32768  0  io.o
Object Totals
(incl. Generated)
`)
  assert.deepEqual(totals, {
    code: 65536, roData: 8, rwData: 4, ziData: 32768,
    flashTotal: 131072, flashUsed: 65548, ramTotal: 65536, ramUsed: 32772,
  })
  assert.deepEqual(memoryRegions.map(r => r.used), [65548, 32772])
})

test('Keil 组件总计均为零时从载入区和执行区读取实际占用', () => {
  const { totals } = mapParser.parse(`
ARM Linker, 6.18
Memory Map of the image
  Load Region LR_IROM1 (Base: 0x08000000, Size: 0x90, Max: 0x1000)
  Execution Region RW_IRAM1 (Base: 0x20000000, Size: 0x20, Max: 0x800)
Image component sizes
  0  0  0  0  0  0  Grand Totals
`)
  assert.deepEqual([totals.flashUsed, totals.ramUsed], [144, 32])
})

test('parses GNU ld output sections without double counting input sections', () => {
  const content = `
Memory Configuration

Name             Origin             Length             Attributes
RAM              0x20000000         0x00020000         xrw
FLASH            0x08000000         0x00100000         xr
*default*        0x00000000         0xffffffff

Linker script and memory map

.isr_vector     0x08000000      0x188
 *(.isr_vector)
 .isr_vector    0x08000000      0x188 startup.o
                0x08000000                g_pfnVectors

.text           0x08000190      0x100
 *(.text)
 .text          0x08000190       0x40 crtbegin.o
 .text.main     0x080001d0       0xc0 main.o
                0x080001d0                main

.rodata         0x08000290       0x20
 *(.rodata*)
 .rodata.str1.4
                0x08000290       0x20 main.o

.data           0x20000000       0x10 load address 0x080002b0
 *(.data*)
 .data          0x20000000       0x10 main.o
                0x20000000                counter

.bss            0x20000010       0x30 load address 0x080002c0
 *(.bss*)
 .bss.buffer    0x20000010       0x30 main.o
                0x20000010                buffer
`

  const parsed = mapParser.parse(content)

  assert.equal(parsed.formatType, 'GCC')
  assert.deepEqual(parsed.sections.map((section) => section.name), [
    '.isr_vector',
    '.text',
    '.rodata',
    '.data',
    '.bss',
  ])
  assert.equal(parsed.totals.code, 0x188 + 0x100)
  assert.equal(parsed.totals.roData, 0x20)
  assert.equal(parsed.totals.rwData, 0x10)
  assert.equal(parsed.totals.ziData, 0x30)
  assert.equal(parsed.totals.flashUsed, 0x188 + 0x100 + 0x20 + 0x10)
  assert.equal(parsed.totals.ramUsed, 0x10 + 0x30)
  assert.ok(parsed.modules.find((module) => module.name === 'main.o'))
  const counter = parsed.symbols.find(sym => sym.name === 'counter')
  assert.equal(counter.type, '变量')
  assert.equal(counter.size, 0, '没有独立输入段时不将整个 .data 的大小赋给变量')
})

test('GNU ld 识别单行和换行的独立输入段，并按实际类型列出大符号', () => {
  const parsed = mapParser.parse(`
Linker script and memory map
.text           0x08004000       0x24
 .text.startup.main
                0x08004000       0x14 firmware.o
                0x08004000                main
 .rodata.palette
                0x08004014       0x10 firmware.o
                0x08004014                palette
.data           0x20000000        0x4 load address 0x08004024
 .data.counter  0x20000000        0x4 firmware.o
                0x20000000                counter
.bss            0x20000004     0x1000
 .bss.buffer    0x20000004     0x1000 firmware.o
                0x20000004                buffer
.ARM.attributes
                0x00000000       0x2e
 .ARM.attributes
                0x00000000       0x2e firmware.o
`)
  assert.deepEqual(mapParser.getTopSymbols(parsed.symbols).map(s => [s.name, s.type, s.size]), [
    ['buffer', '变量', 4096],
    ['main', '函数', 20],
    ['palette', '变量', 16],
    ['counter', '变量', 4],
  ])
  assert.equal(parsed.modules[0].ro_data, 16)
  assert.equal(parsed.modules[0].code, 20)
  const match = mapParser.findSymbolByAddress(parsed.symbols, 0x20001003)
  assert.equal(match.name, 'buffer')
  assert.equal(match.offset, 4095)
  assert.ok(!match.isApproximate)
})

test('GNU ld 不从不匹配的输入段推断符号大小，保留显式大小', () => {
  const { symbols } = mapParser.parse(`
Linker script and memory map
.bss           0x20000000   0x30
 .bss.buf      0x20000000   0x20 main.o
               0x20000000        alias
               0x20000004        buf
 other         0x20000020    0x8
`)
  assert.deepEqual(symbols.map(s => [s.name, s.type, s.size]), [
    ['alias', '变量', 0],
    ['buf', '变量', 0],
    ['other', '变量', 8],
  ])
})

test('GNU ld 共享输入段不能用整个段长推断首个同名函数的大小', () => {
  // arm-none-eabi-nm -nS 显示 foo 与 bar 各 4 B，MAP 只给出了二者合计的 8 B。
  const { symbols } = mapParser.parse(`
Linker script and memory map
.text           0x00000000       0x14
 .text.foo      0x00000000        0x8 sample.o
                0x00000000                foo
                0x00000004                bar
 .text.module_entry
                0x00000008        0xc sample.o
                0x00000008                module_entry
`)
  assert.deepEqual(symbols.map(s => [s.name, s.size]), [['foo', 0], ['bar', 0], ['module_entry', 12]])
  assert.deepEqual(mapParser.getTopSymbols(symbols).map(s => s.name), ['module_entry'])
  const match = mapParser.findSymbolByAddress(symbols, 4)
  assert.equal(match.name, 'bar')
  assert.equal(match.offset, 0)
  assert.equal(match.isApproximate, true)
})

test('GNU ld 使用明确的格式标志，统计换行输出段，排除零地址上的调试信息', () => {
  // Arm GNU Toolchain 16.2.Rel1 实编片段，ld --print-memory-usage 为 FLASH 24 B、RAM 2568 B。
  const parsed = mapParser.parse(`
Memory Configuration
Name             Origin             Length             Attributes
FLASH            0x00000000         0x00040000         xr
RAM              0x20000000         0x00010000         xrw

Linker script and memory map

.text           0x00000000       0x14
 .text.foo      0x00000000        0x8 sample.o
                0x00000000                foo
                0x00000004                bar
 .text.module_entry
                0x00000008        0xc sample.o
                0x00000008                module_entry
.data           0x20000000        0x4 load address 0x00000014
 .data.counter  0x20000000        0x4 sample.o
                0x20000000                counter
.bss            0x20000004      0x400 load address 0x00000018
 .bss.buffer    0x20000004      0x400 sample.o
                0x20000004                buffer
._user_heap_stack
                0x20000404      0x604 load address 0x00000018
                0x20000408                        . = ALIGN (0x8)
 *fill*         0x20000404        0x4
                0x20000a08                        . = (. + 0x600)
 *fill*         0x20000408      0x600
.debug_info     0x00000000       0xb7
 .debug_info    0x00000000       0xb7 sample.o
.debug_rnglists
                0x00000000       0x1f
 .debug_rnglists
                0x00000000       0x1f sample.o
.comment        0x00000000       0x45
 .comment       0x00000000       0x45 sample.o
.ARM.attributes
                0x00000000       0x2e
 .ARM.attributes
                0x00000000       0x2e sample.o
`)
  assert.equal(parsed.formatType, 'GCC')
  assert.deepEqual(parsed.symbols.map(s => s.name), ['foo', 'bar', 'module_entry', 'counter', 'buffer'])
  assert.deepEqual(parsed.sections.map(s => s.name), ['.text', '.data', '.bss', '._user_heap_stack'])
  assert.equal(parsed.sections.at(-1).loadAddress, 0x18)
  assert.deepEqual([parsed.totals.flashUsed, parsed.totals.ramUsed], [24, 2568])
  assert.deepEqual(parsed.memoryRegions.map(r => r.used), [24, 2568])
  assert.deepEqual(parsed.modules, [{ name: 'sample.o', code: 20, ro_data: 0, rw_data: 4, zi_data: 1024 }])
})

test('Keil 保留局部变量，用 Thumb 指令地址反查函数的首尾字节', () => {
  const { symbols } = mapParser.parse(`
ARM Linker, 6.18
Local Symbols
    Symbol Name                              Value     Ov Type        Size  Object(Section)
    main.c                                   0x00000000   Number         0  main.o ABSOLUTE
    .text                                    0x08000100   Section      256  main.o(.text)
    my_buffer                                0x20000001   Data          16  main.o(.bss)
Global Symbols
    main                                     0x08000101   Thumb Code   256  main.o(.text)
`)
  assert.deepEqual(symbols.map(s => [s.name, s.address, s.scope]), [
    ['my_buffer', 0x20000001, 'Local'],
    ['main', 0x08000101, 'Global']
  ])
  assert.equal(mapParser.findSymbolByAddress(symbols, 0x080000ff), null)
  for (const offset of [0, 1, 255]) {
    const match = mapParser.findSymbolByAddress(symbols, 0x08000100 + offset)
    assert.equal(match.name, 'main')
    assert.equal(match.address, 0x08000100)
    assert.equal(match.offset, offset)
    assert.ok(!match.isApproximate)
  }
  const end = mapParser.findSymbolByAddress(symbols, 0x08000200)
  assert.equal(end.isApproximate, true)
  assert.equal(end.offset, 256)
  assert.equal(mapParser.findSymbolByAddress(symbols, 0x20000001).name, 'my_buffer')
})

test('parses Keil symbol sizes as decimal values', () => {
  const content = `
ARM Linker, 6.18
Memory Map of the image

  Load Region LR_IROM1 (Base: 0x08000000, Size: 0x00001234, Max: 0x00040000, ABSOLUTE)
  Execution Region ER_IROM1 (Base: 0x08000000, Size: 0x00001000, Max: 0x00040000, ABSOLUTE)
  Execution Region RW_IRAM1 (Base: 0x20000000, Size: 0x00000200, Max: 0x00010000, ABSOLUTE)

Global Symbols

Symbol Name                              Value     Ov Type        Size  Object(Section)
main                                    0x08000101   Thumb Code   256  main.o(.text)
`

  const parsed = mapParser.parse(content)

  assert.equal(parsed.formatType, 'Keil')
  assert.equal(parsed.memoryRegions.find((region) => region.name === 'LR_IROM1')?.length, 0x40000)
  assert.equal(parsed.memoryRegions.find((region) => region.name === 'LR_IROM1')?.used, 0x1234)
  assert.equal(parsed.memoryRegions.find((region) => region.name === 'RW_IRAM1')?.length, 0x10000)
  assert.equal(parsed.symbols.find((symbol) => symbol.name === 'main')?.size, 256)
})

test('parses Keil ARMCC component totals and execution region capacities', () => {
  const content = `
Component: ARM Compiler 5.06 update 7 (build 960) Tool: armlink [4d3601]

Memory Map of the image

  Load Region LR_IROM1 (Base: 0x08000000, Size: 0x00004c9c, Max: 0x00010000, ABSOLUTE)

    Execution Region ER_IROM1 (Exec base: 0x08000000, Load base: 0x08000000, Size: 0x00004ba0, Max: 0x00010000, ABSOLUTE)

    Exec Addr    Load Addr    Size         Type   Attr      Idx    E Section Name        Object
    0x08000000   0x08000000   0x00000130   Data   RO            3    RESET               startup_stm32f10x_hd.o

    Execution Region RW_IRAM1 (Exec base: 0x20000000, Load base: 0x08004ba0, Size: 0x00001fc8, Max: 0x00010000, ABSOLUTE)

    Exec Addr    Load Addr    Size         Type   Attr      Idx    E Section Name        Object
    0x20000000   0x08004ba0   0x000000fc   Data   RW         3555    .data               shell.o
    0x200000fc   0x08004c9c   0x00001ecc   Zero   RW         3556    .bss                shell.o

Image component sizes

      Code (inc. data)   RO Data    RW Data    ZI Data      Debug   Object Name

       4480        246        413         88         48      41183   shell.o
        484        186         18          0         24      15049   main.o

    ----------------------------------------------------------------------
      13504       1826       1744        240       7880     429397   Object Totals

    ----------------------------------------------------------------------

      Code (inc. data)   RO Data    RW Data    ZI Data      Debug   Library Member Name

       2344        100          0          0          0        700   printfa.o
          0          0          0          8          0          0   mvars.o

    ----------------------------------------------------------------------
       4112        136          0         12          4       2440   Library Totals

    ----------------------------------------------------------------------

      Code (inc. data)   RO Data    RW Data    ZI Data      Debug   Library Name

       3042        136          0         12          0       1784   mc_w.l
       1066          0          0          0          0        656   mf_w.l

==============================================================================

      Code (inc. data)   RO Data    RW Data    ZI Data      Debug

     17616       1962       1744        252       7884     421797   Grand Totals
     17616       1962       1744        252       7884     421797   ELF Image Totals
     17616       1962       1744        252          0          0   ROM Totals

    Total RO  Size (Code + RO Data)                19360 (  18.91kB)
    Total RW  Size (RW Data + ZI Data)              8136 (   7.95kB)
    Total ROM Size (Code + RO Data + RW Data)      19612 (  19.15kB)
`

  const parsed = mapParser.parse(content)

  assert.equal(parsed.formatType, 'Keil')
  assert.equal(parsed.totals.code, 17616)
  assert.equal(parsed.totals.roData, 1744)
  assert.equal(parsed.totals.rwData, 252)
  assert.equal(parsed.totals.ziData, 7884)
  assert.equal(parsed.totals.flashUsed, 19612)
  assert.equal(parsed.totals.ramUsed, 8136)
  assert.equal(parsed.memoryRegions.find((region) => region.name === 'LR_IROM1')?.length, 0x10000)
  assert.equal(parsed.memoryRegions.find((region) => region.name === 'ER_IROM1')?.length, 0x10000)
  assert.equal(parsed.memoryRegions.find((region) => region.name === 'RW_IRAM1')?.length, 0x10000)
  assert.equal(parsed.memoryRegions.find((region) => region.name === 'RW_IRAM1')?.used, 0x1fc8)
  assert.equal(parsed.modules.find((module) => module.name === 'shell.o')?.code, 4480)
  assert.equal(parsed.modules.find((module) => module.name === 'Object Totals'), undefined)
  assert.equal(parsed.modules.find((module) => module.name === 'Library Totals'), undefined)
  assert.equal(parsed.modules.find((module) => module.name === 'mc_w.l'), undefined)
})

test('findSymbolByAddress 精确匹配', () => {
  const symbols = [
    { name: 'main', address: 0x08001000, size: 0x200, section: '.text' },
    { name: 'printf', address: 0x08002000, size: 0x100, section: '.text' }
  ]
  const result = mapParser.findSymbolByAddress(symbols, 0x08001100)
  assert.strictEqual(result.name, 'main')
  assert.strictEqual(result.offset, 0x100)
})

test('findSymbolByAddress 降级匹配', () => {
  const symbols = [
    { name: 'main', address: 0x08001000, size: 0, section: '.text' },
    { name: 'printf', address: 0x08002000, size: 0, section: '.text' }
  ]
  const result = mapParser.findSymbolByAddress(symbols, 0x08001500)
  assert.strictEqual(result.name, 'main')
  assert.strictEqual(result.offset, 0x500)
  assert.strictEqual(result.isApproximate, true)
})

test('findSymbolByAddress 降级匹配只选择 floor', () => {
  const symbols = [
    { name: 'after', address: 0x08002000, size: 0, section: '.text' },
    { name: 'before', address: 0x08001000, size: 0, section: '.text' }
  ]
  const result = mapParser.findSymbolByAddress(symbols, 0x08001500)
  assert.strictEqual(result.name, 'before')
  assert.strictEqual(result.offset, 0x500)
})

test('findSymbolByAddress 降级匹配 targetAddr 在所有符号之前', () => {
  const symbols = [
    { name: 'main', address: 0x08001000, size: 0, section: '.text' }
  ]
  const result = mapParser.findSymbolByAddress(symbols, 0x08000500)
  assert.strictEqual(result, null)
})

test('findSymbolByAddress 无匹配', () => {
  const result = mapParser.findSymbolByAddress([], 0x08001000)
  assert.strictEqual(result, null)
})

test('getTopSymbols 正常排序', () => {
  const symbols = [
    { name: 'small', size: 10 },
    { name: 'large', size: 100 },
    { name: 'medium', size: 50 }
  ]
  const result = mapParser.getTopSymbols(symbols, 20)
  assert.strictEqual(result.length, 3)
  assert.strictEqual(result[0].name, 'large')
  assert.strictEqual(result[0].rank, 1)
  assert.strictEqual(result[1].name, 'medium')
  assert.strictEqual(result[2].name, 'small')
})

test('getTopSymbols 过滤 size=0', () => {
  const symbols = [
    { name: 'valid', size: 100 },
    { name: 'zero', size: 0 }
  ]
  const result = mapParser.getTopSymbols(symbols, 20)
  assert.strictEqual(result.length, 1)
  assert.strictEqual(result[0].name, 'valid')
})

test('getTopSymbols 不足 20 个', () => {
  const symbols = [
    { name: 'a', size: 10 },
    { name: 'b', size: 20 }
  ]
  const result = mapParser.getTopSymbols(symbols, 20)
  assert.strictEqual(result.length, 2)
})

test('getTopSymbols 空列表', () => {
  const result = mapParser.getTopSymbols([], 20)
  assert.deepStrictEqual(result, [])
})

test('parseRemovedSections 正常解析 Keil 格式', () => {
  const content = `
Removing Unused input sections from the image.

  Removing startup_stm32f10x_hd.o(HEAP), (512 bytes).
  Removing stm32f10x_adc.o(i.ADC_DeInit), (100 bytes).
  Removing stm32f10x_adc.o(i.ADC_Init), (200 bytes).

  495 unused section(s) (total 18894 bytes) removed from the image.
`
  const result = mapParser.parseRemovedSections(content)
  assert.strictEqual(result.removedSections.length, 3)
  assert.strictEqual(result.removedSections[0].object, 'startup_stm32f10x_hd.o')
  assert.strictEqual(result.removedSections[0].name, 'HEAP')
  assert.strictEqual(result.removedSections[0].size, 512)
  assert.strictEqual(result.summary.count, 495)
  assert.strictEqual(result.summary.totalSize, 18894)
})

test('parseRemovedSections 无删除段', () => {
  const content = 'Some other content without removed sections'
  const result = mapParser.parseRemovedSections(content)
  assert.deepStrictEqual(result.removedSections, [])
  assert.strictEqual(result.summary, null)
})

test('parseRemovedSections 无链接器汇总行时按已识别的明细统计', () => {
  const result = mapParser.parseRemovedSections(`
Removing Unused input sections from the image.
  Removing a.o(.text), (512 bytes).
  Removing b.o(.text), (100 bytes).
`)
  assert.deepEqual(result.summary, { count: 2, totalSize: 612 })
})
