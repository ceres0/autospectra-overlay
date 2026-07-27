# overlay-staging Delta

## MODIFIED Requirements

### Requirement: 叠图区拖拽排序

叠图区中的曲线 SHALL 支持通过拖拽改变顺序。拖拽顺序 SHALL 对应图表中曲线的渲染位置顺序（第一条曲线位于最下侧，后续曲线依次向上叠加）。叠图区曲线行与文件夹曲线行均 SHALL 设置 `draggable`（排序拖拽与出叠拖拽共用行拖拽能力）。

#### Scenario: 拖拽改变顺序

- **WHEN** 用户在叠图区拖拽一条曲线到另一条曲线的位置
- **THEN** `stagingOrder` 数组顺序更新，图表中曲线渲染顺序同步更新

#### Scenario: 叠图区内排序拖拽不触发出叠

- **WHEN** 用户将叠图区曲线拖拽到叠图区另一行上
- **THEN** 仅触发排序，曲线保持在叠图区

## ADDED Requirements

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
