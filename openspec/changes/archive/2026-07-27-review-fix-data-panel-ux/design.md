# Design: review-fix-data-panel-ux

## Context

`improve-data-panel-ux` 实现的代码审查暴露了 4 个正确性缺陷与 1 个代码重复问题。所有修复均为对现有行为的小范围修正，不涉及架构变更。

## Decisions

### D1 — 基准线恢复

`restoreDeletion` 中删除 `snapshot.baselineId` 分支，统一由 `deriveBaseline(stagingOrder, visibleCurves)` 派生。原因：本 store 中 baselineId 始终是 stagingOrder 第七条（最后可见）的派生值，不做独立存储。恢复 stagingOrder 原位置即自动恢复基准线。

### D2 — selectedUnstagedIds 清理

`deleteWithUndo` 在调用 `removeCurvesWithSnapshot` 后同步从 `selectedUnstagedIds` 剔除被删 id。原因：两个 store 无法跨 store 通信，在调用点清理是最简单且无耦合的方案。

### D3 — 重复创建防护

`createConfirmedRef` 在 Enter 提交时置位，blur 再次触发时跳过。原因：`createCategory` 非幂等；React 18 下 unmount 是否触发 blur 依赖浏览器实现，成本极低的防护。

### D4 — 死代码移除

三个旧删除 action 无生产调用方，直接删除。`removeCurvesWithSnapshot` 已覆盖所有删除场景。

### D5 — 批量过滤去重

`filteredBatch` useMemo 作为 `selectedCount` 与 `batchMoveSubmenu` 的单一数据源，消除 3 处重复表达式。

## Open Questions

（无）