# curve-categorization Delta

## MODIFIED Requirements

### Requirement: 未叠图统一选中集合

uiStore SHALL 维护 `selectedUnstagedIds: string[]`（不入 zundo）。该集合 SHALL 仅服务于"移动到分类"批量与批量拖拽，SHALL NOT 参与入叠。

曲线从 `curves` 删除时 SHALL 同步从 `selectedUnstagedIds` 移除其 id。删除操作通过 `deleteWithUndo`（CurveList 组件内部）SHALL 在调用 `removeCurvesWithSnapshot` 后立即过滤被删 id 并更新 `selectedUnstagedIds`。

#### Scenario: 删除曲线同步清理选中集合

- **WHEN** 用户 Ctrl+点击选中 c1、c2，随后删除 c1
- **THEN** `selectedUnstagedIds` 变为 `['c2']`，批量操作计数仅反映 c2

#### Scenario: 删除全部后选中集合清空

- **WHEN** 用户选中 3 条曲线后点击"删除全部"（删除所有未叠图曲线）
- **THEN** `selectedUnstagedIds` 清空，批量操作条消失