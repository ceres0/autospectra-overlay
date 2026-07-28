# curve-deletion Specification

## Purpose
曲线删除功能，支持单条删除和批量删除，操作可通过 Toast 撤销模式恢复，撤销经 zundo 历史栈的 temporal.undo() 实现。

## Requirements
### Requirement: 删除单条曲线

系统 SHALL 允许用户从曲线列表中删除单条曲线。每条曲线旁边 SHALL 显示一个删除按钮（如 × 图标）。删除操作 SHALL 同时移除曲线数据及其关联的偏移量和可见性状态。

#### Scenario: 删除已勾选的曲线

- **WHEN** 用户点击某条已勾选曲线的删除按钮
- **THEN** 该曲线从曲线列表中移除，从图表中移除，且其复选框状态也被清除

#### Scenario: 删除未勾选的曲线

- **WHEN** 用户点击某条未勾选曲线的删除按钮
- **THEN** 该曲线从曲线列表中移除，不影响图表中其他曲线的渲染

#### Scenario: 删除基准线

- **WHEN** 用户删除当前基准线（baselineId 对应的曲线）
- **THEN** 该曲线被移除，baselineId 重置为 null

#### Scenario: 删除最后一条曲线

- **WHEN** 用户删除列表中最后一条曲线
- **THEN** 曲线列表显示空状态提示"尚未加载曲线数据"，图表显示空状态

### Requirement: 删除操作可撤销

曲线删除操作（单条删除与"删除全部"）SHALL 支持事后撤销。删除 SHALL 经 curveStore tracked `set`（zundo `handleSet` 包过的 `set`）执行，使其进入 zundo 历史栈，从而可被 `temporal.undo()` 撤销。删除 SHALL 立即生效并弹出含"撤销"按钮的 Toast，超时 8 秒。Toast 的"撤销"按钮 SHALL 调用 `useCurveStore.temporal.getState().undo()`（而非独立快照恢复路径），与 Ctrl+Z 走同一撤销通道。撤销 SHALL 回放删除前的完整 state，恢复曲线数据本体（含 `displayName`、`lineStyle` 覆盖）、`curveCategory` 分类映射、`offsets` 偏置、`visibleCurves` 成员、`stagingOrder` 原位顺序。系统 SHALL 退役独立的 `DeletionSnapshot` 快照机制与 `restoreDeletion` action——curve id 形如 `${name}_${Date.now()}_${i}` 含时间戳保证唯一，`temporal.undo()` 回放删除前态不会撞同名曲线，故无需原"never clobber 同名曲线"保护。连续多次删除时新 Toast 顶替旧 Toast，仅最近一次删除可通过 Toast 快捷撤销；但因删除均入 zundo 历史，Toast 过期后仍可经 Ctrl+Z 撤销。

**语义变更**：撤销删除即回到删除前的状态快照，会同时回滚删除后到撤销前的一切 curveStore 状态变更（含用户在删除后显式 `setBaseline` 选择的新基准线）。这是纯栈语义的固有结果——用户撤销删除的意图本就是回到删除前状态。基准线最终仍由 `deriveBaseline(stagingOrder, visibleCurves)` 派生，不由撤销操作直接覆盖。

#### Scenario: 删除后 Toast 撤销完整恢复

- **WHEN** 用户删除一条已设别名、自定义颜色、位于叠图区第 2 位的曲线，点击 Toast 的"撤销"（调 `temporal.undo()`）
- **THEN** 该曲线恢复至原分类文件夹、别名与颜色保留、叠图区原位（第 2 位）、可见性恢复

#### Scenario: 删除后 Ctrl+Z 撤销完整恢复

- **WHEN** 用户删除一条曲线后，焦点不在可编辑文本元素，按下 Ctrl+Z
- **THEN** 该曲线经 `temporal.undo()` 回放删除前态而完整恢复（数据本体、分类、偏置、可见性、staging 顺序）

#### Scenario: Toast 过期后仍可经 Ctrl+Z 撤销

- **WHEN** 用户删除曲线后 8 秒未点击 Toast"撤销"，Toast 消失，随后按下 Ctrl+Z
- **THEN** 因删除已入 zundo 历史，Ctrl+Z 仍能撤销该删除

#### Scenario: 撤销删除回滚删除后的显式基准线选择

- **WHEN** 曲线 A（当前基准线）被删除，用户显式 `setBaseline` 设曲线 B 为基准线，随后按 Ctrl+Z 撤销删除
- **THEN** state 回到删除前，曲线 A 恢复至叠图区原位，基准线由 `deriveBaseline(stagingOrder, visibleCurves)` 派生（A 若在末尾则自动成为基准线）；用户删除后显式选择的 B 在撤销时被回滚（符合"撤销删除即回到删除前状态"语义）

#### Scenario: 删除曲线后 selectedUnstagedIds 同步清理

- **WHEN** 曲线 c1 同时在 `selectedUnstagedIds` 中，用户删除 c1
- **THEN** `selectedUnstagedIds` 不再包含 c1，批量操作不受陈旧 id 影响

#### Scenario: 连续删除仅最近一次可经 Toast 撤销

- **WHEN** 用户连续删除曲线 A、曲线 B（B 的 Toast 顶替 A 的）
- **THEN** 仅 B 的 Toast 可快捷撤销；A 的 Toast 顶替后不可快捷撤销，但 A 与 B 的删除均入 zundo 历史，可经多次 Ctrl+Z 依次撤销

#### Scenario: 删除全部后撤销

- **WHEN** 用户点击"删除全部"删除 50 条未叠图曲线后点击"撤销"
- **THEN** `temporal.undo()` 回放删除前态，50 条曲线全部恢复至各自原分类，叠图区曲线不受影响