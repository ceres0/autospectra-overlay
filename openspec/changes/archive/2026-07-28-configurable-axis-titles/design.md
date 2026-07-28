## Context

AutoSpectraOverlay 的 X/Y 轴标题 `"时间"` / `"强度"` 当前为硬编码字面量，分布在三处：`WaterfallChart.tsx:455,468`（ECharts `xAxis.name`/`yAxis.name`）、`exportPptx.ts:181,202`（`slide.addText`）、`exportImage.ts`（通过 `replaceMerge: ['legend','dataZoom','grid']` 保留 live option 的 xAxis/yAxis name，无需改）。

显隐已 state 化（`uiStore.showXAxis/showYAxis`，见 `grid-axis-toggle` spec），但标题文本未 state 化。本变更新增两字段并复用现有 state→persistence→export 数据流：

- `uiStore` → Zustand `subscribe` → `persistence/index.ts`（debounce 500ms）→ IndexedDB
- `WaterfallChart` `useMemo` deps 读取 → 重渲染
- `exportPptx` 读 `useUiStore.getState()` → 导出
- `Toolbar` 导入/导出 JSON
- zundo 历史栈（depth 50）

约束：
- `parser/` / `engine/` 禁引 React/DOM，本变更不触及。
- 文本输入框须遵循 `color_input_native_change_event` 同类约束（原生 change 提交，避免按键级写 store 污染历史与渲染）。
- TypeScript 严格模式，禁 `as` 绕过。

## Goals / Non-Goals

**Goals:**
- X/Y 轴标题可在 `DisplaySettingsPanel` 编辑，默认 `"时间"` / `"强度"`。
- 标题变更进入撤销/重做历史。
- 标题持久化到 IndexedDB，纳入工作区 JSON 导入/导出。
- 旧工作区（无 `xAxisTitle`/`yAxisTitle`）导入无报错，回退默认值。
- 图表渲染、PPTX 导出、PNG 导出三处标题一致同步。

**Non-Goals:**
- 不支持标题字号/颜色/位置等样式编辑（保持现有 `nameGap`/`nameLocation` 硬编码）。
- 不支持单位后缀自动拼接。
- 不修改 `grid-axis-toggle` 的显隐行为本身。
- 不动 `exportImage.ts`（已通过 live option 继承 name）。

## Decisions

### D1: 标题字段置于 `uiStore`（非 `curveStore`）
**选择**：`xAxisTitle`/`yAxisTitle` 放入 `uiStore`，与 `showXAxis`/`showYAxis` 同处。
**理由**：标题是 UI/视图层属性，与曲线数据无关；`grid-axis-toggle` 的显隐状态已在 `uiStore`，标题天然同源；`persistence/index.ts` 的 uiSnapshot 序列化块只需加两字段，改动最小。
**备选**：放入 `curveStore` —— 拒绝，因标题不属于"曲线数据"，且 `curveStore` 持久化粒度是曲线数据，混入会污染数据层。

### D2: 编辑用受控 `<input>` + 原生 `change`（blur 提交），非 React `onChange`
**选择**：`DisplaySettingsPanel` 文本框为受控组件（value 读 store），但提交用 `ref.addEventListener('change')`，blur 时一次写 store。
**理由**：与 `color_input_native_change_event` 决策一致——避免按键级 `set` 触发 zundo 历史污染（每次按键入栈 50 步会迅速挤满历史并打断撤销语义）。原生 `change` 事件在 input blur 时触发一次。
**备选 A**：React `onChange`（每键触发）+ debounce —— 拒绝，zundo 历史仍记录中间态。
**备选 B**：本地 `useState` 草稿 + 显式"应用"按钮 —— 拒绝，多一次交互，无收益。
**注意**：Playwright 合成 `change` 事件对受控 input 有效（与 color input 的 React onChange 陷阱不同），可正常 e2e。

### D3: PPTX 导出读 `useUiStore.getState()`，与显隐一致
**选择**：`exportPptx.ts` 在 `showXAxis`/`showYAxis` 已读 `uiState` 的位置，追加读 `uiState.xAxisTitle` / `yAxisTitle`，替换硬编码字符串。
**理由**：复用现有读取点，零额外耦合。
**备选**：从 chart instance `getOption()` 反读 name —— 拒绝，PPTX 导出本就独立于 ECharts instance，反读引入隐式依赖。

### D4: 旧工作区导入回退默认值
**选择**：`persistence/index.ts` 反序列化时 `uiSnapshot.xAxisTitle ?? '时间'`、`yAxisTitle ?? '强度'`。
**理由**：与 `showXAxis` 旧 `showAxes` 兼容模式同构（`grid-axis-toggle` spec 已有此模式），无破坏。
### D5: 轴标题不纳入 zundo 撤销历史（与 uiStore 现有模式一致）

**选择**：`xAxisTitle`/`yAxisTitle` 使用 plain `set` 写入，不纳入 zundo 撤销/重做历史。
**理由**：`uiStore` 不挂载 zundo 中间件（仅 `curveStore` 挂载），这是项目的既定架构决策（`uiStore_not_undoable`）。`showXAxis`/`showYAxis`/`showGrid`/`showLegend`/`labelStyle`/`lineStyle` 等所有 UI 状态均不可撤销，轴标题与之一致。
**备选**：给 `uiStore` 加 zundo —— 拒绝，需要给所有 UI 状态的 `set` 加 cool-off、`partialize` 等，破坏现有架构且涉及 `state-management` 等 spec 修改，远超本变更范围。

## Risks / Trade-offs

- **[R1] 受控 input + 原生 change 的边界**：受控 value 在 store 未更新前不会反映用户按键，需用本地 `useState` 草稿桥接显示，blur 时提交。
  → **Mitigation**：`DisplaySettingsPanel` 维护本地草稿 state，`useEffect` 在 store 标题变更时同步草稿（撤销/重做场景）；`change` 事件触发时写 store 并同步草稿。参照 `useColorCommit` 模式但更简。
- **[R2] 撤销标题时光标位置**：撤销后草稿 state 须同步 store，否则 input 显示与 store 不一致。
  → **Mitigation**：`useEffect` 监听 store 标题变更 → 重置草稿；input 在 blur 提交后自然失焦，无光标残留问题。
- **[R3] PPTX 文本宽度计算**：`exportPptx.ts` 用 `pptTextWidthInch(title, 10)` 计算居中宽度，标题变长可能越界。
  → **Mitigation**：复用现有 `pptTextWidthInch` 动态计算，已自适应长度；超长标题用户自负（Non-Goal：不限制长度，但 UI 可加 `maxLength` 软约束如 20）。
- **[R4] e2e 测试覆盖**：Playwright 对文本框 `fill` + `blur` 可触发原生 `change`，可正常断言。
  → **Mitigation**：新增 e2e 用例验证编辑→渲染→撤销→导出链路。

## Migration Plan

- 无需数据迁移：新字段默认值即当前硬编码值，对存量工作区透明。
- 旧工作区导入走 `??` 回退，无破坏。
- 回滚：移除两字段 + 还原硬编码字符串即可，无 schema 不可逆变更。

## Open Questions

- 标题最大长度是否需硬限制？倾向 UI 层 `maxLength={20}` 软约束，不强制。实施时确认。
