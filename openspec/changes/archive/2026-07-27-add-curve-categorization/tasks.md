## 1. 自动分类器（纯函数，先于 store 改动）

- [x] 1.1 新建 `src/parser/classifyCurve.ts`：导出 `CATEGORY_IDS` 常量对象（`CE`/`CE_SDS`/`CEX`/`SEC`/`ICIEF`/`GLYCAN`/`UNCATEGORIZED` → `cat:*` 稳定 id）、`SYSTEM_CATEGORIES: Array<{id,name}>`（7 条按词表顺序）、`classifyCurve(filename, metadata): string` 纯函数。匹配规则：ASC 扩展名 fast-path → `cat:CE-SDS`；否则拼 metadata 所有 value 为 blob，按 `[CE-SDS, icIEF, CEX, SEC, Glycan, CE]` 特异性优先逐项 `blob.includes(literal)`，每项字面量 = `{name, name.toUpperCase(), name.toLowerCase()}` 去重，命中即停；全不命中 → `cat:uncategorized`。
- [x] 1.2 新建 `src/parser/__tests__/classifyCurve.test.ts`：覆盖 ASC fast-path、CDF 命中 detectorMethodName、CE-SDS 优先于 CE、CEX 优先于 CE、三态大小写匹配、无命中落未分类、空 metadata、无 metadata 字段。
- [x] 1.3 确认 `src/parser/` 不引入 React/DOM（`npx tsc --noEmit` 通过）。

## 2. curveStore 分类状态与 action

- [x] 2.1 `src/store/curveStore.ts`：`CurveState` 接口加 `categories: Array<{id:string;name:string}>` 与 `curveCategory: Record<string,string>`；初始状态 `categories: [...SYSTEM_CATEGORIES]`、`curveCategory: {}`。
- [x] 2.2 加 action：`createCategory(name): string`（末尾插入用户分类，返回新 id）、`renameCategory(id, name)`（系统分类 no-op）、`deleteCategory(id)`（系统分类 no-op；用户分类删除并清空其下曲线的 `curveCategory` 映射，不删曲线）、`setCurveCategory(curveId, categoryId)`（目标不存在则 no-op）、`setCurvesCategory(curveIds, categoryId)`、`reorderCategories(order)`（系统分类相对顺序不变）。
- [x] 2.3 `addCurves`：对每条新曲线调 `classifyCurve(filename, curve.metadata)` 并写 `curveCategory[id]`。
- [x] 2.4 `removeCurve`：在已有 set 里同步 `delete curveCategory[id]`。
- [x] 2.5 `removeSelectedCurves`：批量删除时同步清对应 `curveCategory` 映射。
- [x] 2.6 `resetWorkspace`：重置时保留 `categories`（系统分类预置）、清空 `curveCategory`。
- [x] 2.7 `src/store/__tests__/curveStore.test.ts` 加测试：初始 7 系统分类、createCategory 入历史可 undo、rename/delete 系统分类 no-op、deleteCategory 不删曲线只清映射、addCurves 自动分类、removeCurve 清映射、手动改分类不被后续 addCurves 覆盖。

## 3. uiStore 统一选中集合

- [x] 3.1 `src/store/uiStore.ts`：加 `selectedUnstagedIds: string[]`（初始 `[]`，不入 zundo）+ `setSelectedUnstagedIds(ids)`、`toggleUnstagedSelection(id)`（Ctrl+点击语义）、`clearUnstagedSelection()` action。
- [x] 3.2 `src/store/__tests__/uiStore.test.ts` 加测试：初始空、setSelectedUnstagedIds 覆盖、toggleUnstagedSelection 切换、clearUnstagedSelection 清空。

## 4. 持久化 v5→v6 迁移

- [x] 4.1 `src/persistence/index.ts`：`buildWorkspaceSnapshot` 加 `categories`/`curveCategory` 字段，`version` 5→6。
- [x] 4.2 `applyWorkspaceSnapshot`：对 `version < 6` 的快照，遍历 `curves`，对不在 `curveCategory` 映射中的曲线调 `classifyCurve(curve.metadata?.fileName ?? '', curve.metadata)` 填充；`categories` 缺失回退 `[...SYSTEM_CATEGORIES]`、`curveCategory` 缺失回退 `{}`；迁移顺序在 v4→v5 标注迁移之后。
- [x] 4.3 `src/persistence/__tests__/index.test.ts` 加测试：v5→v6 命中检项填充、v5 无 metadata 落未分类、v6 快照原样恢复、缺失 version 视为 v2 链式迁移到 v6、新字段两路径（IndexedDB + JSON）同步。

