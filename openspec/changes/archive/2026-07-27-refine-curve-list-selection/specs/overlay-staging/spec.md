# overlay-staging Specification

## MODIFIED Requirements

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
