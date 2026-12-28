# alignment-behavior Specification

## Purpose
曲线对齐操作的行为规范，包括对齐幂等性、ROI 与可视范围同步、以及缩放状态保留。
## Requirements
### Requirement: 对齐操作不累积偏移量 (overwrite semantics)

对已对齐的曲线再次执行对齐操作时，系统 SHALL NOT 产生额外的偏移累积。对齐算法 SHALL 基于当前已偏移的数据计算增量调整量，确保多次对齐结果一致（幂等性）。The target's NEW xOffset SHALL be computed as `result.xOffset + baselineOffset.xOffset`, OVERWRITING the target's previously-existing manual xOffset (the target's old xOffset is not preserved). The target's existing yOffset IS applied when building the adjusted target data (`adjTarget`). Idempotency holds for already-aligned curves. 执行对齐时 SHALL 尊重 `locked` 曲线——`locked` 为 true 的曲线 SHALL NOT 被修改其 `xOffset`（其 `yOffset` 的锁定语义同横向，按需）。

#### Scenario: 多次对齐结果一致

- **WHEN** 用户对同一组曲线连续点击"一键对齐"按钮多次
- **THEN** 每次对齐后各非锁定曲线的 xOffset 值保持不变——幂等性保证重复对齐不累积偏移；但曲线原有的手动 xOffset SHALL 被对齐结果覆盖

#### Scenario: 对齐跳过锁定曲线

- **WHEN** 用户对含锁定曲线的曲线组点击"一键对齐"
- **THEN** 锁定曲线 xOffset 不变，其余曲线正常对齐

### Requirement: 对齐操作保留图表缩放状态

对齐操作 SHALL NOT 重置图表的 dataZoom 缩放/平移状态。用户在对齐前后 SHALL 看到相同的 X 轴可视范围。

#### Scenario: 对齐后缩放状态不变

- **WHEN** 用户缩放到特定 X 轴范围后点击"一键对齐"
- **THEN** 图表保持当前缩放范围，不对 dataZoom 进行重置

### Requirement: ROI 范围跟随 X 轴可视范围 (SelectAll↔DeselectAll resets xRange)

ROI 范围 SHALL 跟随 `uiStore.xRange`。`xRange` 的写入来源 SHALL 为 ECharts 真实可视范围（通过 `getXAxisExtent()` 读取），而非曲线数据首尾点取整后的全量范围。仅当尚不存在有效 `xRange`、或可见曲线集合由空变为非空（首次出现可见曲线）时，系统 SHALL 执行一次初始化写入；该初始化写入 SHALL 在 chart 完成本次 option 落地之后读取真实可视范围，若读取失败则回退到曲线数据首尾点取整（`Math.floor(dataMin)` / `Math.ceil(dataMax)`）。常规可见性切换（加入/移出叠图、保留至少一条可见曲线）SHALL NOT 覆写既有的 `xRange`，从而 ROI 也不被重置。WHEN `setAllCurvesVisibility(false)` makes `visibleIds` empty, the `hasInitializedXRange` flag SHALL be reset; a subsequent `setAllCurvesVisibility(true)` SHALL re-seed `xRange` from data extent, OVERWRITING the user's previous zoom range. 用户缩放/平移图表时，ROI SHALL 自动同步到当前可视范围。xAxis SHALL 显式设置 `min`/`max` 为取整后的数据范围，阻止 ECharts nice 取整。

#### Scenario: 加载曲线后 ROI 自动设置

- **WHEN** 用户加载曲线数据并勾选显示
- **THEN** ROI 范围自动设置为 ECharts 真实可视范围（取整后的数据范围，如 `[0, 45]`），xAxis 范围一致

#### Scenario: 缩放图表后 ROI 同步更新

- **WHEN** 用户通过滚轮或滑块缩放图表
- **THEN** ROI 范围自动更新为当前可视范围

#### Scenario: 加入叠图后 ROI 不被重置

- **WHEN** 用户已缩放到特定 X 轴可视范围（如 `[500, 1500]`），随后将一条未叠图曲线加入叠图区
- **THEN** `uiStore.xRange` 与 ROI 均保持为该可视范围（`[500, 1500]`），不被覆写为全量数据范围，且图表 dataZoom 视口保持不变

#### Scenario: 移出叠图后 ROI 不被重置

- **WHEN** 用户已缩放到特定 X 轴可视范围，随后取消勾选某条可见曲线（仍至少保留一条可见曲线）
- **THEN** `uiStore.xRange` 与 ROI 保持为当前可视范围，不被覆写为全量数据范围

#### Scenario: 全选切换后 ROI 重置

- **WHEN** 用户已缩放到特定 X 轴可视范围，随后点击"取消全选"（`visibleIds` 变为空），再点击"全选"
- **THEN** `hasInitializedXRange` 被重置，全选时 `xRange` SHALL 从当前数据范围重新初始化，用户之前的缩放范围 SHALL 被覆盖

### Requirement: 对齐目标范围限定为可见叠图曲线

一键对齐 SHALL 仅对当前叠图区可见曲线（即同时存在于 `stagingOrder` 与 `visibleCurves` 中的曲线）执行偏移计算与写入，SHALL NOT 对未叠图或不可见曲线的 `offsets` 产生任何变更。对齐按钮的禁用条件 SHALL 基于可见曲线数量：当可见曲线数少于 2 或不存在基准线时，按钮 SHALL 禁用。

#### Scenario: 不可见曲线偏移不被修改

- **WHEN** 存在 3 条曲线，其中 1 条未勾选显示（不在 `visibleCurves`），用户点击"一键对齐"
- **THEN** 仅 2 条可见曲线参与对齐，未勾选曲线的 `offsets` 保持点击前的值不变

#### Scenario: 可见曲线不足时按钮禁用

- **WHEN** 叠图区可见曲线数为 1（仅基准线本身，无非基准目标）
- **THEN** "一键对齐"按钮处于禁用态，无法点击

### Requirement: 对齐 Worker 异常处理

当对齐算法通过 Web Worker 执行时，系统 SHALL 同时挂载 `onmessage` 与 `onerror`（及 `onmessageerror`）。Worker 异常时 SHALL：拒绝对应 Promise、`terminate()` 该 Worker、终止对齐进度（将进度状态重置为无进度）、恢复对齐按钮为可用态，并向用户给出失败提示。SHALL 确保任何异常路径下进度状态不被永久挂起、按钮不被永久禁用。

#### Scenario: Worker 抛错后可重试

- **WHEN** 对齐过程中 Worker 触发 `onerror`
- **THEN** 进度提示消失，按钮恢复可用，用户可再次点击"一键对齐"重试

#### Scenario: 对齐完成正常清理

- **WHEN** 对齐算法在所有目标曲线上正常完成
- **THEN** 所有临时 Worker SHALL 被 `terminate()`，进度状态重置，按钮恢复可用

### Requirement: 自动叠图埋点

自动叠图操作完成后，系统 SHALL 发送埋点事件。成功时 MUST 调用 `track('auto_overlay', { status: 'ok' })`，失败时 MUST 调用 `track('error', { errorType: 'overlay' })`。

#### Scenario: 自动叠图成功埋点

- **WHEN** 用户点击"一键对齐"且对齐全部完成
- **THEN** 系统发送 `track('auto_overlay', { status: 'ok' })`

#### Scenario: 自动叠图失败埋点

- **WHEN** 对齐过程中 Worker 抛出异常
- **THEN** 系统在 catch 中发送 `track('error', { errorType: 'overlay' })`

### Requirement: 归一化埋点

用户确认归一化操作后，系统 SHALL 调用 `track('normalize')` 发送埋点事件。

#### Scenario: 归一化确认埋点

- **WHEN** 用户在归一化确认弹窗中点击"确认"
- **THEN** 系统在执行 `normalizeAllPeak` 后发送 `track('normalize')`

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

### Requirement: 互相关返回矫正位移
互相关 SHALL 在有充分重叠的有效波形间寻找相关系数最高的位移，返回可直接加到目标横坐标的校正量。空、单点、常量或无有效匹配的 ROI SHALL 跳过偏置写入，保留原值。

#### Scenario: 向右漂移
- **WHEN** 目标峰相对参考峰右移两步，ROI 覆盖两峰
- **THEN** 目标左移两步，重复对齐结果不变

#### Scenario: 平坦 ROI
- **WHEN** 目标信号为常量
- **THEN** 不写入虚假位移或非有限值

