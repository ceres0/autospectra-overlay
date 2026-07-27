# state-management Specification

## MODIFIED Requirements

### Requirement: curveStore 初始状态

curveStore 初始状态 SHALL 包含以下字段，均为空值或默认：

- `curves: Record<string, CurveData>` — 空对象
- `offsets: Record<string, { xOffset: number; yOffset: number }>` — 空对象
- `visibleCurves: Record<string, boolean>` — 空对象，追踪当前可见的曲线 ID
- `stagingOrder: string[]` — 空数组，叠图区曲线 ID 的有序列表
- `layerSpacing: number` — 0，Y 轴层间距，默认不产生分层
- `baselineId: string | null` — null
- `braces: BraceAnnotation[]` — 空数组
- `categories: Array<{ id: string; name: string }>` — 预置 7 个系统分类（6 检项 `CE`/`CE-SDS`/`CEX`/`SEC`/`icIEF`/`Glycan` + `未分类`），按词表顺序，id 形如 `cat:CE-SDS`、`cat:uncategorized`
- `curveCategory: Record<string, string>` — 空对象，`curveId → categoryId` 映射，不在映射中的曲线隐式归 `cat:uncategorized`

#### Scenario: 初始状态验证

- **WHEN** 应用首次加载，未进行任何操作
- **THEN** `curves` 为空对象，`visibleCurves` 为空对象，`stagingOrder` 为空数组，`layerSpacing` 为 0，`baselineId` 为 null，`braces` 为空数组，`categories` 含 7 条系统分类，`curveCategory` 为空对象

### Requirement: addCurves 行为变更

`addCurves` action SHALL 将新曲线数据存入 `curves` 并初始化 `offsets`，但 SHALL NOT 自动将新曲线 ID 添加到 `visibleCurves` 集合或 `stagingOrder` 中。新曲线上传后默认不可见，位于未叠图区。`addCurves` SHALL 对每条新曲线调用 `classifyCurve(filename, metadata)`（详见 `curve-categorization` 的"自动分类器"要求）并将结果写入 `curveCategory[id]`。`addCurves` SHALL NOT 显式设置 `baselineId`；`baselineId` 由后续的 `toggleCurveVisibility` action 通过 `deriveBaseline` 派生。导入曲线后若没有任何可见曲线，`baselineId` 保持为 null。

#### Scenario: 上传曲线后不可见且已自动分类

- **WHEN** 调用 `addCurves` 添加新曲线
- **THEN** 曲线被存入 `curves`，其 ID 不在 `visibleCurves`/`stagingOrder` 中，图表不渲染该曲线；且 `curveCategory[id]` 已被分类器写入对应系统分类 id

#### Scenario: 导入曲线后不自动设置基线

- **WHEN** 调用 `addCurves` 且当前 `baselineId` 为 null
- **THEN** `baselineId` 保持为 null，基线由下一次 `toggleCurveVisibility` 时派生

### Requirement: removeCurve 行为增强

`removeCurve` action SHALL 在删除曲线时同时从 `visibleCurves` 集合、`stagingOrder` 数组与 `curveCategory` 映射中移除该曲线 ID。

#### Scenario: 删除可见曲线

- **WHEN** 调用 `removeCurve('curve_1')` 且 'curve_1' 在 `visibleCurves`、`stagingOrder` 与 `curveCategory` 中
- **THEN** 曲线从 `curves`、`offsets`、`visibleCurves`、`stagingOrder` 与 `curveCategory` 中同时移除

## ADDED Requirements

### Requirement: 分类生命周期 action

curveStore SHALL 提供以下分类相关 action，状态变更均经 `set` 由 zundo 入历史栈：`createCategory(name)`、`renameCategory(id, name)`、`deleteCategory(id)`、`setCurveCategory(curveId, categoryId)`、`setCurvesCategory(curveIds, categoryId)`、`reorderCategories(order)`。系统分类 id 的重命名/删除 SHALL 为 no-op；`deleteCategory` SHALL 不级联删曲线而清空其下曲线的 `curveCategory` 映射。行为细节详见 `curve-categorization` 的"文件夹生命周期 action"要求。

#### Scenario: 创建用户分类入历史

- **WHEN** 调用 `createCategory('自定义A')`
- **THEN** `categories` 末尾新增分类，`undo()` 可回退该次创建

#### Scenario: 删除用户分类不删曲线

- **WHEN** `cat:user1` 下有曲线，调用 `deleteCategory('cat:user1')`
- **THEN** `categories` 移除该分类，其下曲线的 `curveCategory` 映射清空（隐式归未分类），曲线数据保留

### Requirement: uiStore 新增 selectedUnstagedIds 状态

uiStore SHALL 新增 `selectedUnstagedIds: string[]` 字段，存储未叠图区被选中的曲线 ID，初始为空数组，SHALL NOT 入 zundo 历史（uiStore 不挂 zundo）。SHALL 提供 `setSelectedUnstagedIds(ids: string[])`、`toggleUnstagedSelection(id: string)`、`clearUnstagedSelection()` action。曲线删除时 SHALL 同步从该集合移除 id。行为细节（单击/Ctrl/Shift/范围限当前文件夹/筛选隐藏保留但不计入批量计数）详见 `curve-categorization` 的"未叠图统一选中集合"要求。

#### Scenario: 初始为空数组

- **WHEN** 应用首次加载
- **THEN** `selectedUnstagedIds` 为空数组

#### Scenario: 单击选中并清余

- **WHEN** 已选中 c1，单击 c2 行
- **THEN** `selectedUnstagedIds` 变为 `['c2']`

#### Scenario: 删除曲线同步清选中

- **WHEN** `selectedUnstagedIds` 含 c1，调用 `removeCurve('c1')`
- **THEN** `selectedUnstagedIds` 不再含 c1
