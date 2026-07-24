## Context

ASC（Beckman 32 Karat）文件的数据区为单列纯数值，4 通道各 4201 个点按块串联排列（ch0 在前、ch1 次之…）。当前 `parseAsc.ts` 的数据提取循环使用 `lineIdx = i * maxChannels`，假设交错排列，导致每隔 4 行取 1 个点并在 ~1050 点处跨越通道边界。

诊断脚本验证（DIAG-D）确认：i=1050 时 value=-768（ch0 末尾），i=1051 时 value=-176241（ch1 区块），值跳变 230 倍。

X 轴公式 `x = i * xAxisMultiplier` 同样有误：`Sampling Rate` 为 2 Hz 时每点间隔 0.5 秒，但公式假设每点 1 秒，X 轴值为实际的 2 倍。

## Goals / Non-Goals

**Goals:**
- 修正数据索引为块串联布局（`lineIdx = i`），使 AU 通道 4201 个点连续提取
- 修正 X 轴公式引入采样率除法，使时间轴与实际运行时长吻合
- 更新单元测试验证数据连续性和正确的 X 轴值

**Non-Goals:**
- 不重构 ASC 头部解析逻辑
- 不修改其他格式（ARW/TXT/CSV/CDF）的解析
- 不提取非 AU 通道数据

## Decisions

### 1. 数据排列：块串联（block-concatenated）

**选择**: `lineIdx = i`，AU 通道数据位于 `dataLines[0..pointsPerChannel-1]`。

**备选**: 保持 `i * maxChannels` 并重新解释为交错排列——诊断脚本已排除此假设，块串联是实际格式。

**证据**: DIAG-D 显示 i=1051 跨越通道边界时值从 -768 跳到 -176241，且 dataLines[0]=48、dataLines[1]=81、dataLines[2]=143 为连续递增（同一通道），而 dataLines[0]=48、dataLines[4]=382、dataLines[8]=1450 跳跃过大（跨通道采样）。

### 2. X 轴公式：引入采样率

**选择**: `x = (i / samplingRate) * xAxisMultiplier`

**备选**: 仅用 `i * xAxisMultiplier`——4201 点 × 0.016667 = 70 分钟，但 2 Hz 采样下实际应为 35 分钟，2 倍偏差不可接受。

**验证**: `Sampling Rate` 头部字段格式为 `2.000000\t2.000000\t2.000000\t2.000000\tHz`，取第一个 tab 分隔值 `parseFloat("2.000000")` = 2.0。4201 点 / 2 Hz = 2100.5 秒 = 35.0 分钟 ✓。

### 3. 采样率缺省值

**选择**: `Sampling Rate` 缺失时默认 1.0（退化为原公式行为）。

**理由**: 避免对无采样率字段的 ASC 变体破坏，同时不影响正常文件的解析。

## Risks / Trade-offs

- **[Risk] 其他 ASC 变体可能使用交错排列**: 不同厂商/版本的 ASC 导出格式可能不同 → **Mitigation**: Beckman 32 Karat 导出的 ASC 均为块串联格式，这是该软件的标准行为；若未来遇到交错格式可再增加检测逻辑
- **[Trade-off] 采样率解析依赖头部格式**: `Sampling Rate` 字段的 tab 分隔值格式需稳定 → **Mitigation**: 缺省值 1.0 保证格式异常时退化为安全行为