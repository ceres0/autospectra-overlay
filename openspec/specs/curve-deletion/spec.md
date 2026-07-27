# curve-deletion Specification

## Purpose
曲线删除功能，支持单条删除和批量删除，操作可通过 Toast 撤销模式恢复，撤销 SHALL NOT 经过 zundo 历史栈。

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

曲线删除操作（单条删除与"删除全部"）SHALL 支持事后撤销，采用 Toast + 撤销按钮模式，SHALL NOT 经过 zundo 历史栈。删除 SHALL 立即生效并弹出含"撤销"按钮的 Toast，超时 8 秒。撤销 SHALL 恢复全量快照：曲线数据本体（含 `displayName`、`lineStyle` 覆盖）、`curveCategory` 分类映射、`offsets` 偏置、`visibleCurves` 成员、`stagingOrder` 原位顺序。基准线 SHALL 由 `deriveBaseline(stagingOrder, visibleCurves)` 派生，SHALL NOT 由快照直接覆盖（避免吞掉用户在删除后显式选择的新基准线）。连续多次删除时新 Toast 顶替旧 Toast，仅最近一次删除可撤销。

#### Scenario: 删除后 Toast 撤销完整恢复

- **WHEN** 用户删除一条已设别名、自定义颜色、位于叠图区第 2 位的曲线，点击 Toast 的"撤销"
- **THEN** 该曲线恢复至原分类文件夹、别名与颜色保留、叠图区原位（第 2 位）、可见性恢复

#### Scenario: 删除后用户显式切换基准线，撤销不覆盖

- **WHEN** 曲线 A（当前基准线）被删除，用户显式设曲线 B 为基准线，随后点击撤销恢复 A
- **THEN** A 恢复至叠图区原位，基准线由 stagingOrder 派生（A 恢复原位后若不在末尾则基准线不变；若在末尾则自动成为基准线），用户显式选择的 B 不被覆盖

#### Scenario: 删除曲线后 selectedUnstagedIds 同步清理

- **WHEN** 曲线 c1 同时在 `selectedUnstagedIds` 中，用户删除 c1
- **THEN** `selectedUnstagedIds` 不再包含 c1，批量操作不受陈旧 id 影响

#### Scenario: Toast 超时后不可撤销

- **WHEN** 用户删除曲线后 8 秒未点击"撤销"
- **THEN** Toast 消失，快照引用释放，该次删除不可再撤销

#### Scenario: 连续删除仅最近一次可撤销

- **WHEN** 用户连续删除曲线 A、曲线 B（B 的 Toast 顶替 A 的）
- **THEN** 仅 B 的 Toast 可撤销；A 的快照随被顶替的 Toast 释放

#### Scenario: 删除全部后撤销

- **WHEN** 用户点击"删除全部"删除 50 条未叠图曲线后点击"撤销"
- **THEN** 50 条曲线全部恢复至各自原分类，叠图区曲线不受影响