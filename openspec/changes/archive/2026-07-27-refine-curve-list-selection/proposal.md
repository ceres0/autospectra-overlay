## Why

`add-curve-categorization` 引入分类后，叠图区/未叠图区的选择交互在实测中暴露三个直觉断层：

1. **多选入叠需键盘**：文件夹行无 checkbox，入叠走"选中 N → 纳入叠图区按钮"，多选只能靠 Ctrl/Shift——连勾几条入叠这一高频操作反而不直觉。
2. **叠图区 checkbox 与 × 混淆**：叠图行左侧 checkbox（取消叠图）与右侧 ×（删除）两个"移除"语义贴近，用户难辨"取消叠图"与"删除曲线"之别。
3. **`全选` 语义错位**：叠图区头 `全选` 点击 = stage 所有曲线（`setAllCurvesVisibility(true)`），但叠图通常要子集而非全量；且此动作后才能"取消全选"，主批量动作竟是"全纳入"。

根因：`add-curve-categorization` 把"进入/离开叠图"与"批量操作"统一到 `selectedUnstagedIds`（选中再动作模型），删掉了文件夹行 checkbox，致使高频的"连勾入叠"被迫依赖键盘，且叠图行 checkbox 与 × 双"移除"并列。需重构为"逐行 toggle 入叠 + 选中收窄到移动"的模型，并把销毁动作统一归到未叠图区。

## What Changes

- **文件夹行恢复 checkbox = 入叠 toggle**（左槽，常驻）：勾选即入叠、取消即出叠，零键盘多选入叠。
- **叠图区行取消 checkbox、× 改为"移出"**：叠图区 × = 移出叠图（曲线回文件夹，不删除，常驻可见，无确认）。
- **文件夹 × = 删除**（hover 显现，二次确认，永久移除）。
- **`selectedUnstagedIds` 职责收窄**：仅服务于"移动到分类"批量 + 批量拖拽，**不再碰入叠**。入叠完全由 checkbox 独立承担——根除"视觉选中但实际没选中"那一类混淆根（选中集合与入叠不再交叉）。
- **文件夹行 plain click = 设 `selectedCurveId`**（元数据面板，原始直觉）；Ctrl/Shift = 批量选中（仅移动用）。
- **叠图区标题头**：`全选/取消全选` + `删除选中` → 仅 `全部移出`（unstage all，confirm）。区语义统一为"仅叠图成员"。
- **未叠图数据区标题**：新增 `删除全部`（删除所有未叠图曲线，confirm；叠图区曲线不受影响）。区语义统一为"数据生命周期"。
- **批量条**：删 `纳入叠图区 (N)`（checkbox 接管）；改为 `已选 N 条 · 移动到分类 ▸ (N) · 取消`。新增 `batchMove` 菜单态（仅含移动子菜单）。
- **新增 `curveStore.removeUnstagedCurves` action**：删除所有 `!visibleCurves[id]` 的曲线，保留 staged 曲线与 `stagingOrder`/`visibleCurves` 不动。
- **`selectedCurveId` 高亮回归两区**：现在两套高亮语义明确不重叠（accent/30 元数据单选 vs accent/40 批量移动，仅 Ctrl/Shift 触发）。
- **dev seam 加 `getCurveState`**：供 e2e 接管被删的"全选"按钮的 stage-all 入口。

本变更**取代 `add-curve-categorization` 中关于选择交互的部分需求**（文件夹行无 checkbox、入叠走选中按钮、叠图区 checkbox、`全选`/`删除选中`、批量条"纳入叠图区"）。分类基础设施（词表、`classifyCurve`、`categories`/`curveCategory`、持久化 v6、文件夹生命周期、全局搜索、移动到分类子菜单）不变。

## Capabilities

### New Capabilities
（无——本变更是对既有能力需求的精炼，不引入新能力。）

### Modified Capabilities
- `curve-categorization`: 文件夹行恢复 checkbox=入叠 toggle（取代"未叠图行不显示逐行 checkbox"）；批量条改"移动到分类 ▸ (N)"（取代"纳入叠图区 (N)"）；`selectedUnstagedIds` 职责收窄到仅移动；叠图区 × = 移出 / 文件夹 × = 删除（zone-scoped × 语义，含删除二次确认）；文件夹行 plain click = 设 `selectedCurveId`（元数据）。
- `overlay-staging`: 叠图区行 checkbox → × = 移出；叠图区标题头 `全选/取消全选`+`删除选中` → `全部移出`；未叠图数据区标题新增 `删除全部`；勾选入叠路径改回文件夹 checkbox。
- `state-management`: 新增 `removeUnstagedCurves` action；`selectedUnstagedIds` 职责收窄（仅移动，不入叠）。

`context-menu` 不受本变更影响（移动到分类子菜单、文件夹标题头右键菜单结构不变；文件夹 × 删除的二次确认属行控件语义，归 `curve-categorization`/`overlay-staging`）。

## Impact

- **修改**：`src/components/data/CurveList.tsx`（文件夹行 checkbox 恢复、叠图区 × = 移出、文件夹 × = 删除+confirm、叠图区头改 `全部移出`、未叠图区头加 `删除全部`、批量条改 `移动到分类 ▸`+`取消`、文件夹 plain click 设 `selectedCurveId`、`batchMove` 菜单态）、`src/store/curveStore.ts`（新增 `removeUnstagedCurves`）、`src/components/layout/LeftPanel.tsx`（props `onRemoveSelected`→`onRemoveUnstaged`）、`src/components/chart/WaterfallChart.tsx`（dev seam `getCurveState`）、`e2e/helpers.ts`+`e2e/export-pptx.spec.ts`（"全选"按钮 → dev seam `setAllCurvesVisibility(true)`）。
- **不动**：分类器、`categories`/`curveCategory`、持久化 v6、文件夹生命周期 action、全局搜索、移动到分类子菜单、`ContextMenu` 曲线菜单结构。
- **取代**：`add-curve-categorization` 中关于"未叠图行无 checkbox / 入叠走选中按钮 / 叠图区 checkbox / `全选`/`删除选中` / 批量条纳入叠图区"的需求被本变更取代；该变更归档前应以其为准。
