# Proposal: merge-ce-cesds-category

## Why

CE 和 CE-SDS 在色谱实验实践中是同一检项的不同命名/子类型，用户习惯将二者视为一组。当前独立的两个系统分类（`cat:CE`、`cat:CE-SDS`）分裂了本应同组的曲线，增加手动整理的摩擦。合并为一个 `CE\CE-SDS` 分类后，二者自动归入同一文件夹，零手动操作。

## What Changes

- **合并系统分类**：`cat:CE` 与 `cat:CE-SDS` 合并为 `cat:CE-SDS`（名称为 `CE\CE-SDS`），分类器匹配字面量同时包含 CE-SDS 和 CE 的三种写法（原始/大写/小写）。**BREAKING**：系统分类总数从 7 减为 6。
- **分类器更新**：`MATCH_ORDER` 移除独立的 CE 条目，合并条目放在 icIEF / CEX / SEC / Glycan 之后（末尾），CE 字面量不会误吞 CEX 子串。ASC fast-path 保持归入 `cat:CE-SDS`。
- **工作区快照升至 v7**：`curveCategory` 中 `cat:CE` → `cat:CE-SDS` 自动迁移；`categories` 中移除 `cat:CE` 条目，`cat:CE-SDS` 名称更新为 `CE\CE-SDS`。
- **Store 初始化**：`SYSTEM_CATEGORIES` 预置 6 个系统分类。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `curve-categorization`：检项词表从 6 项减为 5 项（CE/CE-SDS 合并），系统分类总数从 7 减为 6，分类器匹配顺序调整，`cat:CE-SDS` 名称变更为 `CE\CE-SDS`。
- `state-management`：工作区快照版本升至 v7，v6→v7 迁移处理 `curveCategory` 与 `categories` 中 CE 条目的合并。

## Impact

- `src/parser/classifyCurve.ts`：`SYSTEM_CATEGORIES` 移除 `cat:CE`，`cat:CE-SDS` 名称改为 `CE\CE-SDS`；`MATCH_ORDER` 调整顺序并将 CE 字面量并入合并条目。
- `src/store/curveStore.ts`：初始 `categories` 预置 6 个系统分类（`resetWorkspace` 也已引用）。
- `src/persistence/index.ts`：`buildWorkspaceSnapshot` 版本升到 7；`applyWorkspaceSnapshot` 新增 v6→v7 迁移。
- `src/persistence/__tests__/index.test.ts`：新增 v6→v7 迁移测试。
- `src/parser/__tests__/classifyCurve.test.ts`：更新测试（CE 和 CE-SDS 均归 `cat:CE-SDS`）。
- `openspec/specs/curve-categorization/spec.md`：检项数、系统分类数、名称等更新。