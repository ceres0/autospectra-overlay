# file-parser Specification

## Purpose
定义文件导入和多通道解析流程，规定采样行、分隔符和明确时间表头的识别方法，以及部分字段缺失或文件格式异常时的错误报告方式。
## Requirements
### Requirement: 文件拖拽上传

系统 SHALL 支持用户通过拖拽文件到**应用窗口任意位置**或左栏上传区域、或点击上传按钮选择文件来加载数据。文件拖入窗口时 SHALL 显示全屏遮罩提示"松开以导入数据文件"，松开后统一走与上传区域相同的解析流程。遮罩 SHALL 仅在 `dataTransfer.types` 包含 `Files` 时激活，SHALL NOT 响应曲线列表内部拖拽（其 payload 为自定义 type，不含 `Files`）。支持的扩展名为 `.arw`, `.txt`, `.csv`, `.asc`, `.cdf`，支持批量选择多个文件。`.cdf` 文件 MUST 使用 `readAsArrayBuffer`（Web）或 `readFile`（Tauri）读取为二进制数据。

#### Scenario: 整窗拖放上传

- **WHEN** 用户将 `.txt` 文件拖到应用窗口任意位置（非上传虚线框）并松开
- **THEN** 拖入期间显示全屏遮罩，松开后文件被解析为 `ParsedFile`，曲线列表显示在左栏

#### Scenario: 内部拖拽不触发遮罩

- **WHEN** 用户拖动曲线列表内的曲线行（叠图排序或批量移动）
- **THEN** 全屏上传遮罩不显示

#### Scenario: 拖拽单个文件上传

- **WHEN** 用户将 `.txt` 文件拖拽到左栏上传区域
- **THEN** 文件被解析为 `ParsedFile`，曲线列表显示在左栏

#### Scenario: 拖拽 ASC 文件上传

- **WHEN** 用户将 `.asc` 文件拖拽到窗口内
- **THEN** 文件被 ASC 解析器解析为 `ParsedFile`，仅包含 AU 通道曲线

#### Scenario: 拖拽 CDF 文件上传

- **WHEN** 用户将 `.cdf` 文件拖拽到窗口内
- **THEN** 文件被 CDF 解析器解析为 `ParsedFile`，包含色谱信号曲线

#### Scenario: 批量选择多个文件

- **WHEN** 用户点击上传按钮并选择 3 个 `.csv` 文件
- **THEN** 3 个文件全部被解析，曲线按文件分组显示在左栏

#### Scenario: 不支持的文件格式

- **WHEN** 用户上传 `.xlsx` 文件
- **THEN** 左栏显示错误提示"不支持的文件格式：.xlsx（支持 .arw, .txt, .csv, .asc, .cdf）"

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

### Requirement: 解析错误提示

解析失败时，系统 SHALL 给出明确错误提示，包含行号和错误原因，不静默丢弃数据。CDF 二进制解析错误 SHALL 包含变量名或文件结构信息而非行号。错误列表 SHALL 可被用户手动清除（提供"清除"交互）。当用户成功解析并加载新文件后，系统 SHALL 清空既有错误列表，避免历史错误长期累积。

#### Scenario: 数据行包含非数字内容

- **WHEN** 第 10 行数据为 `0.0\tabc`
- **THEN** 错误提示为"第 10 行解析失败：'abc' 不是有效数字"

#### Scenario: CDF 解析失败

- **WHEN** CDF 文件缺少 `ordinate_values` 变量
- **THEN** 错误提示为"缺少色谱信号变量 ordinate_values"

#### Scenario: 用户手动清除错误

- **WHEN** 左栏显示若干解析错误，用户点击"清除"
- **THEN** 错误列表清空，左栏不再显示错误条目

#### Scenario: 成功上传后清空旧错误

- **WHEN** 左栏已有历史解析错误，用户随后成功上传一个可解析的新文件
- **THEN** 既有错误列表被清空，仅显示本次上传的结果（成功无错误）

### Requirement: 曲线列表显示

上传成功后，左栏 SHALL 显示已解析的曲线列表，每条曲线一行：曲线名称、颜色指示器。

#### Scenario: 单文件单曲线

- **WHEN** 上传单列 .txt 文件
- **THEN** 左栏显示 1 条曲线，名称为文件名（去扩展名）

#### Scenario: 多文件多曲线

- **WHEN** 上传 2 个文件，各含 2 条曲线
- **THEN** 左栏显示 4 条曲线，按文件分组

### Requirement: 文件解析成功埋点

文件解析成功后，系统 SHALL 调用 `track('file_open', { ext })` 发送埋点事件，其中 `ext` 为文件扩展名（含点号，如 `.asc`、`.cdf`、`.arw`、`.txt`、`.csv`）。MUST 在解析成功且 `onFilesParsed` 回调之前触发。

#### Scenario: ASC 文件解析成功埋点

- **WHEN** 用户上传 `.asc` 文件且解析成功
- **THEN** 系统发送 `track('file_open', { ext: '.asc' })` 埋点事件

#### Scenario: CDF 文件解析成功埋点

- **WHEN** 用户上传 `.cdf` 文件且解析成功
- **THEN** 系统发送 `track('file_open', { ext: '.cdf' })` 埋点事件

### Requirement: 文件解析失败埋点

文件解析失败时，系统 SHALL 调用 `track('error', { errorType })` 发送埋点事件。`errorType` 按文件扩展名对应：`.asc` → `parse_asc`，`.cdf` → `parse_cdf`，其他 → `parse_file`。文件读取失败时 `errorType` 为 `read_file`。

#### Scenario: ASC 解析失败埋点

- **WHEN** 用户上传格式错误的 `.asc` 文件，ParseError 被抛出
- **THEN** 系统在 catch 中发送 `track('error', { errorType: 'parse_asc' })`

#### Scenario: 文件读取失败埋点

- **WHEN** FileReader 触发 onerror 事件
- **THEN** 系统发送 `track('error', { errorType: 'read_file' })`
