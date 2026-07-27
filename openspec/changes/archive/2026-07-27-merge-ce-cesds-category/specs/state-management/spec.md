# state-management Delta

## MODIFIED Requirements

### Requirement: 工作区快照版本与迁移

工作区快照 SHALL 携带版本号字段 `version`。当前版本 SHALL 为 `7`。`applyWorkspaceSnapshot` SHALL 按版本号递进处理迁移：

- **v6→v7**：将 `curveCategory` 中值为 `cat:CE` 的映射改为 `cat:CE-SDS`；将 `categories` 数组中 `id === 'cat:CE'` 的条目移除，将 `id === 'cat:CE-SDS'` 的条目 `name` 改为 `CE\CE-SDS`。已为 `cat:CE-SDS` 的条目保持不变。

#### Scenario: v6→v7 迁移 CE 条目

- **WHEN** 加载一个 v6 快照，其中 `curveCategory` 包含 `{ curveA: 'cat:CE', curveB: 'cat:CE-SDS' }`，`categories` 包含 `{ id: 'cat:CE', name: 'CE' }` 和 `{ id: 'cat:CE-SDS', name: 'CE-SDS' }`
- **THEN** 迁移后 `curveCategory` 为 `{ curveA: 'cat:CE-SDS', curveB: 'cat:CE-SDS' }`，`categories` 不含 `cat:CE` 条目，`cat:CE-SDS` 条目名称为 `CE\CE-SDS`

#### Scenario: v6→v7 迁移无 CE 条目时不变

- **WHEN** 加载一个 v6 快照，其中 `curveCategory` 和 `categories` 均不含 `cat:CE`
- **THEN** `curveCategory` 与 `categories` 保持不变，仅版本号更新为 7