# cdf-parser Specification

## Purpose
AIA/ANDI 标准 CDF（NetCDF 3.6 底层格式）色谱数据二进制解析，通过 netcdfjs 提取色谱信号与元数据。
## Requirements
### Requirement: CDF 格式识别

系统 SHALL 通过文件扩展名 `.cdf` 识别 CDF 格式文件，路由到 CDF 解析器。

#### Scenario: 识别 .cdf 文件

- **WHEN** 用户上传扩展名为 `.cdf` 的文件
- **THEN** 系统调用 CDF 解析器处理该文件

### Requirement: CDF 二进制读取

系统 SHALL 使用 `FileReader.readAsArrayBuffer`（Web）或 `readFile`（Tauri）读取 `.cdf` 文件为 `ArrayBuffer`，传递给 `parseFileContent`。

#### Scenario: Web 端读取 CDF

- **WHEN** 用户在浏览器中拖入 `.cdf` 文件
- **THEN** 系统使用 `readAsArrayBuffer` 读取文件内容

#### Scenario: Tauri 端读取 CDF

- **WHEN** 用户在 Tauri 桌面端选择 `.cdf` 文件
- **THEN** 系统使用 `readFile`（`@tauri-apps/plugin-fs`）读取为 `Uint8Array`

### Requirement: CDF 色谱信号提取

系统 SHALL 使用 `netcdfjs` 解析 CDF 文件，提取 `ordinate_values` 变量作为色谱信号数据（Y 轴）。

#### Scenario: 提取色谱信号

- **WHEN** CDF 文件包含 `ordinate_values` 一维数组变量（2505 个点）
- **THEN** 系统提取该变量为 `DataPoint[]`，Y 值为原始 RFU 值

#### Scenario: 缺少色谱信号变量

- **WHEN** CDF 文件不包含 `ordinate_values` 变量
- **THEN** 抛出 `ParseError`，信息为"缺少色谱信号变量 ordinate_values"

### Requirement: CDF X 轴生成

系统 SHALL 使用 `actual_sampling_interval` 标量变量乘以数据点索引生成 X 轴坐标。

#### Scenario: 时间轴生成

- **WHEN** `actual_sampling_interval` 为 0.0167，数据点 2505 个
- **THEN** 第 0 点 X=0，第 2504 点 X=41.8168

### Requirement: CDF 曲线命名

系统 SHALL 使用 `sample_name` 全局属性作为曲线名。

#### Scenario: 标准命名

- **WHEN** `sample_name` 为 "A2"
- **THEN** 曲线名为 "A2"

### Requirement: CDF 元数据提取

系统 SHALL 提取以下全局属性和标量变量存入 `CurveData.metadata`：`sample_name`、`operator_name`、`detector_unit`、`retention_unit`、`detector_method_name`、`actual_sampling_interval`、`actual_run_time_length`、`detector_max_value`、`detector_min_value`。峰数据（`peak_retention_time`、`peak_height`、`peak_area`、`peak_name`）MUST 序列化为 JSON 字符串存入元数据。

#### Scenario: 完整元数据

- **WHEN** CDF 文件包含所有上述变量
- **THEN** 所有字段存入 `CurveData.metadata`，峰数据以 JSON 字符串形式存储

### Requirement: CDF 解析异常

系统 SHALL 在以下情况抛出 `ParseError` 并附带可读错误信息：`netcdfjs` 解析失败（文件损坏）、缺少 `actual_sampling_interval` 变量、`ordinate_values` 数据类型非数字。

#### Scenario: 文件损坏

- **WHEN** CDF 文件头损坏，`netcdfjs` 抛出异常
- **THEN** 系统捕获异常并抛出 `ParseError`，信息包含原始错误详情

#### Scenario: 缺少采样间隔

- **WHEN** CDF 文件不包含 `actual_sampling_interval` 变量
- **THEN** 抛出 `ParseError`，信息为"缺少采样间隔变量 actual_sampling_interval"

### Requirement: CDF 采样有效性
CDF SHALL 确认 actual_sampling_interval 为有限正数，ordinate_values 的信号样本皆为有限数，生成时间坐标也必须有限。无效时拒绝导入并提示出错的变量。

#### Scenario: 采样间隔为零
- **WHEN** 读取到零采样间隔
- **THEN** 返回含 actual_sampling_interval 的 ParseError
