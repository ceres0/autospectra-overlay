## ADDED Requirements

### Requirement: 自动叠图埋点

自动叠图操作完成后，系统 SHALL 发送埋点事件。成功时 MUST 调用 `track('auto_overlay', { status: 'ok' })`，失败时 MUST 调用 `track('error', { errorType: 'overlay' })`。

#### Scenario: 自动叠图成功埋点

- **WHEN** 用户点击"一键对齐"且对齐全部完成
- **THEN** 系统发送 `track('auto_overlay', { status: 'ok' })`

#### Scenario: 自动叠图失败埋点

- **WHEN** 对齐过程中 Worker 抛出异常
- **THEN** 系统在 catch 中发送 `track('error', { errorType: 'overlay' })`

### Requirement: 归一化埋点

用户确认归一化操作后，系统 SHALL 调用 `track('normalize')` 发送埋点事件。

#### Scenario: 归一化确认埋点

- **WHEN** 用户在归一化确认弹窗中点击"确认"
- **THEN** 系统在执行 `normalizeAllPeak` 后发送 `track('normalize')`