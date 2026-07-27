## ADDED Requirements

### Requirement: 导出埋点

导出操作完成后，系统 SHALL 调用 `track('export', { kind, status })` 发送埋点事件。`kind` 为 `'image'`、`'pptx'` 或 `'workspace'`，`status` 为 `'ok'` 或 `'error'`。导出失败时 MUST 额外发送 `track('error', { errorType })` 事件，其中 `errorType` 为 `'export_image'` 或 `'export_pptx'`。

#### Scenario: 导出图片成功埋点

- **WHEN** 用户点击导出图片且操作成功
- **THEN** 系统发送 `track('export', { kind: 'image', status: 'ok' })`

#### Scenario: 导出 PPTX 失败埋点

- **WHEN** 用户点击导出 PPTX 且操作失败
- **THEN** 系统发送 `track('export', { kind: 'pptx', status: 'error' })` 和 `track('error', { errorType: 'export_pptx' })`

#### Scenario: 导出工作区埋点

- **WHEN** 用户点击导出工作区 JSON
- **THEN** 系统发送 `track('export', { kind: 'workspace', status: 'ok' })` 或 `track('export', { kind: 'workspace', status: 'error' })`