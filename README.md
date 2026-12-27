# EMTools — 嵌入式开发工具箱

> uTools 插件，专为嵌入式工程师打造的日常工具集。把数据转换、校验计算、固件处理、字库生成、内存分析整合在一个面板里，敲几个关键字就能调出。

[![CI](https://img.shields.io/github/actions/workflow/status/causebefore/EMTools/ci.yml?branch=main&label=CI)](https://github.com/causebefore/EMTools/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

## 简介

EMTools 是一个集成在 uTools 里的嵌入式开发工具箱，包含数据转换、CRC/哈希计算、编码转换、Hex 编辑器、点阵字库生成器、MAP 文件分析器等实用工具。它旨在帮助工程师提高效率，减少在多个工具之间切换的麻烦。

欢迎 Star&Fork ：[https://github.com/causebefore/EMTools](https://github.com/causebefore/EMTools)

## 使用场景

嵌入式开发中，工程师频繁在数据手册、IDE、命令行和在线工具之间切换——查 ASCII 表、算 CRC、转大小端、解析 HEX 文件、生成点阵字库。EMTools 把这些操作整合到 uTools 里，Alt+Space 唤起，用完即走，不用再开浏览器翻在线工具。

## 核心功能

### Hex 工具

固件工程师最常用的工具。支持三种格式：

- **Hex 编辑器**：Canvas 渲染的十六进制网格，支持单击选中、双击编辑、修改标红。偏移地址栏 + 十六进制区 + ASCII 视图三栏布局
- **格式互转** 支持 Intel HEX、Motorola S19 和 Binary。基地址留空沿用原址，BIN 默认从 0 开始。基址和末字节地址须在 0 到 `0xFFFFFFFF` 之间。HEX 和 S19 另存时保留有效地址区间和执行入口，手动修改数据基址时不会自动平移入口。导出 BIN 时空洞补零。
- **搜索**：Hex 搜索支持 `??` 通配符模式（如搜索 `FF 00 ??`），ASCII 搜索支持纯文本
- **文件操作** 支持按字节偏移切片、指定值填充，以及按地址或顺序合并。按地址合并时，稀疏文件的空洞不会覆盖其他文件的数据。保存前会重新读取源文件，出现新冲突时暂停，请核对预览再决定是否继续。
- **未保存编辑** 在侧栏切换工具会保留 Hex 编辑内容。打开另一份固件前会提示确认是否放弃修改。
- **文件入口** 支持将 `.hex`、`.ihx`、`.bin`、`.s19`、`.srec`、`.mot` 文件拖入 uTools，选择「打开固件文件」即可载入编辑器。

### 点阵字库生成器

OLED/LCD 屏幕开发必备：

- **取模设置**：阴码/阳码、逐列/逐行/行列/列行四种扫描模式、LSB/MSB 位方向
- **分辨率**：支持 12×12、16×16、24×24、32×32
- **字形渲染**：可选字体（宋体/雅黑/黑体/等线/苹方）、粗体、偏移微调、二值阈值
- **实时预览**：Canvas 像素级预览，修改参数即时看到效果
- **内置字符集**：默认常用中文、数字字母、符号、单位、日期时间等
- **导出**：C 头文件（含二分查找函数）、二进制（索引+数据分离）
- **从文件加载** 请使用 UTF-8 文本。字库索引为 16 位，仅支持 Unicode 基本多文种平面（BMP），遇到超出范围的字符会提示并停止导出。

### MAP 文件分析器

![MAP 文件分析器_符号列表](docs/images/map-analyzer-symbols.png)
![MAP 文件分析器_模块统计](docs/images/map-analyzer-modules.png)

链接器生成的 MAP 文件动辄几百 KB，手动翻找符号和模块极其痛苦。MAP 分析器自动解析：

- **格式支持**：GCC/ARM LD、Keil MDK、IAR 三种编译器 MAP 格式，自动检测
- **解析引擎** 在本机的 Node.js 预加载层读取并解析 MAP 文件。
- **符号列表**：表格展示所有符号的名称、地址、大小、所属段、类型（函数/变量）、作用域。支持搜索和排序
- **模块统计** 列出各模块的代码、只读数据、读写数据和零初始化数据大小。
- **内存布局图**：Canvas 绘制 Flash 和 RAM 堆叠柱状图，Code（绿）、RO Data（蓝）、RW Data（橙）、ZI Data（紫）、空闲（灰），占比一目了然
- **模块柱状图** 按 Flash 占用降序展示前 20 个模块。
- **地址反查** 输入十六进制地址可查看符号和偏移量。无法精确定位时会标明近似匹配。
- **大符号** 按大小列出 Flash 和 RAM 中的前 20 个符号。GNU ld 未直接给出大小时，尝试匹配同名且同起始地址的独立输入段。大小无法确定的符号显示为 `—`，不参与排名。
- **死代码统计** 展示 Keil 链接器移除的输入段，优先采用链接器汇总，缺少汇总时按可解析的明细计算。

### 数据转换

![数据转换](docs/images/data-converter.png)

数据转换包含 11 个子页面。切换子页面会保留本次输入。

| 子功能     | 说明                                                        |
| ---------- | ----------------------------------------------------------- |
| 进制转换   | 2-36 进制任意互转                                           |
| IEEE 754   | 浮点数 ↔ 十六进制，单/双精度，符号/指数/尾数分解            |
| 位操作     | 支持 32 位和 64 位，按所选位宽截断，逻辑右移补零   |
| 字节序     | 大小端互转（16/32/64 位），字节反转                         |
| Q 格式     | Qm.n 的 m 和 n 分别支持 0–31，另有一位符号位。支持十进制整数、十六进制补码和饱和提示 |
| BCD 码     | BCD ↔ 十进制 ↔ 十六进制                                     |
| 时间戳     | Unix 时间戳 ↔ 日期，切换秒和毫秒保留原时刻，点击「当前」获取当前时间 |
| 字节数组   | Hex 字符串 → C 数组格式化                                   |
| ASCII 码表 | 128 字符参考表，搜索过滤                                    |
| 字符编码   | Unicode/UTF-8/UTF-16 编码 + 单字符转换 + 字符串批量转 ASCII |
| IP 地址    | IPv4、IPv6 地址转整数、十六进制和二进制                               |

### 校验计算

- **CRC 校验**：7 种预设（CRC-8、CRC-8/MAXIM、CRC-16/MODBUS、CRC-16/CCITT、CRC-16/XMODEM、CRC-32、CRC-32/MPEG-2），支持自定义参数（位宽/多项式/初始值/输入反转/输出反转/输出异或），一键生成查表法 C 代码
- **校验和与 CRC 输入** 按字节输入十六进制，用空格、换行或逗号分隔，例如 `01 02 FF` 或 `0x01, 0x02, 0xFF`。无效字节会标出位置并停止计算。
- **文件 CRC** 默认计算整个文件。偏移和长度以字节为单位，可用十进制或 `0x` 前缀的十六进制。长度留空时计算到文件末尾。
- **C 代码生成** 根据代码页选中的 CRC 预设生成查找表和计算函数，切换预设后自动更新。

### 哈希计算器

- **算法**：MD5、SHA-1、SHA-256、SHA-512
- **文本模式** 输入文本、Hex 或 Base64 后点击「计算」。修改输入、算法或编码时会清除旧结果。
- **文件模式**：Node.js crypto 流式计算，大文件无压力

### 编码转换

- **文本编解码** 支持 GBK、GB2312、GB18030、UTF-8、UTF-16 LE/BE、ISO-8859-1 和 ASCII。转换结果包括文本和目标编码的十六进制字节，无法表示的字符会触发提示。
- **文件检测** 使用 jschardet 推测源编码并显示置信度。短文本可能误判，可手动指定源编码，核对预览后另存为 UTF-8 或 UTF-16 LE。
- **批量转换** 递归扫描目录，在原文件旁生成带 `_utf8` 后缀的文件，保留原文件和已有目标。自动模式跳过 ASCII、UTF-8 和编码不确定的文件，仅处理检测置信度至少 99% 的 GB 系列和 UTF-16。短中文被误判时，可确认源编码后指定 GBK 等编码重试。手动指定 UTF-16 会按所选字节序读取整个目录，请先确认目录中文件编码一致。

### 位域计算器

- **可视化**：Canvas 渲染 8/16/32/64 位寄存器，每位可点击翻转。位域用不同颜色区分，虚线分隔，图例标注
- **模板加载**：内置 GPIO 控制寄存器模板，加载后自动着色
- **编辑**：直接在十六进制输入框中修改，或点击位翻转

## 安装

### 1. 使用 release 包安装

1. 安装 [uTools](https://u.tools)
2. 从 [Releases](https://github.com/causebefore/EMTools/releases) 下载可用的插件离线安装包，使用 uTools 安装
3. 或克隆仓库本地开发模式加载（见下方开发说明）

### 2. 在 uTools 中搜索安装

1. 打开 uTools，进入插件市场
2. 搜索 `嵌入式开发工具集`
3. 点击安装
   ![插件市场安装](docs/images/install.png)

## 使用方式

在 uTools 搜索框输入关键字直接唤起对应工具：

| 功能     | 输入关键词                                     |
| -------- | ---------------------------------------------- |
| 完整面板 | `emtools` `嵌入式工具箱` `工具箱`              |
| 数据转换 | `数据转换` `进制转换` `IEEE754` `大小端` `BCD` |
| 哈希计算 | `哈希` `hash` `MD5` `SHA` `SHA256`             |
| CRC 校验 | `CRC` `CRC校验` `CRC计算`                      |
| 编码转换 | `编码转换` `GBK` `UTF8转换`                    |
| 位域计算 | `位域` `寄存器` `bitfield` `位域计算`          |
| Hex 工具 | `Hex工具` `hex` `固件工具`                     |
| 点阵字库 | `字库` `点阵` `字库生成`                       |
| MAP 分析 | `MAP分析` `MAP` `内存分析`          |

将单个文件拖入 uTools 搜索框，选择对应指令即可打开。

- `.hex` `.ihx` `.bin` `.s19` `.srec` `.mot` → Hex 工具
- `.map` → MAP 分析器
- `.c` `.h` `.cpp` `.txt` 等文本文件 → 编码检测
- `.txt` → 也可选择「加载字符集文件」导入点阵字库生成器

## 技术架构

```txt
src/
├── views/           # 8 个工具页面，按需懒加载
├── components/      # 可复用组件（HexViewer Canvas 网格、RegisterVisualizer Canvas 寄存器）
├── utils/           # 纯 JS 算法模块，无 UI 依赖
public/
├── plugin.json      # uTools 插件配置（9 个 feature 入口）
└── preload/         # Node.js 预加载层
    ├── services.js  # 文件 I/O、crypto 哈希、编码转换桥接
    └── map_parser.js # GCC/Keil/IAR MAP 解析器
```

- **前端** Vue 3 + Vite，Q 格式使用 [big.js](https://github.com/MikeMcl/big.js) 实现十进制精确换算，许可证见 [big.js.txt](public/licenses/big.js.txt)。
- **预加载层**：Node.js（iconv-lite 编码转换、jschardet 编码检测、crypto 哈希）
- **测试** 使用 Node.js 原生 `node:test` 和 [Playwright](https://playwright.dev/docs/test-webserver) 的 Chromium 浏览器测试。
- **宿主**：uTools 插件体系（Electron + Chromium）

固件的有效地址区间与执行入口参考 [IntelHex](https://github.com/python-intelhex/intelhex)，MAP 的输入段、输出段与换行解析参考 [esp-idf-size](https://github.com/espressif/esp-idf-size/blob/master/esp_idf_size/mapfile.py) 和 [Arm Mbed memap](https://github.com/ARMmbed/mbed-os/blob/master/tools/memap.py)。字库的「列行」低位在前布局可对照 [Adafruit SSD1306](https://github.com/adafruit/Adafruit_SSD1306/blob/master/Adafruit_SSD1306.cpp)。这些参考项目无需安装。

## 开发

```bash
# 安装依赖（含 preload 子目录）
npm ci
npm --prefix public/preload ci

# 启动开发服务器
npm run dev          # http://localhost:5173

# 构建生产包
npm run build        # → dist/

# 单元测试。安装了 cc 时也会编译运行生成的 CRC 和字库代码
npm test

# 在 Node 26 下检查 JS 行覆盖率和函数覆盖率，两者均须达到 99%
npm run test:coverage

# 使用已安装的 Chrome 测试上面构建的 dist
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e

# 也可首次安装 Playwright 指定的 Chromium，随后执行页面回归测试
npx playwright install --only-shell chromium
npm run test:e2e
```

### 功能回归范围

CI 先在 Node 20 上运行测试、构建并用 Chromium 操作构建产物，再用 Node 26 统计 `src` 和 `public/preload` 下的项目 JS，计入未加载文件。行覆盖率和函数覆盖率分别设有 99% 门槛。Vue 单文件组件通过页面行为验证，不计入这两个百分比。

| 页面与入口 | 回归测试核对的结果 |
| --- | --- |
| [插件入口和侧栏](test/e2e/shell.spec.js) | 9 个命令入口、8 个侧栏工具、退出再进入、状态恢复、复制反馈和外链目标 |
| [数据转换](test/e2e/converters.spec.js) | 11 个标签页的转换结果、非法输入、边界值、ASCII 检索和跨标签状态 |
| [校验计算和哈希](test/e2e/files.spec.js) | 4 种校验和、CRC 参数与字节范围、生成与复制 C 代码、文本和文件哈希、异步结果失效 |
| [编码转换](test/e2e/files.spec.js) | 文本和目标字节、单文件检测与保存、混合目录、保留已有目标、部分失败后重试 |
| [位域计算](test/e2e/converters.spec.js) | 8–64 位寄存器、GPIO 模板、图例、悬停提示和[窄窗点击](test/e2e/tools.spec.js) |
| [Hex 工具](test/e2e/hex.spec.js) | 编辑、搜索、地址跳转、互转、切片填充、稀疏合并、冲突预览、拖动排序、取消和写入失败 |
| [点阵字库](test/e2e/tools.spec.js) | 文件入口、渲染控件、预览与 C 头文件，以及[字符集、BIN 索引和数据](test/e2e/files.spec.js) |
| [MAP 分析](test/e2e/map.spec.js) | GCC、Keil、IAR 的 7 个标签页，含符号筛选、图表尺寸与占比、地址反查、排名和移除段统计 |

以上 8 个工具共有 24 个标签页。新增命令、文件入口或标签页时，请同步更新清单断言，并为新功能增加操作和结果检查。页面测试模拟了 uTools 的唤起、文件选择和剪贴板接口。编码、校验、哈希、字库和 MAP 的部分用例通过打包后的预加载脚本读写隔离测试文件。原生拖入、系统对话框和剪贴板仍需在 uTools 桌面端验证。

开发时，在 uTools 开发者工具中加载 `public/plugin.json`，其中 `development.main` 指向 `http://localhost:5173`。文件读写和编码转换依赖 uTools 预加载脚本。

打包时先执行 `npm run build`，再用 uTools 开发者工具将 `dist/` 作为插件根目录，按[官方离线打包说明](https://www.u-tools.cn/docs/developer/basic/offline-plugin.html)生成安装包。

## 开源协作

欢迎通过 Issue 和 Pull Request 参与改进 EMTools。

默认开发分支为 `dev`，`main` 主要用于稳定版本发布与归档。

- 提交缺陷或需求前，请先阅读 [贡献指南](./CONTRIBUTING.md)
- 协作行为规范见 [行为准则](./.github/CODE_OF_CONDUCT.md)
- 安全漏洞请按 [安全策略](./.github/SECURITY.md) 私下报告
- 使用帮助和提问方式见 [支持说明](./.github/SUPPORT.md)

## 未来计划

- **功能扩展**：增加更多实用工具，如寄存器配置生成器、内存映射可视化、在线文档快速访问等
- **性能优化**：进一步提升大文件处理速度，优化 UI 响应
- **用户体验**：增加主题支持、界面自定义、更多预设选项
- **桌面端支持**：增加 Electron 独立应用版本，脱离 uTools 也能使用

## 作者

Leo Liu <lbq08@foxmail.com>

GitHub: [causebefore/EMTools](https://github.com/causebefore/EMTools)

## License

该项目采用 MIT 许可证，详见 [LICENSE](./LICENSE) 文件。
