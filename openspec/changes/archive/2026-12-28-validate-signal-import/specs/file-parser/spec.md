## MODIFIED Requirements

### Requirement: 分隔符自动检测

系统 SHALL 从首个有效采样行确定逗号或 Tab 分隔符。前置注释的分隔符或数量不影响采样行识别。

#### Scenario: 逗号被注释遮蔽
- **WHEN** CSV 的前 8 行仅含注释，采样行以逗号分隔
- **THEN** 仍按逗号解析每个通道

### Requirement: 列数检测与曲线拆分

系统 SHALL 按数据行列数拆分曲线，第一列为 X。两列文件沿用样品名或文件名，多列文件优先采用明确时间表头给出的通道名，缺少表头时使用 Channel1、Channel2 等。数据区每个非空行必须列数一致，每个单元格必须为完整且有限的十进制数（支持科学计数法）。非法行 SHALL 报告物理行号，拒绝部分导入。

#### Scenario: 多列通道
- **WHEN** 输入 Time,Shifted,Reference 和多行三列数据
- **THEN** 返回两条等长曲线，名称分别以 Shifted 和 Reference 结尾

#### Scenario: 不完整采样
- **WHEN** 数据区第 10 行缺失列、含 1abc 或 1e999
- **THEN** 解析失败并显示第 10 行，不能返回带缺口的测量序列

### Requirement: 文件头跳过与元数据标签解析

系统 SHALL 跳过文件头注释与非表头描述行，保留带引号的 ARW 键值元数据。以 Time、RT、Retention Time 或时间、保留时间等时间字段开头的显式表头可以命名其后通道，不能当作采样值。

#### Scenario: 长元数据
- **WHEN** 文件有多行注释、样品信息和显式表头
- **THEN** 元数据与表头各自用于命名，只有后面的数值样本参与分析
