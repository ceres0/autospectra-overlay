## Context

`add-curve-categorization` 实现后实测暴露三个选择交互断层：(1) 多选入叠需键盘（文件夹行无 checkbox）；(2) 叠图区 checkbox（取消叠图）与 ×（删除）双"移除"并列混淆；(3) 叠图区头 `全选` = stage 所有曲线语义错位。根因：原变更把"进入/离开叠图"与"批量操作"统一到 `selectedUnstagedIds`（选中再动作模型），删掉文件夹 checkbox，且叠图行 checkbox 与 × 并列。

约束：分类基础设施（词表、`classifyCurve`、`categories`/`curveCategory`、持久化 v6、文件夹生命周期、全局搜索、移动到分类子菜单）不动；`stagingOrder`/`deriveBaseline`/层间距/归一化算法地基不动；zundo + localForage 复用。

## Goals / Non-Goals

**Goals:**
- 文件夹行恢复 checkbox = 入叠 toggle，零键盘多选入叠。
- 叠图区 × = 移出（常驻，无确认）；文件夹 × = 删除（hover，二次确认）—— zone-scoped × 语义。
- `selectedUnstagedIds` 职责收窄到仅移动，入叠完全由 checkbox 承担——根除"视觉选中但实际没选中"混淆根。
- 叠图区头仅 `全部移出`；未叠图区头加 `删除全部`（删所有未叠图曲线，叠图曲线不受影响）。
- 批量条改 `移动到分类 ▸ (N) · 取消`，删 `纳入叠图区`。
- 新增 `removeUnstagedCurves` action。
- 文件夹 plain click = `selectedCurveId`（元数据）；Ctrl/Shift = 批量移动选中。

**Non-Goals:**
- 不改分类器/词表/数据模型/持久化 v6。
- 不改文件夹生命周期 action、全局搜索、移动到分类子菜单、文件夹标题头右键菜单。
- 不改 `stagingOrder` 顺序语义/baseline 派生/层间距/归一化。
- 不引入嵌套文件夹、跨文件夹 Shift 范围选。
- 不改 e2e 的 PPTX 导出断言（仅改其 stage 入口从"全选"按钮 → dev seam）。

## Decisions

### D1: 入叠模型 = 逐行 toggle（文件夹 checkbox），非"选中再动作"

**选择**：文件夹行 checkbox = 入叠 toggle（勾选即入叠），取代原"选中 N → 纳入叠图区按钮"。
**理由**：连勾几条入叠是高频操作，checkbox 零键盘最直觉；"选中再动作"逼用户用 Ctrl/Shift 才能多选入叠，与 #1 痛点正撞。批量移动到分类是低频，保留 Ctrl/Shift 即可。
**替代**：(a) 保持"选中再动作"+加 lasso 框选——更重，否决；(b) 用 checkbox 列做批量选中复用——checkbox 已占用为"入叠"语义，复用重演 #2 双语义混淆，否决。

### D2: zone-scoped × —— 叠图区 × = 移出，文件夹 × = 删除

**选择**：同形 × 按 zone 区分语义。叠图区 × = 移出（常驻、无确认、数据保留）；文件夹 × = 删除（hover、二次确认、永久移除）。
**理由**：叠图区是"叠图成员"区，主操作是"取出"（数据保留，故常驻、无确认）；文件夹区是"数据生命周期"区，× = 销毁（破坏性，故 hover+confirm）。同形异义靠 zone+tooltip+confirm 区分，比"checkbox vs ×"双控件并列更清晰（#2 解）。叠图区无单行删除入口——删除已叠图曲线走"× 移出 → 文件夹 × 删除"两步，破坏性低频操作合理。
**替代**：(a) 叠图区保留 checkbox（取消叠图）+ ×（删除）—— 原状，#2 未解，否决；(b) 叠图区"移出"文字按钮 + × 删除 —— 两控件并列，不如单 × zone-scoped 简洁，否决。

### D3: `selectedUnstagedIds` 职责收窄到仅移动

**选择**：`selectedUnstagedIds` 仅服务于"移动到分类"批量 + 批量拖拽，SHALL NOT 参与入叠。入叠由 checkbox 独立承担。
**理由**：原模型让选中集合同时驱动"纳入叠图区"和"移动到分类"，致使 plain click 选中曲线后，选中态视觉（accent 高亮）暗示批量操作可用，但"纳入叠图区"与 checkbox 入叠语义重叠引混淆（刚修的 bug：取消叠图后 `selectedCurveId` 残留致"视觉选中但实际没选中"）。收窄后：入叠=checkbox（独立控件），批量移动=Ctrl/Shift 选中集合，两套机制不交叉，混淆根除。
**替代**：删 `selectedUnstagedIds` 全走单行右键移动——`未分类` 桶批量归档痛，否决。

