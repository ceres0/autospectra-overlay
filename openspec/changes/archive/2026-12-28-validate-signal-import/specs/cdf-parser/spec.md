## ADDED Requirements

### Requirement: CDF 采样有效性
CDF SHALL 确认 actual_sampling_interval 为有限正数，ordinate_values 的信号样本皆为有限数，生成时间坐标也必须有限。无效时拒绝导入并提示出错的变量。

#### Scenario: 采样间隔为零
- **WHEN** 读取到零采样间隔
- **THEN** 返回含 actual_sampling_interval 的 ParseError
