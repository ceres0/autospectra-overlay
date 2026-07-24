## MODIFIED Requirements

### Requirement: 文件拖拽上传

系统 SHALL 支持用户通过拖拽文件到左栏区域或点击上传按钮选择文件来加载数据。支持的扩展名为 `.arw`, `.txt`, `.csv`, `.asc`, `.cdf`，支持批量选择多个文件。`.cdf` 文件 MUST 使用 `readAsArrayBuffer`（Web）或 `readFile`（Tauri）读取为二进制数据。

#### Scenario: 拖拽单个文件上传

- **WHEN** 用户将 `.txt` 文件拖拽到左栏上传区域
- **THEN** 文件被解析为 `ParsedFile`，曲线列表显示在左栏

#### Scenario: 拖拽 ASC 文件上传

- **WHEN** 用户将 `.asc` 文件拖拽到左栏上传区域
- **THEN** 文件被 ASC 解析器解析为 `ParsedFile`，仅包含 AU 通道曲线

#### Scenario: 拖拽 CDF 文件上传

- **WHEN** 用户将 `.cdf` 文件拖拽到左栏上传区域
- **THEN** 文件被 CDF 解析器解析为 `ParsedFile`，包含色谱信号曲线

#### Scenario: 批量选择多个文件

- **WHEN** 用户点击上传按钮并选择 3 个 `.csv` 文件
- **THEN** 3 个文件全部被解析，曲线按文件分组显示在左栏

#### Scenario: 不支持的文件格式

- **WHEN** 用户上传 `.xlsx` 文件
- **THEN** 左栏显示错误提示"不支持的文件格式：.xlsx（支持 .arw, .txt, .csv, .asc, .cdf）"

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