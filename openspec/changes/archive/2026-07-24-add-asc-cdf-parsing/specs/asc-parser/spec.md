## ADDED Requirements

### Requirement: ASC 格式识别

系统 SHALL 通过文件扩展名 `.asc` 识别 ASC 格式文件，路由到 ASC 解析器。

#### Scenario: 识别 .asc 文件

- **WHEN** 用户上传扩展名为 `.asc` 的文件
- **THEN** 系统调用 ASC 解析器处理该文件

### Requirement: ASC 头部元数据解析

系统 SHALL 解析 ASC 文件头部 tab 分隔的键值对元数据，提取 `Version`、`Maxchannels`、`Sample ID`、`Sampling Rate`、`Total Data Points`、`X Axis Title`、`Y Axis Title`、`X Axis Multiplier`、`Y Axis Multiplier`、`Acquisition Date and Time`、`Data File`、`Method`、`User Name` 等字段，存入 `CurveData.metadata`。

#### Scenario: 完整头部解析

- **WHEN** ASC 文件头部包含 12 行键值对元数据
- **THEN** 所有键值对提取为 `metadata` 字典，`Sample ID` 作为曲线名前缀

#### Scenario: 头部字段缺失

- **WHEN** ASC 文件头部缺少 `Sample ID` 字段
- **THEN** 曲线名回退为文件名（去扩展名），其他字段缺失不影响解析

### Requirement: ASC 通道数据提取

系统 SHALL 读取 `Maxchannels` 头部字段确定通道数，数据区为单列串联格式（各通道数据依次排列），MUST 仅提取第 1 通道（AU 通道）的数据点，丢弃其余通道。

#### Scenario: 4 通道仅提取 AU

- **WHEN** ASC 文件 `Maxchannels` 为 4，总数据行数 16804
- **THEN** 仅提取前 4201 个数据点作为 AU 通道数据，KV/μA/PSI 通道丢弃

#### Scenario: 通道数动态适配

- **WHEN** ASC 文件 `Maxchannels` 为 2，总数据行数 8402
- **THEN** 提取前 4201 个数据点作为第 1 通道数据

### Requirement: ASC X 轴生成

系统 SHALL 使用 `X Axis Multiplier` 头部字段值乘以数据点索引生成 X 轴坐标（时间轴）。X 轴单位 MUST 来自 `X Axis Title`。

#### Scenario: 时间轴生成

- **WHEN** `X Axis Multiplier` 为 0.016667，`X Axis Title` 为 "Minutes"，数据点 4201 个
- **THEN** 第 0 点 X=0，第 1 点 X=0.016667，第 4200 点 X=70.0007

### Requirement: ASC Y 值缩放

系统 SHALL 将原始数据值乘以 `Y Axis Multiplier` 头部字段值，得到实际物理单位值。

#### Scenario: Y 轴缩放

- **WHEN** `Y Axis Multiplier` 为 1e-006，原始数据值为 48
- **THEN** 实际 Y 值为 0.000048

### Requirement: ASC 曲线命名

系统 SHALL 以 `{Sample ID} - {通道名}` 格式命名曲线，其中通道名来自 `Y Axis Title`。

#### Scenario: 标准命名

- **WHEN** `Sample ID` 为 "A20190502 NR ..."，`Y Axis Title` 第一通道为 "AU"
- **THEN** 曲线名为 "A20190502 NR ... - AU"

### Requirement: ASC 解析异常

系统 SHALL 在以下情况抛出 `ParseError` 并附带可读错误信息：数据行数不能被通道数整除、头部行缺少 `Maxchannels` 字段、数据行包含非数字内容。

#### Scenario: 数据行数不整除

- **WHEN** `Maxchannels` 为 4，数据行数为 16805（多 1 行）
- **THEN** 抛出 `ParseError`，信息包含"数据行数 16805 不能被通道数 4 整除"

#### Scenario: 非数字数据行

- **WHEN** 数据区某行内容为 "abc"
- **THEN** 抛出 `ParseError`，信息包含行号和具体内容