## ADDED Requirements

### Requirement: 恢复期间抑制订阅触发的持久化写入

`restoreWorkspace` 执行期间 SHALL 抑制 `initPersistence` 注册的 curveStore/uiStore subscribe 回调所触发的 `saveWorkspace`，避免加载完成后立即把刚加载的同一份数据冗余写回 IndexedDB。SHALL 通过模块级 `isRestoring` 标志实现：`restoreWorkspace` 主体（含 curveStore 与 uiStore 的 `setState` 调用）执行前置 `isRestoring = true`，`finally` 置 `isRestoring = false`；两个 subscribe 回调开头 SHALL `if (isRestoring) return;` 提前返回。该守卫 SHALL NOT 影响加载完成后用户主动操作触发的 save——`isRestoring` 在 `restoreWorkspace` 返回前即重置为 `false`，后续用户操作正常触发防抖 save。

#### Scenario: 加载后不立即触发冗余 save

- **WHEN** 应用启动调用 `restoreWorkspace` 从 IndexedDB 恢复工作区，期间 curveStore 与 uiStore 各发生一次 `setState`
- **THEN** subscribe 回调因 `isRestoring === true` 提前返回，不调度 `saveWorkspace`；加载完成后 500ms 内无 IndexedDB 写入

#### Scenario: 加载完成后用户操作正常持久化

- **WHEN** `restoreWorkspace` 返回后（`isRestoring` 已重置为 `false`），用户拖动层间距滑块触发 `setLayerSpacing`
- **THEN** subscribe 回调正常触发，500ms 防抖后 `saveWorkspace` 将新状态写入 IndexedDB
