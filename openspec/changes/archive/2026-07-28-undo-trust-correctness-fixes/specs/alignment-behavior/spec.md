## ADDED Requirements

### Requirement: 对齐偏置写入经 zundo 原子入历史

一键对齐的偏置写入 SHALL 经 curveStore tracked action（zundo `handleSet` 包过的 `set`）提交，SHALL NOT 通过 `useCurveStore.setState({ offsets })` 直接写 store（绕过 zundo）。整批 N 条目标曲线的偏置 SHALL 在单次 `set` 调用内一次性提交，形成单条原子历史条目，使 `temporal.undo()` 一次撤销整次对齐结果（而非逐条撤销）。

#### Scenario: 对齐结果可经 Ctrl+Z 一次撤销

- **WHEN** 用户对 5 条目标曲线执行一键对齐，整批偏置经单次 tracked `set` 提交，随后焦点不在可编辑文本元素并按下 Ctrl+Z
- **THEN** `temporal.undo()` 回放对齐前态，5 条曲线的 `offsets` 全部恢复为对齐前值（一次撤销整次对齐，而非逐条）

#### Scenario: 对齐结果可经重做恢复

- **WHEN** 用户撤销整次对齐后按下 Ctrl+Y（或 Ctrl+Shift+Z）
- **THEN** `temporal.redo()` 恢复对齐结果，5 条曲线偏置重新应用

#### Scenario: 直接 setState 绕过被禁止

- **WHEN** 实现试图用 `useCurveStore.setState({ offsets: newOffsets })` 提交对齐偏置
- **THEN** 该路径绕过 zundo `handleSet`，对齐不入历史、Ctrl+Z 撤不掉，SHALL 被代码审查拒绝；提交 SHALL 改走 tracked action

#### Scenario: 对齐紧跟前操作受 cool-off 已知限制

- **WHEN** 用户在前一次操作后 <400ms 内立即执行一键对齐
- **THEN** 受 zundo 400ms cool-off 影响，对齐可能与前操作合并为单条历史（丢中间帧）；该限制为已知设计（见 `undo_cooloff_known_limitation` 决策记录），本轮不修
