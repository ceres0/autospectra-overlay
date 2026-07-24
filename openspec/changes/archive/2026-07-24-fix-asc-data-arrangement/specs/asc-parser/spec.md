## MODIFIED Requirements

### Requirement: ASC 通道数据提取

系统 SHALL 读取 `Maxchannels` 头部字段确定通道数，数据区为**块串联**格式（通道 0 的全部数据点在前，通道 1 在后，依此类推），MUST 仅提取第 1 通道（AU 通道）的数据点，即 `dataLines[0]` 至 `dataLines[pointsPerChannel - 1]`，丢弃其余通道。

#### Scenario: 4 通道仅提取 AU

- **WHEN** ASC 文件 `Maxchannels` 为 4，总数据行数 16804
- **THEN** 提取前 4201 个连续数据点（`dataLines[0]` 至 `dataLines[4200]`）作为 AU 通道数据，KV/μA/PSI 通道丢弃

#### Scenario: 通道数动态适配

- **WHEN** ASC 文件 `Maxchannels` 为 2，总数据行数 8402
- **THEN** 提取前 4201 个连续数据点作为第 1 通道数据

#### Scenario: 数据连续性验证

- **WHEN** 解析 `raw_data/asc/` 下的真实 ASC 文件
- **THEN** AU 通道 4201 个数据点的 Y 值连续变化，无跨通道跳变（第 1050 点至第 1051 点值差不超 1000）

### Requirement: ASC X 轴生成

系统 SHALL 使用 `(index / samplingRate) * X_Axis_Multiplier` 公式生成 X 轴坐标（时间轴），其中 `samplingRate` 从 `Sampling Rate` 头部字段解析（取第一个 tab 分隔值的 Hz 数值，缺省 1.0）。X 轴单位 MUST 来自 `X Axis Title`。

#### Scenario: 时间轴生成（2 Hz 采样）

- **WHEN** `Sampling Rate` 为 2.000000 Hz，`X Axis Multiplier` 为 0.016667，`X Axis Title` 为 "Minutes"，数据点 4201 个
- **THEN** 第 0 点 X=0，第 1 点 X=0.008333，第 4200 点 X=35.0014

#### Scenario: 采样率缺失时退化为缺省值

- **WHEN** `Sampling Rate` 头部字段缺失
- **THEN** 采样率取缺省值 1.0，X 轴公式退化为 `index * X_Axis_Multiplier`