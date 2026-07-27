# file-parser Delta

## MODIFIED Requirements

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
