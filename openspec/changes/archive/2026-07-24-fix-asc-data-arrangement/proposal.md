## Why

ASC 解析器存在两个数据提取缺陷，导致导入的色谱曲线呈离散/不连续外观：

1. **数据排列假设错误**：解析器假设数据为交错排列（`lineIdx = i * maxChannels`），但 ASC 文件实际为块串联排列（ch0 的 4201 个点在前，ch1 在后，依此类推）。结果解析器每隔 4 行取 1 个点，且在约 1050 点处跨越通道边界，混入 KV/μA/PSI 通道数据，造成值跳变。
2. **X 轴未考虑采样率**：`x = i * X_Axis_Multiplier` 忽略了 `Sampling Rate`（2 Hz）。正确公式为 `x = (i / samplingRate) * X_Axis_Multiplier`，当前 X 轴值是实际值的 2 倍。

## What Changes

- 修复 `parseAsc.ts` 数据索引：`i * maxChannels` → `i`（块串联布局，ch0 数据在 lines 0..pointsPerChannel-1）
- 修复 `parseAsc.ts` X 轴公式：`i * xAxisMultiplier` → `(i / samplingRate) * xAxisMultiplier`
- 从 `Sampling Rate` 头部字段解析采样率数值（Hz）
- 更新单元测试以验证修正后的数据连续性和 X 轴值

## Capabilities

### New Capabilities
（无）

### Modified Capabilities
- `asc-parser`: 修正数据排列假设（块串联而非交错）和 X 轴生成公式（引入采样率除法）

## Impact

- **修改文件**: `src/parser/parseAsc.ts`（数据索引 + X 轴公式 + 采样率解析）
- **测试文件**: `src/parser/__tests__/parseAsc.test.ts`（更新断言值）
- **无破坏性变更**: 仅修正 ASC 解析逻辑，不影响 ARW/TXT/CSV/CDF 格式