# Tasks: merge-ce-cesds-category

## 1. 分类器更新

- [x] 1.1 `classifyCurve.ts`：`SYSTEM_CATEGORIES` 移除 `cat:CE` 条目，`cat:CE-SDS` 名称改为 `CE\CE-SDS`；`MATCH_ORDER` 移除 CE 独立条目，合并条目包含 CE-SDS 和 CE 的字面量（`CE-SDS`、`CE`、`ce-sds`、`ce`）
- [x] 1.2 `classifyCurve.test.ts`：更新 CE 和 CE-SDS 字面量测试期望值均为 `cat:CE-SDS`；新增 CEX 优先于 CE 子串的测试

## 2. Store 更新

- [x] 2.1 `curveStore.ts`：初始 `categories` 改为 6 个系统分类，`resetWorkspace` 的 `curveCategory` 清空逻辑不变

## 3. 工作区快照迁移

- [x] 3.1 `persistence/index.ts`：`buildWorkspaceSnapshot` 版本号升至 7；`applyWorkspaceSnapshot` 新增 v6→v7 迁移函数（`curveCategory` 中 `cat:CE` → `cat:CE-SDS`；`categories` 移除 `cat:CE`、`cat:CE-SDS` 名称改为 `CE\CE-SDS`）
- [x] 3.2 `persistence/__tests__/index.test.ts`：新增 v6→v7 迁移测试（含 CE 条目的迁移、无 CE 条目的不变）

## 4. 验证

- [x] 4.1 `npx tsc --noEmit` 通过
- [x] 4.2 `npx vitest` 通过
- [x] 4.3 `npx playwright test` 通过
- [x] 4.4 `npm run build` 通过