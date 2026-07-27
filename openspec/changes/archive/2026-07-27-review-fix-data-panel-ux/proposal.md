# Proposal: review-fix-data-panel-ux

## Why

`improve-data-panel-ux` 实现的代码审查（code review）暴露了 4 个正确性缺陷与 1 个代码重复问题，需在提交前修复。

## What Changes

- **restoreDeletion 基准线覆盖**：撤销时无条件恢复 snapshot.baselineId，会覆盖用户在删除后显式选择的基准线。修复后统一由 `deriveBaseline(stagingOrder, visibleCurves)` 派生，移除冗余分支。
- **selectedUnstagedIds 不同步清理**：删除曲线后选中集合保留陈旧 id，违反 spec 契约。`deleteWithUndo` 增加同步清理。
- **内联新建分类重复创建**：Enter 提交与 unmount blur 共用 `handleCreateConfirm`，`createCategory` 非幂等，可能创建重复分类。增加 `createConfirmedRef` 防护。
- **死代码清理**：`removeCurve` / `removeSelectedCurves` / `removeUnstagedCurves` 三个 action 已无生产调用方，删除接口与实现，测试迁移到 `removeCurvesWithSnapshot`。
- **批量过滤去重**：`selectedCount` 与 `batchMoveSubmenu` 中重复 3 次相同的过滤表达式，提取 `filteredBatch` useMemo。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `curve-deletion`：修复撤销恢复的基准线错误（行为修复，非需求变更）。
- `curve-categorization`：修复删除后 `selectedUnstagedIds` 残留（实现修复，需求不变）。

## Impact

- `src/store/curveStore.ts`：移除 3 个 dead action + `DeletionSnapshot.baselineId` 字段；`restoreDeletion` 基准线逻辑简化。
- `src/components/data/CurveList.tsx`：`deleteWithUndo` 增加选中清理；`filteredBatch` useMemo 提取；`createConfirmedRef` 防护。
- `src/store/__tests__/curveStore.test.ts`：3 处旧 action 测试迁移。