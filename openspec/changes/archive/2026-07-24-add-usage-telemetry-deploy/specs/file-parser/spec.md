## ADDED Requirements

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