# workspace-persistence Specification

## MODIFIED Requirements

### Requirement: 恢复时缺失字段回退默认值

系统 SHALL 在从 IndexedDB/JSON 恢复工作区时，对任何缺失字段回退到默认值：`curveScales`/`curveScaleOffsets` 回退 `{}`，`globalScale` 回退 `1`，`layerSpacing` 回退 `0`，`pointLabels`/`braces` 回退 `[]`，`stagingOrder` 回退 `[]`，`visibleCurves` 回退 `{}`，`categories` 回退 7 个系统分类预置列表，`curveCategory` 回退 `{}`。该回退 SHALL 保证不含新字段的旧版本快照可无错恢复。系统 SHALL NOT 持久化或恢复 `normalizeFactors` 字段。

#### Scenario: 旧版本 IndexedDB 快照恢复

- **WHEN** IndexedDB 中存在不含 `curveScales`/`curveScaleOffsets`/`globalScale` 字段的旧快照，系统执行恢复
- **THEN** 恢复无运行时错误，`curveScales` 为 `{}`，`curveScaleOffsets` 为 `{}`，`globalScale` 为 `1`

#### Scenario: 旧快照无分类字段回退预置系统分类

- **WHEN** 恢复 v5 快照（无 `categories`/`curveCategory` 字段）且经 v5→v6 迁移
- **THEN** `categories` 为 7 个系统分类预置列表，`curveCategory` 由迁移逻辑填充（详见"快照版本迁移至 v6"）

## ADDED Requirements

### Requirement: 快照版本迁移至 v6（分类自动归类）

工作区快照 SHALL 携带 `version` 字段，当前版本为 `6`。`buildWorkspaceSnapshot` SHALL 在快照中写入 `categories` 与 `curveCategory` 字段。恢复时 SHALL 根据 `version` 执行迁移：当 `version < 6` 时，对每条曲线若无 `curveCategory` 赋值（即 id 不在 `curveCategory` 映射中），SHALL 调用 `classifyCurve(curve.metadata)`（详见 `curve-categorization` 的"自动分类器"要求）填充 `curveCategory[id]`；若曲线无 `metadata`，SHALL 归 `cat:uncategorized`。迁移 SHALL 保证 v5 快照（无分类字段）恢复后旧曲线被自动归类，且因旧曲线此前无手动赋值，重跑分类器无覆盖手动赋值之风险。当 `version < 5` 时，SHALL 先依次执行 v2→v3 颜色迁移、v3→v4 缩放迁移、v4→v5 标注绝对 Y 迁移，最后执行 v5→v6 分类迁移。

#### Scenario: v5 快照迁移到 v6（命中检项）

- **WHEN** 恢复 `version: 5` 快照，其中曲线 c1 的 `metadata.detectorMethodName` 为 `'SEC'` 且 c1 不在 `curveCategory` 中
- **THEN** 迁移后 `curveCategory.c1` 为 `cat:SEC`

#### Scenario: v5 快照迁移到 v6（无 metadata 落未分类）

- **WHEN** 恢复 v5 快照，其中曲线 c2 无 `metadata` 字段
- **THEN** 迁移后 `curveCategory.c2` 不在映射中，c2 隐式归 `cat:uncategorized`

#### Scenario: v6 快照原样恢复

- **WHEN** 恢复 `version: 6` 的快照
- **THEN** 快照原样恢复 `categories`/`curveCategory`，不执行分类迁移

#### Scenario: 缺失 version 视为 v2

- **WHEN** 恢复不含 `version` 字段的旧快照
- **THEN** 视为 `version: 2` 依次执行颜色迁移、缩放迁移、标注绝对 Y 迁移、分类迁移

#### Scenario: 新字段经共享纯函数两路径同步

- **WHEN** `buildWorkspaceSnapshot`/`applyWorkspaceSnapshot` 加入 `categories`/`curveCategory` 字段
- **THEN** IndexedDB 自动保存与 JSON 导出/导入同时覆盖这两个字段，无需分别修改（符合"持久化与导入导出共用字段集"要求）
