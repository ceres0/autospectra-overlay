## 1. 文件夹行 checkbox 恢复 + 入叠 toggle

- [x] 1.1 `CurveList.tsx`：文件夹行左槽加 checkbox = `onToggleVisibility(id)`（常驻，`stopPropagation`，tooltip "勾选纳入叠图区"）；勾选即入叠、取消即出叠。
- [x] 1.2 删文件夹行的"选中再纳入"路径（原 `stageSelected` + 批量条"纳入叠图区"按钮）。
- [x] 1.3 单测/e2e 验证连勾多个 checkbox 零键盘入叠。

## 2. zone-scoped × 语义

- [x] 2.1 叠图区行：删 checkbox；× 改为"移出"（`onToggleVisibility`，常驻可见，无 confirm，tooltip "移出叠图区..."）。
- [x] 2.2 文件夹行 ×：改为"删除"（`onRemoveCurve` + `window.confirm` 明示曲线名与不可撤销，hover 显现，tooltip "删除曲线..."）。
- [x] 2.3 `selectedCurveId` 高亮回归两区（回滚原 isSel 限定 staging 的热修），accent/30（元数据）vs accent/40（批量移动）视觉区分。

## 3. `selectedUnstagedIds` 职责收窄 + 元数据回归

- [x] 3.1 `handleUnstagedRowClick`：plain click = 设 `selectedCurveId`（元数据，原始直觉），SHALL NOT 改 `selectedUnstagedIds`；Ctrl/Shift = 批量选中（仅移动）。
- [x] 3.2 确认 plain-click 选中的曲线不被批量操作作用（`selectedUnstagedIds` 不含它）。

## 4. 标题头区语义统一

- [x] 4.1 叠图区头：删 `全选`/`取消全选`/`删除选中`；仅留 `全部移出`（`onUnstageAll` = `setAllCurvesVisibility(false)`，confirm）。
- [x] 4.2 未叠图区头：加 `删除全部`（`onRemoveUnstaged`，confirm，文案明示数量+不可撤销+叠图曲线不受影响）。
- [x] 4.3 `LeftPanel` props `onSelectAll`/`onDeselectAll`/`onRemoveSelected` → `onUnstageAll`/`onRemoveUnstaged`；删 `onSelectAll`。

## 5. 批量条改移动到分类

- [x] 5.1 批量条删"纳入叠图区 (N)"；改"已选 N 条 · 移动到分类 ▸ (N) · 取消"。
- [x] 5.2 新增 `batchMove` 菜单态（仅含移动子菜单，无 baseline/delete）；"移动到分类 ▸"按钮定位弹层。
- [x] 5.3 "取消"按钮 = `clearUnstagedSelection`。

## 6. `removeUnstagedCurves` action

- [x] 6.1 `curveStore` 加 `removeUnstagedCurves()`：删 `!visibleCurves[id]` 曲线，保留 staged 与 `stagingOrder`/`visibleCurves`，清对应 `curveCategory` 映射；经 `set` 入 zundo。
- [x] 6.2 `curveStore.test.ts` 加测试：staged 保留、unstaged 删除、映射清理、stagingOrder 不变、可 undo。

## 7. e2e 对齐

- [x] 7.1 `WaterfallChart.tsx` dev seam 加 `getCurveState`。
- [x] 7.2 `e2e/helpers.ts` + `e2e/export-pptx.spec.ts`："全选"按钮 → dev seam `getCurveState().setAllCurvesVisibility(true)`。

## 8. 验证

- [x] 8.1 `npx tsc --noEmit` 通过。
- [x] 8.2 `npx vitest` 全绿（含新增 `removeUnstagedCurves` 测试；唯一失败为 pre-existing `empower_raw2407.arw` 缺 fixture）。
- [x] 8.3 `npx playwright test` 全绿（唯一失败为 pre-existing `color-picker-commit`，git stash 验证非本变更引入）。
- [x] 8.4 `npm run build` 通过。
