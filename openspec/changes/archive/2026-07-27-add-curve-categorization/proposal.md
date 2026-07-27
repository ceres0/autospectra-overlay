## Why

当前左栏数据区是一条扁平列表（叠图区 + 未叠图区），导入几十上百条曲线后无法按"检项"（CE、CE-SDS、CEX、SEC、icIEF、Glycan）归档查找，用户只能靠搜索框逐条定位。实验室真实场景里同一次导入往往横跨多个检项，缺分类组织使数据区在规模上去之后不可用。需要按检项自动归档 + 手动整理 + 文件夹组织，同时不破坏叠图区的扁平顺序语义（baseline 派生 / 层间距 / 归一化的算法地基）。

## What Changes

- 新增**自动分类器**（纯函数）：在曲线 metadata 全字段值里做大小写敏感子串检索，命中 6 检项词表 {CE, CE-SDS, CEX, SEC, icIEF, Glycan} 之一即归入；ASC 格式无视 metadata 直接归 CE-SDS；命中不到落"未分类"。特异性优先排序，CE 最后判（已被 CE-SDS/CEX 截走的不落 CE）。每项匹配字面量仅 {原始写法, 全大写, 全小写} 三种，无额外别名。
- 新增**分类数据模型**：`curveStore` 增加 `categories: Array<{id,name}>`（有序）+ `curveCategory: Record<curveId,categoryId>`；6 检项 + 未分类为系统保留稳定 id，用户可建/重命名/删自定义文件夹。扁平，不嵌套；删文件夹不级联删曲线（曲线落回未分类）。
- **叠图区与分类正交**：分类只管未叠图区，叠图区维持扁平有序。曲线正交持有 `categoryId` + `staged`。勾选进叠图区的曲线从其文件夹**隐藏**，取消勾选回原文件夹。`stagingOrder`/`deriveBaseline`/层间距/归一化不动。
- **统一选中交互**：未叠图行删逐行 checkbox；改为 `uiStore.selectedUnstagedIds: string[]` 多选（单击/Ctrl+点击/Shift 范围选，范围限当前文件夹内）。选中后可 ① "纳入叠图区"批量入叠 ② 右键→移动到分类 ③ 整批拖到文件夹标题头。叠图区行保留逐行 checkbox（取消单条叠图）。文件夹标题头加"纳入全部 (N)"按钮。
- **手动改分类 + 文件夹生命周期**：右键"移动到分类 ▸"子菜单（末项"➕ 新建分类…"即建即移）；拖到文件夹标题头；顶部 `+` 建空文件夹；双击文件夹标题重命名；右键"删除分类"+ confirm（系统保留分类不可重命名/删除）。
- **搜索范围改为全局跨文件夹**：含命中的文件夹自动展开仅显示命中，无命中折叠置灰；叠图区行一并过滤；清空搜索后恢复各文件夹折叠态。
- **持久化迁移 v5→v6**：快照加 `categories`/`curveCategory`；旧 v5 快照迁移时**重跑自动分类器**填充 `curveCategory`（旧曲线无手动赋值，无覆盖风险）。分类器只在 `addCurves` + v5→v6 迁移两处跑，不全局定时扫描，手动赋值不被后续 import 覆盖。

## Capabilities

### New Capabilities
- `curve-categorization`: 检项词表 + 自动分类器（纯函数）+ 分类数据模型（categories/curveCategory）+ 文件夹生命周期（建/重命名/删）+ 手动改分类 + 与叠图区的正交关系 + 未叠图统一选中与批量操作。

### Modified Capabilities
- `overlay-staging`: 叠图区维持扁平不变；但未叠图曲线不再扁平列出，改为按 `curveCategory` 分组到文件夹；勾选进叠图区的曲线从文件夹隐藏，取消回原位。叠图区/未叠图区的视觉分区语义调整。
- `curve-filter`: 搜索从扁平过滤改为全局跨文件夹匹配；含命中的文件夹自动展开仅显示命中、无命中折叠置灰；清空搜索恢复折叠态。
- `state-management`: `curveStore` 增加 `categories`/`curveCategory` 状态与 `createCategory/renameCategory/deleteCategory/setCurveCategory` 等 action；`addCurves` 调分类器；`removeCurve` 清映射。`uiStore` 增加 `selectedUnstagedIds`（不入 zundo 历史）。
- `workspace-persistence`: 快照 version 5→6，加 `categories`/`curveCategory` 字段；v5→v6 迁移重跑自动分类器填充 `curveCategory`。
- `context-menu`: 右键菜单新增"移动到分类 ▸"子菜单（含末项"➕ 新建分类…"）；文件夹标题右键新增"新建分类文件夹/重命名/删除分类"（系统保留分类只给折叠/展开）。

## Impact

- **新增**：`src/parser/classifyCurve.ts`（纯函数，禁引 React/DOM）+ 单测 `classifyCurve.test.ts`；curveStore 分类 action + 单测；persistence v5→v6 迁移 + 单测。
- **修改**：`src/store/curveStore.ts`（状态 + action + `addCurves`/`removeCurve`/`removeSelectedCurves` 接线）、`src/store/uiStore.ts`（`selectedUnstagedIds`）、`src/components/data/CurveList.tsx`（未叠图区重构为文件夹分组 + 折叠 + 选中 + 批量操作；叠图区基本不动）、`src/components/data/ContextMenu.tsx`（移动到分类子菜单）、`src/persistence/index.ts`（快照 v6 + 迁移）。
- **不动**：`src/parser/parseAsc.ts`/`parseCdf.ts`/`parseFile.ts`（分类器读 metadata，不改 parser）、`engine/`、叠图区顺序语义、baseline 派生、层间距、归一化。
- **风险（记录）**：`"ce"`/`"sec"` 大小写敏感子串可能命中英文自由文本（`process`/`section` 等）；若实测误判率高，后续加 token 边界，不在本次变更范围。
- **无新依赖**：分类器是纯函数，无 npm 新增。
