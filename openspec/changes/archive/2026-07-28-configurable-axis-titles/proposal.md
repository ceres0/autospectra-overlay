## Why

当前 X 轴标题"时间"与 Y 轴标题"强度"为硬编码字符串，散落在 `WaterfallChart.tsx`、`exportPptx.ts`、`exportImage.ts` 三处。用户在不同实验场景（如 X 轴为波长/能量、Y 轴为吸光度/计数）无法自定义轴标题，每次导出后仍需手动改图。需将标题文本提升为可编辑 state，与显隐开关同处管理。

## What Changes

- 在 `uiStore` 新增 `xAxisTitle` / `yAxisTitle` 字符串字段（默认 `"时间"` / `"强度"`），通过 tracked `set` 进入 zundo 撤销历史。
- 在 `DisplaySettingsPanel` 的 X/Y 轴显隐 toggle 旁新增文本输入框，供用户编辑轴标题；输入遵循原生 `change` 事件（失焦提交），避免每次按键写 store。
- `WaterfallChart` 的 `xAxis.name` / `yAxis.name` 改为读 store 字段；`useMemo` deps 同步更新。
- `exportPptx.ts` 的轴标题文本改读 store；`exportImage.ts` 无需改动（其 `replaceMerge` 仅含 legend/dataZoom/grid，xAxis/yAxis 沿用 live option 的 name）。
- `persistence/index.ts` 序列化/反序列化/脏判定三处加入 `xAxisTitle`/`yAxisTitle`。
- `Toolbar` 工作区 JSON 导入/导出加入两字段。
- 旧工作区（无 `xAxisTitle`/`yAxisTitle`）导入时回退到默认值，无报错。

## Capabilities

### New Capabilities
<!-- 本变更未引入新能力，仅扩展已有 grid-axis-toggle 的契约 -->
_无_

### Modified Capabilities
- `grid-axis-toggle`: 在原 X/Y 轴显隐开关基础上，新增"轴标题文本可编辑"需求：标题文本 SHALL 存于 uiStore、默认值、可编辑、持久化、导入回退、影响图表渲染与 PPTX 导出。

## Impact

- **Store**：`src/store/uiStore.ts` 新增 2 字段 + 2 action。
- **持久化**：`src/persistence/index.ts` snapshot、hydrate、diff 三处扩展。
- **UI**：`src/components/toolbox/DisplaySettingsPanel.tsx` 新增 2 个文本输入；遵循 `color_input_native_change_event` 同类的原生 change 提交约束。
- **图表渲染**：`src/components/chart/WaterfallChart.tsx` 读 store。
- **导出**：`src/components/chart/exportPptx.ts` 读 store；`exportImage.ts` 无需改。
- **工作区 JSON**：`src/components/toolbar/Toolbar.tsx` 导入/导出扩展。
- **撤销/重做**：标题变更进入 zundo 历史（50 步），符合 `curve_data_in_zundo_history` 模式。
- **不涉及**：engine/parser 保持纯函数；无新增依赖；无双部署 base 路径影响。
