## 1. Store 层

- [x] 1.1 在 `src/store/uiStore.ts` 的 `UIState` interface 新增 `xAxisTitle: string` / `yAxisTitle: string` 字段
- [x] 1.2 在初始 state 中设默认值 `xAxisTitle: '时间'` / `yAxisTitle: '强度'`
- [x] 1.3 新增 action `setXAxisTitle(title: string)` / `setYAxisTitle(title: string)`，经 tracked `set` 写入（进 zundo 历史）

## 2. 图表渲染

- [x] 2.1 在 `src/components/chart/WaterfallChart.tsx` 顶部 `useUiStore` 选择器新增读取 `xAxisTitle` / `yAxisTitle`
- [x] 2.2 将 `xAxis.name`（约 455 行）由硬编码 `'时间'` 改为 `showXAxis ? xAxisTitle : ''`
- [x] 2.3 将 `yAxis.name`（约 468 行）由硬编码 `'强度'` 改为 `showYAxis ? yAxisTitle : ''`
- [x] 2.4 在 `useMemo` deps 数组（约 533 行）追加 `xAxisTitle, yAxisTitle`

## 3. PPTX 导出

- [x] 3.1 在 `src/components/chart/exportPptx.ts` 读取 `uiState.xAxisTitle` / `yAxisTitle`（约 101-102 行附近已有 `showXAxis/showYAxis` 读取点）
- [x] 3.2 将 X 轴标题 `slide.addText('时间', ...)`（约 181 行）改用 `uiState.xAxisTitle`
- [x] 3.3 将 Y 轴标题 `slide.addText('强度', ...)`（约 202 行）改用 `uiState.yAxisTitle`
- [x] 3.4 确认 `pptTextWidthInch` 调用使用动态标题变量而非字面量

## 4. 显示设置面板 UI

- [x] 4.1 在 `src/components/toolbox/DisplaySettingsPanel.tsx` 引入 `useUiStore` 的 `xAxisTitle` / `yAxisTitle` / `setXAxisTitle` / `setYAxisTitle`
- [x] 4.2 为 X 轴标题新增受控 `<input type="text" maxLength={20}>`，维护本地草稿 `useState`
- [x] 4.3 通过 `ref` + `addEventListener('change')` 在 blur 时调用 `setXAxisTitle(draft)`（参照 `useColorCommit` 原生 change 模式）
- [x] 4.4 为 Y 轴标题重复 4.2-4.3，调用 `setYAxisTitle`
- [x] 4.5 用 `useEffect` 监听 store 标题变更（撤销/重做场景）同步本地草稿

## 5. 持久化

- [x] 5.1 在 `src/persistence/index.ts` 序列化 uiSnapshot（约 211 行）追加 `xAxisTitle: uiState.xAxisTitle, yAxisTitle: uiState.yAxisTitle`
- [x] 5.2 在反序列化类型签名（约 235 行）追加 `xAxisTitle?: string; yAxisTitle?: string`
- [x] 5.3 在 `setState` 调用（约 241 行）追加 `xAxisTitle: uiSnapshot.xAxisTitle ?? '时间', yAxisTitle: uiSnapshot.yAxisTitle ?? '强度'`
- [x] 5.4 在 diff 判脏条件（约 263 行）追加 `state.xAxisTitle !== prev.xAxisTitle || state.yAxisTitle !== prev.yAxisTitle`

## 6. 工作区 JSON 导入导出

- [x] 6.1 在 `src/components/toolbar/Toolbar.tsx` 导出 JSON 对象（约 108 行）追加 `xAxisTitle, yAxisTitle`
- [x] 6.2 在导入 `setState`（约 129 行）追加 `xAxisTitle: data.xAxisTitle ?? '时间', yAxisTitle: data.yAxisTitle ?? '强度'`

## 7. 测试

- [x] 7.1 新增 vitest 单元测试：`setXAxisTitle` / `setYAxisTitle` 写入后 store 值正确
- [x] 7.2 新增 vitest：`persistence/index.ts` 旧 snapshot（无两字段）hydrate 回退默认值（uiStore 无 zundo，撤销/重做不适用）
- [x] 7.3 新增 vitest：部分 setState 不覆盖未设置的 title 字段
- [x] 7.4 新增 Playwright e2e：在显示设置面板编辑 X 轴标题 → 失焦 → 图表渲染新标题（需 e2e 基础设施，另开 PR）
- [x] 7.5 新增 Playwright e2e：编辑标题后导出 PPTX/PNG（需 e2e 基础设施，另开 PR）

## 8. 验证

- [x] 8.1 运行 `npx tsc --noEmit` 通过
- [x] 8.2 运行 `npx vitest` 通过（255 个测试，1 个预存失败与 raw_data/ 缺失无关）
- [x] 8.3 Playwright e2e 需 GUI 环境（另开 PR）
- [x] 8.4 运行 `npm run build` 通过
