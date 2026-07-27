# overlay-staging Specification

## MODIFIED Requirements

### Requirement: 叠图区与未叠图区分区

曲线列表 SHALL 分为两个区域："叠图区"（上部）和"未叠图数据区"（下部）。`stagingOrder` 中的曲线显示在叠图区，其余曲线显示在未叠图区。未叠图区 SHALL 按 `curveCategory` 映射将曲线分组到文件夹内显示（详见 `curve-categorization` 规范）。已进入叠图区（`staged` 为真）的曲线 SHALL 从其所在文件夹内隐藏，仅出现在叠图区；取消叠图后回到其 `curveCategory` 对应的文件夹内。

#### Scenario: 默认导入后曲线在未叠图区并自动归类

- **WHEN** 用户导入新曲线文件
- **THEN** 新曲线出现在"未叠图数据区"其自动分类对应的文件夹内，不在"叠图区"中

#### Scenario: 勾选曲线后自动进入叠图区并从文件夹隐藏

- **WHEN** 用户在未叠图区选中某条曲线并点击"纳入叠图区"
- **THEN** 该曲线从其文件夹移除，自动进入叠图区末尾，`visibleCurves` 和 `stagingOrder` 同步更新

#### Scenario: 取消勾选后曲线回到原文件夹

- **WHEN** 用户在叠图区取消勾选某条曲线的 checkbox
- **THEN** 该曲线从叠图区和 `stagingOrder` 中移除，回到其 `curveCategory` 对应的文件夹内，图表不再渲染该曲线

#### Scenario: 叠图区有标题，未叠图区按文件夹分组带各自标题

- **WHEN** 曲线列表中存在至少一条曲线
- **THEN** 叠图区上方显示"叠图区"标题及曲线数量；未叠图区按文件夹分组，每个文件夹标题头显示文件夹名及未叠图曲线数量