## 5. CurveList 未叠图区重构

- [x] 5.1 抽取文件夹分组逻辑：按 `curveCategory` 将未叠图曲线（`!visibleCurves[id]`）分组到各 `categories` 条目下；不在映射中的隐式归 `cat:uncategorized`。
- [x] 5.2 文件夹标题头组件：显示文件夹名 + 未叠图曲线数 `(N)` + "纳入全部 (N)" 按钮 + 折叠/展开切换 + 右键触发文件夹菜单 + 作为批量拖拽 drop target（`onDragOver`/`onDrop`）。
- [x] 5.3 文件夹内曲线行重构：删逐行 checkbox；行点击 = 选中并清余、Ctrl/Cmd+点击 = 切换、Shift+点击 = 范围选（限当前文件夹内）；保留颜色圆点、双击改显示名、右键曲线菜单、删除按钮。
- [x] 5.4 已叠图曲线在文件夹内隐藏：渲染时 `filter` 掉 `visibleCurves[id]` 为真的曲线。
- [x] 5.5 批量操作工具条：当 `selectedUnstagedIds.length > 0` 时显示，含"纳入叠图区 (N)"按钮（调 `toggleCurveVisibility` 批量入叠 + `clearUnstagedSelection`）；N 不含被搜索筛选隐藏的选中曲线。
- [x] 5.6 "纳入全部 (N)"：点击调 `setAllCurvesVisibility` 风格批量入叠该文件夹全部未叠图曲线（含折叠时隐藏的）。
- [x] 5.7 批量拖拽：拖动任一选中行携带整批 `selectedUnstagedIds`，落到目标文件夹标题头时调 `setCurvesCategory` 批量移动 + `clearUnstagedSelection`。
- [x] 5.8 文件夹创建入口：未叠图区顶部 `+` 按钮 → 命名框 → `createCategory`。
- [x] 5.9 文件夹重命名：双击文件夹标题进入编辑 → `renameCategory`；系统分类双击无反应。
- [x] 5.10 空文件夹显示折叠态带 `(0)`，不自动隐藏。

## 6. 搜索改为全局跨文件夹

- [x] 6.1 搜索逻辑改为遍历所有文件夹：含命中曲线的文件夹自动展开仅显示命中行，无命中的折叠置灰；叠图区行一并过滤。
- [x] 6.2 文件夹折叠态快照：搜索进入时记录当前折叠态，清空搜索时恢复。
- [x] 6.3 无匹配时显示"无匹配结果"，所有文件夹折叠置灰。

## 7. ContextMenu 扩展

- [x] 7.1 `src/components/data/ContextMenu.tsx`：加"移动到分类 ▸"子菜单，列出所有 `categories`（含未分类 + 6 检项 + 用户分类），末项"➕ 新建分类…"。
- [x] 7.2 子菜单点选分类 → 单选 `setCurveCategory` / 多选 `setCurvesCategory` + `clearUnstagedSelection`。
- [x] 7.3 末项"➕ 新建分类…" → 命名框 → `createCategory` + `setCurvesCategory` 即建即移。
- [x] 7.4 文件夹标题头右键菜单：用户分类给"新建分类文件夹/重命名/删除分类/折叠展开"，系统分类只给"折叠/展开"。
- [x] 7.5 删除分类 confirm 文案："该分类下的 N 条曲线将移至'未分类'，不会被删除"。

## 8. 验证

- [x] 8.1 `npx tsc --noEmit` 通过。
- [x] 8.2 `npx vitest` 全绿（含新增 classifyCurve/curveStore/uiStore/persistence 测试）。
- [x] 8.3 `npx playwright test` 全绿（更新受影响的 e2e，必要时新增分类交互 e2e）。
- [x] 8.4 `npm run build` 通过。
- [x] 8.5 用真实样本（.asc/.cdf/.arw）验证三态字面量命中率，记录是否需触发 token 边界后续优化（Open Question）。
