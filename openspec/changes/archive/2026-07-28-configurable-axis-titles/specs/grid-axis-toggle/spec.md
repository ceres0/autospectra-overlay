## ADDED Requirements

### Requirement: X 轴标题可编辑

系统 SHALL 提供可编辑的 X 轴标题文本，默认值为 `"时间"`。标题文本 SHALL 存于 `uiStore.xAxisTitle`（字符串），用户可在"显示设置"面板编辑。仅当 `showXAxis` 为真时，标题文本 SHALL 渲染到 ECharts 的 `xAxis.name`；为假时 `xAxis.name` SHALL 为空字符串。编辑提交 SHALL 使用原生 `change` 事件（input blur 时一次写入 store），禁用 React `onChange` prop 按键级写入。

#### Scenario: 默认 X 轴标题

- **WHEN** 应用加载且图表有数据
- **THEN** X 轴标题显示为 `"时间"`

#### Scenario: 编辑 X 轴标题

- **WHEN** 用户在"显示设置"面板 X 轴标题输入框输入 `"波长"` 并失焦
- **THEN** 图表 X 轴标题更新为 `"波长"`，并写入 `uiStore.xAxisTitle`

#### Scenario: 编辑不产生中间态写入

- **WHEN** 用户连续输入 `"波"`、`"波长"` 两个按键再失焦
- **THEN** store 仅写入 1 次（最终值 `"波长"`），不产生按键级中间态写入

#### Scenario: 标题在 X 轴隐藏时不显示

- **WHEN** `showXAxis` 为假
- **THEN** `xAxis.name` 渲染为空字符串，无论 `xAxisTitle` 值

### Requirement: Y 轴标题可编辑

系统 SHALL 提供可编辑的 Y 轴标题文本，默认值为 `"强度"`。标题文本 SHALL 存于 `uiStore.yAxisTitle`（字符串），用户可在"显示设置"面板编辑。仅当 `showYAxis` 为真时，标题文本 SHALL 渲染到 ECharts 的 `yAxis.name`；为假时 SHALL 为空字符串。编辑提交 SHALL 使用原生 `change` 事件，禁用 React `onChange` 按键级写入。

#### Scenario: 默认 Y 轴标题

- **WHEN** 应用加载且图表有数据，且 `showYAxis` 为真
- **THEN** Y 轴标题显示为 `"强度"`

#### Scenario: 编辑 Y 轴标题

- **WHEN** 用户编辑 Y 轴标题为 `"吸光度"` 并失焦
- **THEN** 图表 Y 轴标题更新为 `"吸光度"`

#### Scenario: 标题在 Y 轴隐藏时不显示

- **WHEN** `showYAxis` 为假
- **THEN** `yAxis.name` 为空字符串

### Requirement: 轴标题持久化

`xAxisTitle` / `yAxisTitle` SHALL 通过 localForage 持久化到 IndexedDB，纳入工作区 JSON 的 uiSnapshot。导入旧工作区（JSON 无 `xAxisTitle` / `yAxisTitle` 字段）SHALL 回退到默认值 `"时间"` / `"强度"`，无报错。

#### Scenario: 刷新后标题保留

- **WHEN** 用户编辑 X 轴标题为 `"能量"`、Y 轴标题为 `"计数"` 后刷新
- **THEN** 标题保持 `"能量"` / `"计数"`

#### Scenario: 旧工作区回退默认值

- **WHEN** 导入无 `xAxisTitle` / `yAxisTitle` 字段的旧工作区 JSON
- **THEN** 两标题回退为 `"时间"` / `"强度"`，无报错

### Requirement: 轴标题同步到导出

PPTX 导出 SHALL 使用 `uiStore.xAxisTitle` / `yAxisTitle` 作为轴标题文本，与图表渲染一致。PNG 导出 SHALL 通过 live ECharts option 的 `xAxis.name` / `yAxis.name` 继承当前标题（无需独立读取 store）。

#### Scenario: PPTX 导出含编辑后标题

- **WHEN** 用户编辑 X 轴标题为 `"波长"` 后导出 PPTX
- **THEN** 导出文件中 X 轴标题为 `"波长"`

#### Scenario: PNG 导出含编辑后标题

- **WHEN** 用户编辑 Y 轴标题为 `"吸光度"` 后导出 PNG
- **THEN** 导出图片中 Y 轴标题为 `"吸光度"`

### Requirement: 工作区 JSON 导入导出标题字段

工作区 JSON 导出 SHALL 包含 `xAxisTitle` / `yAxisTitle` 字段。导入 SHALL 读取并应用两字段。

#### Scenario: 导出包含标题字段

- **WHEN** 用户导出工作区 JSON
- **THEN** JSON 含 `xAxisTitle` 与 `yAxisTitle` 字段，值为当前标题

#### Scenario: 导入含标题字段的工作区

- **WHEN** 用户导入含 `xAxisTitle: "波长"` / `yAxisTitle: "吸光度"` 的工作区 JSON
- **THEN** 两标题分别设为 `"波长"` / `"吸光度"`
