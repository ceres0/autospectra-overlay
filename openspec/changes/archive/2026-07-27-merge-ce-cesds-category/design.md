# Design: merge-ce-cesds-category

## Context

当前系统有 7 个系统分类：CE-SDS、icIEF、CEX、SEC、Glycan、CE、未分类。CE 和 CE-SDS 在实践中是同一检项的不同命名，用户需要手动合并。分类器 `MATCH_ORDER` 按特异性优先排列：CE-SDS → icIEF → CEX → SEC → Glycan → CE（末尾），CE 在末位避免 `CE` 子串误吞 `CEX`。

## Goals / Non-Goals

**Goals:**
- CE 和 CE-SDS 归入同一文件夹 `CE\CE-SDS`
- 旧分类 id `cat:CE` 的曲线自动迁移到合并分类
- 分类器同时识别 CE-SDS 和 CE 字面量
- 保持 CEX 不被 CE 子串误吞

**Non-Goals:**
- 不合并其他检项
- 不改变用户手动分类的行为
- 不改变文件夹的 UI 交互

## Decisions

### D1 — 合并分类保留 id 为 `cat:CE-SDS`

保留 `cat:CE-SDS` 作为合并后的 id，名称改为 `CE\CE-SDS`。原因：(1) `cat:CE-SDS` 已是 ASC fast-path 的目标，改动面最小；(2) CE-SDS 是更具体的命名，CE 可视作其子集。`cat:CE` 从 `SYSTEM_CATEGORIES` 中移除。

### D2 — 合并条目在 MATCH_ORDER 的末位

现有顺序中 CE 在末尾（避免 CEX 被 CE 子串捕获）。合并后条目包含 CE-SDS 和 CE 两组字面量，若放在首位则 CE 字面量会优先匹配 `CEX`。放在末尾（icIEF → CEX → SEC → Glycan → 合并 CE\CE-SDS）保证 CEX 先被检出，CE 字面量仅在 blob 不含更特异的检项时才命中。

### D3 — 字面量合并策略

合并条目包含 5 个字面量：`CE-SDS`、`CE`、`CE-SDS` 大写（同原始）、`ce-sds` 小写、`ce` 小写。去重后保留 4 个（`CE-SDS`、`CE`、`ce-sds`、`ce`）。匹配时按原始定义顺序尝试，先 `CE-SDS` 再 `CE`，但实践中二者指向同一 categoryId，顺序不影响结果。

### D4 — 工作区快照 v6→v7 迁移

在 `applyWorkspaceSnapshot` 中新增 v6→v7 迁移：

1. `curveCategory`：遍历查找值为 `cat:CE` 的条目，改为 `cat:CE-SDS`。
2. `categories`：移除 `id === 'cat:CE'` 的条目；将 `id === 'cat:CE-SDS'` 的条目 `name` 改为 `'CE\\CE-SDS'`（注意 JSON 转义）。
3. `buildWorkspaceSnapshot` 版本号升至 7。

## Risks / Trade-offs

- [`cat:CE` 在用户手动创建的分类中残留] → 迁移仅覆盖系统分类，若用户创建了同名分类 `cat:CE` 则不受影响（用户分类 id 以 `cat:user_` 前缀生成，不会冲突）。
- [旧分类器测试依赖 `cat:CE` 独立存在] → 更新 `classifyCurve.test.ts`，CE 和 CE-SDS 字面量均期望返回 `cat:CE-SDS`。
- [CEX 误吞风险] → 合并条目放在末尾，`CEX` 字面量在合并条目之前被检出，不受 CE 子串影响。
- [回退兼容] → 若需回退，v6 快照中的 `cat:CE` 已不存在于 store，回退后旧曲线落入未分类。需手动迁移脚本恢复。

## Migration Plan

1. 更新 `classifyCurve.ts`（分类器 + 常量）
2. 更新 `curveStore.ts`（初始 `categories`）
3. 更新 `persistence/index.ts`（v7 版本 + 迁移函数）
4. 更新 `persistence/__tests__/index.test.ts`（v6→v7 迁移用例）
5. 更新 `classifyCurve.test.ts`（CE 和 CE-SDS 期望值）
6. 部署后，已有 workspace 的 v6 快照在首次加载时自动迁移 v6→v7

## Open Questions

（无）