### D4: 文件夹 plain click = `selectedCurveId`（元数据）

**选择**：文件夹行 plain click（无修饰键）设 `selectedCurveId`（元数据面板单选，原始直觉）；Ctrl/Shift = 批量选中（仅移动）。
**理由**：plain click 看元数据是原始行为，回归之；Ctrl/Shift 进批量模式，修饰键明确区分两套选中语义。`selectedCurveId` 高亮（accent/30）与 `selectedUnstagedIds` 高亮（accent/40）触发条件不同（plain vs Ctrl/Shift），不再互相暗示。
**替代**：plain click = 批量选中——则元数据面板无入口，否决。

### D5: 标题头区语义统一

**选择**：叠图区头仅 `全部移出`（unstage all，confirm）；未叠图区头加 `删除全部`（删所有未叠图曲线，confirm，叠图曲线不受影响）。删 `全选`/`取消全选`/`删除选中`。
**理由**：叠图区 = "仅叠图成员"，破坏性动作（删除）不应在此；未叠图区 = "数据生命周期"，删除归属此。`全选`（stage all）是 #3 错位语义，删之；要纳入整类用文件夹头"纳入全部"（更精确）。
**替代**：保留"删除选中"在叠图区头——与叠图区无单行删除入口的 zone 语义冲突，否决。

### D6: 新增 `removeUnstagedCurves` action

**选择**：curveStore 加 `removeUnstagedCurves()`，对称于 `removeSelectedCurves`，但删 `!visibleCurves[id]` 的曲线，保留 staged 与 `stagingOrder`/`visibleCurves`。
**理由**：未叠图区"删除全部"需要一个原子 action（避免 N 次 `removeCurve` 的 N 次 set/历史条目）；保留 staged 曲线符合"叠图区不受影响"的 zone 语义。经 `set` 入 zundo 历史，可撤销。
**替代**：在组件层循环调 `removeCurve` —— N 次历史条目、N 次 set，否决。

## Risks / Trade-offs

- **[Trade-off] 删除已叠图曲线需两步**（× 移出 → 文件夹 × 删除）。
  - **接受**：删除是低频破坏性操作，两步+确认合理；叠图区头"删除全部"提供批量删 staged 的捷径（但该入口已移除——实际上叠图区头不再有"删除全部"，故批量删 staged 需"全部移出 → 删除全部"两步）。若未来需高频单行删 staged，可考虑加右键"删除曲线"。
- **[Risk] zone-scoped × 同形异义可能初见困惑**。
  - **Mitigation**：tooltip 明确（"移出叠图区..." vs "删除曲线..."）；可见性区分（叠图区常驻 vs 文件夹 hover）；文件夹 × 有 confirm 兜底。
- **[Risk] `selectedUnstagedIds` 与 `selectedCurveId` 两套高亮并存**。
  - **Mitigation**：触发条件不同（plain vs Ctrl/Shift）、ring 强度不同（accent/30 vs /40）、语义不同（元数据 vs 批量移动）；plain click 选中的曲线不进 `selectedUnstagedIds`，批量操作不作用于它。
- **[Risk] e2e "全选"按钮被删，断言依赖**。
  - **Mitigation**：dev seam 加 `getCurveState`，e2e 改走 `setAllCurvesVisibility(true)`；已更新 `helpers.ts`+`export-pptx.spec.ts`。

## Migration Plan

代码已实现并验证（tsc/vitest/playwright/build 全绿，仅 pre-existing 失败）。本变更文档为事后对齐：归档 `add-curve-categorization` 后再归档本变更，则主 specs 先得初始模型、后被本变更覆盖为最终 (C)+(a) 模型。两变更同时 open 期间，本变更的 MODIFIED 需求为最新意图，取代 `add-curve-categorization` 中关于选择交互的部分。

## Open Questions

- 若未来高频需单行删除已叠图曲线，可在叠图区行加右键"删除曲线"（与文件夹 × 的删除语义一致）——本期不做，依赖"× 移出 → 文件夹 × 删除"两步路径。
