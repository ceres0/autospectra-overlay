## ADDED Requirements

### Requirement: ASC 时间轴与信号有效性
ASC SHALL 使用头部的 X Axis Title 作为时间轴单位。对显式非法通道数、非正采样率、非正时间乘数、空数据和非有限的响应值或坐标报告 ParseError。采样率缺省值保持为 1。

#### Scenario: 正确单位
- **WHEN** 头部指定 X Axis Title 为 Minutes，Y Axis Title 为 AU
- **THEN** 元数据分别保留两个轴的单位

#### Scenario: 时间轴异常
- **WHEN** Sampling Rate 为 0
- **THEN** 文件导入失败并说明采样率无效
