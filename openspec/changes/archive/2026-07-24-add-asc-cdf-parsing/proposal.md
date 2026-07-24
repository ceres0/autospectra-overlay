## Why

项目当前仅支持 Empower 导出的 ARW/TXT/CSV 格式色谱数据，无法读取另外两种常见色谱数据格式——ASC（Beckman 32 Karat 导出）和 CDF（AIA/ANDI 标准，LabChip 等设备导出）。用户需要直接在平台中拖入 ASC 和 CDF 文件进行叠图分析，无需预先转换格式。

## What Changes

- 新增 ASC 格式解析器：解析 Beckman 32 Karat 导出的文本格式，提取头部元数据（Sample ID、采样率、通道单位等），仅保留 AU 通道数据，通过 X 轴乘数派生时间轴
- 新增 CDF 格式解析器：通过 `cdflib` 纯前端库解析 NASA CDF 二进制格式，提取 `ordinate_values` 色谱信号、`sample_name` 等元数据
- 扩展 `parseFileContent` 入口签名以支持 `ArrayBuffer`（二进制文件），根据文件扩展名路由到对应解析器
- 扩展 `FileUpload` 组件和 `platform.ts` 的 `openFiles` 以支持 `.asc`/`.cdf` 扩展名和二进制文件读取
- 新增 `cdflib` npm 依赖
- 更新 `file-parser` spec 以反映新增格式支持

## Capabilities

### New Capabilities
- `asc-parser`: Beckman 32 Karat ASC 格式解析，提取头部元数据，仅保留 AU 通道数据，通过 X 轴乘数生成时间轴
- `cdf-parser`: NASA CDF（AIA/ANDI 标准）二进制格式解析，通过 cdflib 提取色谱信号与元数据

### Modified Capabilities
- `file-parser`: 扩展支持的文件格式列表（`.asc`、`.cdf`），扩展 `parseFileContent` 签名以接受 `ArrayBuffer`，更新 FileUpload 组件以根据扩展名选择读取方式

## Impact

- **新增依赖**: `cdflib`（npm 包，纯 JS 实现，无原生依赖，~200KB）
- **新增文件**: `src/parser/parseAsc.ts`、`src/parser/parseCdf.ts`
- **修改文件**: `src/parser/parseFile.ts`（入口路由）、`src/parser/index.ts`（导出）、`src/components/data/FileUpload.tsx`（扩展名列表 + 二进制读取）、`src/lib/platform.ts`（OpenFileResult 支持 Uint8Array）
- **测试文件**: `src/parser/__tests__/parseAsc.test.ts`、`src/parser/__tests__/parseCdf.test.ts`
- **无破坏性变更**: 现有 ARW/TXT/CSV 解析逻辑不变，仅在入口增加分支