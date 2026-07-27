# Tasks: review-fix-data-panel-ux

## 1. 正确性修复

- [x] 1.1 修复 `restoreDeletion` 基准线覆盖：删除 snapshot.baselineId 分支，统一 deriveBaseline
- [x] 1.2 修复 `deleteWithUndo` 不同步清理 `selectedUnstagedIds`
- [x] 1.3 修复内联新建分类 Enter+blur 重复创建：增加 `createConfirmedRef` 防护

## 2. 代码质量

- [x] 2.1 删除 `removeCurve` / `removeSelectedCurves` / `removeUnstagedCurves` 死代码，迁移测试
- [x] 2.2 提取 `filteredBatch` useMemo，消除 3 处重复过滤表达式

## 3. 验证

- [x] 3.1 `npx tsc --noEmit` 通过
- [x] 3.2 `npx vitest` 通过
- [x] 3.3 `npx playwright test` 通过