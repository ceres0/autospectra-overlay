# state-management Specification

## MODIFIED Requirements

### Requirement: uiStore 新增 selectedUnstagedIds 状态

uiStore SHALL 维护 `selectedUnstagedIds: string[]` 字段，存储未叠图区被选中的曲线 ID，初始为空数组，SHALL NOT 入 zundo 历史（uiStore 不挂 zundo）。该集合 SHALL 仅服务于"移动到分类"批量与批量拖拽，SHALL NOT 参与入叠（入叠由文件夹 checkbox 独立承担）。SHALL 提供 `setSelectedUnstagedIds(ids: string[])`、`toggleUnstagedSelection(id: string)`、`clearUnstagedSelection()` action。曲线删除时 SHALL 同步从该集合移除 id。文件夹行 plain click SHALL 设 `selectedCurveId`（元数据），SHALL NOT 改变 `selectedUnstagedIds`；仅 Ctrl/Shift+click SHALL 操作 `selectedUnstagedIds`（详见 `curve-categorization` 的"未叠图统一选中集合"要求）。

#### Scenario: 初始为空数组

- **WHEN** 应用首次加载
- **THEN** `selectedUnstagedIds` 为空数组

#### Scenario: plain click 不入批量集合

- **WHEN** 用户 plain click 文件夹内曲线 c1
- **THEN** `selectedCurveId` = c1，`selectedUnstagedIds` 仍为 `[]`（不入叠、不入批量）

#### Scenario: Ctrl+点击切换批量集合

- **WHEN** `selectedUnstagedIds` 为 `['c1']`，Ctrl+点击 c2
- **THEN** `selectedUnstagedIds` 变为 `['c1','c2']`；再次 Ctrl+点击 c2 则移出 c2

#### Scenario: 删除曲线同步清选中

- **WHEN** `selectedUnstagedIds` 含 c1，调用 `removeCurve('c1')`
- **THEN** `selectedUnstagedIds` 不再含 c1

## ADDED Requirements

### Requirement: removeUnstagedCurves action

curveStore SHALL 提供 `removeUnstagedCurves()` action，删除所有当前未叠图（`!visibleCurves[id]`）的曲线：SHALL 从 `curves`/`offsets`/`curveScales`/`curveScaleOffsets`/`curveCategory` 中移除这些曲线，SHALL 清空其 `curveCategory` 映射。叠图区曲线（`visibleCurves[id]` 为真）SHALL NOT 受影响，`visibleCurves` 与 `stagingOrder` SHALL NOT 改变。该 action 供未叠图数据区"删除全部"按钮调用，状态变更经 `set` 由 zundo 入历史栈。

#### Scenario: 删除全部未叠图曲线保留叠图曲线

- **WHEN** 叠图区有 2 条曲线（c1、c3 staged）、未叠图区有 c2，调用 `removeUnstagedCurves()`
- **THEN** `curves` 仅保留 c1、c3；c2 从 `curves`/`offsets`/`curveCategory` 移除；`visibleCurves`/`stagingOrder` 不变（仍含 c1、c3）

#### Scenario: 叠图曲线的 curveCategory 映射保留

- **WHEN** 调用 `removeUnstagedCurves()` 后
- **THEN** staged 曲线的 `curveCategory` 映射 SHALL 保留（仅未叠图曲线的映射被清空）

#### Scenario: removeUnstagedCurves 入历史可撤销

- **WHEN** 调用 `removeUnstagedCurves()` 删除 N 条未叠图曲线
- **THEN** `undo()` SHALL 恢复被删除的曲线及其 `curveCategory` 映射
