# usage-tracking Specification

## Purpose
前端埋点模块，在服务器部署版中采集关键操作事件，通过字段白名单过滤确保隐私安全，构建时启停控制物理隔离 Pages/Tauri 版。

## Requirements
### Requirement: 构建时启停控制

系统 SHALL 通过 Vite `define` 注入 `__TRACKING_ENABLED__` 布尔常量，仅当环境变量 `VITE_TRACKING=1` 时设为 `true`。`track()` 函数在 `__TRACKING_ENABLED__` 为 `false` 时 MUST 立即返回，不执行任何发送逻辑。未启用时构建产物中 MUST NOT 包含埋点端点 URL 或 website_id 字符串。

#### Scenario: 服务器版构建启用埋点

- **WHEN** 构建时设置 `VITE_TRACKING=1`
- **THEN** 构建产物包含 `track()` 完整逻辑、`/t/api/send` 端点、website_id 字符串

#### Scenario: Pages/Tauri 版构建禁用埋点

- **WHEN** 构建时未设置 `VITE_TRACKING` 环境变量
- **THEN** `track()` 为 no-op，构建产物中不包含 `/t/api/send` 或 website_id 字符串

#### Scenario: dev 环境默认不发

- **WHEN** 运行 `npm run dev`（未设置 `VITE_TRACKING=1`）
- **THEN** `track()` 为 no-op，不发送任何埋点请求

### Requirement: 事件目录

系统 SHALL 定义 6 个固定事件名，通过 `track(name, data)` 调用：

| 事件名 | 触发点 | data 字段 |
|---|---|---|
| `page_view` | 页面首次加载 | `{}` |
| `file_open` | 文件解析成功 | `{ ext: '.asc'|'.cdf'|'.arw'|'.txt'|'.csv' }` |
| `auto_overlay` | 自动叠图执行成功 | `{ status: 'ok' }` |
| `normalize` | 归一化确认执行 | `{}` |
| `export` | 导出操作完成 | `{ kind: 'image'|'pptx'|'workspace', status: 'ok'|'error' }` |
| `error` | 异常捕获 | `{ errorType: 'parse_asc'|'parse_cdf'|'parse_file'|'read_file'|'overlay'|'export_image'|'export_pptx' }` |

#### Scenario: 页面加载触发 page_view

- **WHEN** 用户打开 AutoSpectra 页面
- **THEN** 系统发送 `{ type: 'event', payload: { name: 'page_view', data: {} } }` 到埋点端点

#### Scenario: 上传 ASC 文件触发 file_open

- **WHEN** 用户上传 `.asc` 文件且解析成功
- **THEN** 系统发送 `{ type: 'event', payload: { name: 'file_open', data: { ext: '.asc' } } }`

#### Scenario: 导出图片失败触发 error

- **WHEN** 导出图片操作失败
- **THEN** 系统发送 `{ name: 'error', data: { errorType: 'export_image' } }`

### Requirement: 字段白名单过滤

`track()` 函数 SHALL 仅接受 `TrackData` 接口定义的 6 个字段：`ext`、`count`、`status`、`reason`、`kind`、`errorType`。运行时 `sanitize()` 函数 MUST 丢弃所有不在白名单中的字段。dev 环境 MUST 在控制台输出警告提示未知字段被丢弃。

#### Scenario: 合法字段全部保留

- **WHEN** 调用 `track('file_open', { ext: '.asc', count: 3 })`
- **THEN** 发送的 data 包含 `{ ext: '.asc', count: 3 }`

#### Scenario: 非法字段被丢弃

- **WHEN** 调用 `track('file_open', { ext: '.asc', fileName: 'secret.csv', curveData: [1,2,3] })`
- **THEN** 发送的 data 仅包含 `{ ext: '.asc' }`，`fileName` 和 `curveData` 被丢弃

#### Scenario: 空 data 对象

- **WHEN** 调用 `track('page_view', {})`
- **THEN** 发送的 data 为 `{}`

### Requirement: 埋点发送机制

`track()` 函数 SHALL 使用 `navigator.sendBeacon` 优先发送，失败时回退 `fetch({ keepalive: true })`。发送失败 MUST NOT 抛出异常、弹 toast 或阻塞主流程。所有 `track()` 调用 MUST 包裹在 `try/catch` 中。

#### Scenario: sendBeacon 成功发送

- **WHEN** 浏览器支持 sendBeacon 且发送成功
- **THEN** 埋点数据通过 POST 发送到 `__TRACK_ENDPOINT__`，Content-Type 为 `application/json`

#### Scenario: sendBeacon 失败回退 fetch

- **WHEN** sendBeacon 返回 false
- **THEN** 系统回退使用 `fetch(..., { keepalive: true })` 发送

#### Scenario: 发送异常不影响主功能

- **WHEN** 网络不可达导致 sendBeacon 抛出异常
- **THEN** 异常被 try/catch 捕获，用户界面无任何 toast 或错误提示

### Requirement: 失败隔离

所有 `track()` 调用 MUST 为旁路逻辑，其执行的任何失败（网络错误、JSON 序列化失败、白名单过滤异常）MUST NOT 影响主功能流程。`track()` 调用 MUST 不阻塞 UI 线程（不设同步等待）。

#### Scenario: 埋点异常不中断文件上传

- **WHEN** 文件解析成功后 `track('file_open')` 因网络错误失败
- **THEN** 文件上传流程正常完成，曲线列表正常显示