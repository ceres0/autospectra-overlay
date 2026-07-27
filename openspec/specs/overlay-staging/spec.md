# overlay-staging Specification

## Purpose
叠图区与未叠图数据区分区管理。支持拖拽排序，叠图区顺序决定图表渲染层级，基准线始终位于图表最下侧。
## Requirements
### Requirement: 叠图区与未叠图区分区

曲线列表 SHALL 分为两个区域："叠图区"（上部）和"未叠图数据区"（下部）。`stagingOrder` 中的曲线显示在叠图区，其余曲线显示在未叠图区。未叠图区 SHALL 按 `curveCategory` 映射将曲线分组到文件夹内显示（详见 `curve-categorization` 规范）。已进入叠图区（`staged` 为真）的曲线 SHALL 从其所在文件夹内隐藏，仅出现在叠图区；取消叠图后回到其 `curveCategory` 对应的文件夹内。

**入叠路径**：未叠图区曲线行的左槽 checkbox = 入叠 toggle（勾选即入叠），SHALL NOT 走"选中再动作"按钮。

**出叠路径（单行）**：叠图区行的 × = 移出（点击即移出，无确认，曲线回文件夹）。叠图区行 SHALL NOT 有 checkbox。

**标题头**：叠图区标题 SHALL 仅含 `叠图区 (N)` 计数与 `全部移出`（unstage all，confirm）——区语义统一为"仅叠图成员"，SHALL NOT 含 `全选`/`取消全选`/`删除选中`。未叠图数据区标题 SHALL 含 `未叠图数据区 (N)` 计数、`新建分类` 与 `删除全部`（删除所有未叠图曲线，confirm）——区语义统一为"数据生命周期"。

#### Scenario: 默认导入后曲线在未叠图区并自动归类

- **WHEN** 用户导入新曲线文件
- **THEN** 新曲线出现在"未叠图数据区"其自动分类对应的文件夹内，不在"叠图区"中

#### Scenario: 勾选 checkbox 入叠并从文件夹隐藏

- **WHEN** 用户在未叠图区某曲线行勾选 checkbox
- **THEN** 该曲线从其文件夹移除，自动进入叠图区末尾，`visibleCurves` 和 `stagingOrder` 同步更新

#### Scenario: 叠图区 × 移出后曲线回到原文件夹

- **WHEN** 用户点击叠图区某曲线行的 ×
- **THEN** 该曲线从叠图区和 `stagingOrder` 中移除，回到其 `curveCategory` 对应的文件夹内，图表不再渲染该曲线，曲线数据保留

#### Scenario: 叠图区标题头仅含全部移出

- **WHEN** 曲线列表中存在至少一条曲线
- **THEN** 叠图区标题头显示"叠图区 (N)"与"全部移出"按钮；SHALL NOT 显示"全选""取消全选""删除选中"

#### Scenario: 全部移出清空叠图层

- **WHEN** 叠图区有 N 条曲线，用户点击"全部移出"并确认
- **THEN** 所有 staged 曲线移出叠图区回到各自文件夹，`visibleCurves`/`stagingOrder` 清空，曲线数据保留

#### Scenario: 未叠图区标题含删除全部

- **WHEN** 未叠图数据区有曲线
- **THEN** 未叠图数据区标题头显示"未叠图数据区 (N)""新建分类""删除全部"按钮

#### Scenario: 删除全部仅删未叠图曲线

- **WHEN** 叠图区有 2 条、未叠图区有 3 条曲线，用户点击未叠图区"删除全部"并确认
- **THEN** 3 条未叠图曲线永久移除，叠图区 2 条曲线不受影响

### Requirement: 叠图区拖拽排序

叠图区中的曲线 SHALL 支持通过拖拽改变顺序。拖拽顺序 SHALL 对应图表中曲线的渲染位置顺序（第一条曲线位于最下侧，后续曲线依次向上叠加）。叠图区曲线行与文件夹曲线行均 SHALL 设置 `draggable`（排序拖拽与出叠拖拽共用行拖拽能力）。

#### Scenario: 拖拽改变顺序

- **WHEN** 用户在叠图区拖拽一条曲线到另一条曲线的位置
- **THEN** `stagingOrder` 数组顺序更新，图表中曲线渲染顺序同步更新

#### Scenario: 叠图区内排序拖拽不触发出叠

- **WHEN** 用户将叠图区曲线拖拽到叠图区另一行上
- **THEN** 仅触发排序，曲线保持在叠图区

### Requirement: 叠图区曲线拖回文件夹卸载

系统 SHALL 支持将叠图区曲线行直接拖拽到未叠图区某文件夹上完成出叠。落下时 SHALL 取消该曲线的叠图状态（`visibleCurves`/`stagingOrder` 移除，等价于点击行内 X）；若目标文件夹与该曲线当前 `curveCategory` 不同，SHALL 同时将其 `setCurveCategory` 移入目标文件夹。拖拽 payload SHALL 使用与未叠图批量拖拽不同的 `dataTransfer` type 以区分处理分支。

#### Scenario: 拖回当前分类文件夹

- **WHEN** 用户将叠图区曲线 A（当前分类 `cat:SEC`）拖到 `cat:SEC` 文件夹上
- **THEN** A 移出叠图区，出现在 `cat:SEC` 文件夹内，分类不变

#### Scenario: 拖到不同分类文件夹

- **WHEN** 用户将叠图区曲线 A（当前分类 `cat:SEC`）拖到 `cat:user1` 文件夹上
- **THEN** A 移出叠图区且 `curveCategory[A]` 变为 `cat:user1`，出现在 `cat:user1` 文件夹内

#### Scenario: 文件夹拖放区同时接受两类 payload

- **WHEN** 文件夹依次接收到未叠图批量拖拽（`application/x-unstaged-batch`）与叠图出叠拖拽
- **THEN** 两类拖拽各自走正确分支：前者仅移动分类，后者出叠 + 可选移动分类

### Requirement: 基准线渲染位置

基准线 SHALL 始终位于叠图区的最顶部（即图表渲染的最下侧，layerYOffset = 0）。其他曲线按 `stagingOrder` 顺序依次叠加 Y 偏移。

#### Scenario: 基准线在最下侧

- **WHEN** 叠图区中有多条曲线，基准线 ID 对应其中一条
- **THEN** 基准线在图表中的 Y 偏移始终为 0（最下侧），其他曲线从 Y 偏移 0 开始依次向上叠加

#### Scenario: 切换基准线后渲染位置更新

- **WHEN** 用户通过右键菜单切换基准线
- **THEN** 新基准线移至图表最下侧（layerYOffset = 0），原基准线按其在 `stagingOrder` 中的位置重新计算 Y 偏移

