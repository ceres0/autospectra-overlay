# curve-deletion Delta

## MODIFIED Requirements

### Requirement: 删除操作可撤销

曲线删除操作（单条删除与"删除全部"）SHALL 支持事后撤销，采用 Toast + 撤销按钮模式，SHALL NOT 经过 zundo 历史栈（保持"原始曲线数据不进撤销历史"的设计约束）。删除 SHALL 立即生效并弹出含"撤销"按钮的 Toast，超时 8 秒。撤销 SHALL 恢复全量快照：曲线数据本体（含 `displayName`、`lineStyle` 覆盖）、`curveCategory` 分类映射、`offsets` 偏置、`visibleCurves` 成员、`stagingOrder` 原位顺序、`baselineId`（若被删曲线是基准线）。连续多次删除时新 Toast 顶替旧 Toast，仅最近一次删除可撤销。

#### Scenario: 删除后 Toast 撤销完整恢复

- **WHEN** 用户删除一条已设别名、自定义颜色、位于叠图区第 2 位的曲线，点击 Toast 的"撤销"
- **THEN** 该曲线恢复至原分类文件夹、别名与颜色保留、叠图区原位（第 2 位）、可见性恢复

#### Scenario: 删除基准线后撤销

- **WHEN** 用户删除当前基准线后点击"撤销"
- **THEN** 曲线恢复且 `baselineId` 恢复指向该曲线

#### Scenario: Toast 超时后不可撤销

- **WHEN** 用户删除曲线后 8 秒未点击"撤销"
- **THEN** Toast 消失，快照引用释放，该次删除不可再撤销

#### Scenario: 连续删除仅最近一次可撤销

- **WHEN** 用户连续删除曲线 A、曲线 B（B 的 Toast 顶替 A 的）
- **THEN** 仅 B 的 Toast 可撤销；A 的快照随被顶替的 Toast 释放

#### Scenario: 删除全部后撤销

- **WHEN** 用户点击"删除全部"删除 50 条未叠图曲线后点击"撤销"
- **THEN** 50 条曲线全部恢复至各自原分类，叠图区曲线不受影响

## REMOVED Requirements

### Requirement: 批量删除曲线

**Reason**: "删除选中"按钮已在叠图区/未叠图区分区改造中移除，批量删除由未叠图区"删除全部"承担；确认对话框被 Toast 撤销模式取代（见"删除操作可撤销"）。
**Migration**: 批量删除需求改由 `overlay-staging` 的"删除全部"与本 spec 的 Toast 撤销要求覆盖。
