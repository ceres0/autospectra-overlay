# 决策记录

> 本文档记录项目中的关键设计决策与非Tauri踩坑修正的**理由**（为什么这样定）。
> 对于 **怎么做**（祈使规则），见 [AGENTS.md](../AGENTS.md)。
> 对于 Tauri 桌面端相关决策与坑，见 [TAURI_BUILD.md](TAURI_BUILD.md#技术决策)。
> 日期为记忆存档日（非原始决策日；如确知原始日期再修正）。

---

## color_palette_swatch_selection

- **日期**：2026-07-23
- **上下文**：调色板颜色块拖动时，onMouseDown 或 onClick 会在拖动过程中连续触发选中，导致预览抖动。
- **决策**：仅在鼠标抬起时选中一个颜色（`onMouseUp` 行为），拖动过程中不触发选中。
- **替代方案**：onClick（拖动时连续触发，否决）；onMouseDown（同，否决）。
- **状态**：生效
- **→ AGENTS.md**：已知坑「调色板颜色块拖动时不连续选中」

---

## datazoom_type_switch_resets_zoom

- **日期**：2026-07-23
- **上下文**：ECharts dataZoom 的 `type` 从 `'inside'` 切换到 `'slider'` 会导致组件重建，zoom 范围重置为 full range。这导致标签放置时 `convertYToPixel` 的结果与渲染时不一致（因 baseY 变化），标签跳跃。
- **决策**：始终保持 `type` 不变。非交互模式下用 `disabled: true` 阻止用户缩放但保留 zoom 范围，不切换 type。
- **替代方案**：切换 type 后手动恢复 zoom 范围（复杂、不可靠，否决）。
- **状态**：生效
- **→ AGENTS.md**：已知坑「ECharts dataZoom type 始终保持不变」

---

## color_input_native_change_event

- **日期**：2026-07-23
- **上下文**：React 的 `onChange` prop 绑定的是原生 `input` 事件。在 `<input type="color">` 取色器上，拖拽选取颜色期间 `input` 事件连续触发，导致 store 和颜色历史被中间色污染。
- **决策**：取色器改用原生 `change` 事件（`ref + addEventListener('change')`），仅在颜色确认时（鼠标松开取色器弹出框）触发一次。正确参照实现：`src/components/ui/useColorCommit.ts`。
- **替代方案**：节流/防抖 React onChange（仍会写中间色，否决）；仅用 React onChange 但延迟提交（复杂度高，否决）。
- **附加约束**（color_input_playwright_synthetic_event_limitation）：Playwright 合成的 `input`/`change` 事件无法触发 React 18 对 `<input type="color">` 的 `onChange`（React 值追踪对 color input 在合成事件下不工作），只有真实拖拽产生的可信事件才触发。因此取色器连续选色症状只能用真人拖拽复现，自动化回路只能钉住修复契约（原生 `change` 监听器对合成 `change` 会触发）。
- **状态**：生效
- **→ AGENTS.md**：已知坑「color input 用原生 change 事件」

---

## dual_deployment_target

- **日期**：2026-07-23
- **上下文**：项目同时面向 Web（GitHub Pages，base `/autospectra-overlay/`）和桌面（Tauri，base `./`）两种部署目标。两个目标的静态资源路径前缀不同。
- **决策**：`vite.config.ts` 的 base 路径通过 `process.env.TAURI_ENVIRONMENT` 条件化：桌面构建时设置 `TAURI_ENVIRONMENT=production` → base `'./'`；Web 构建时不设 → base `'/autospectra-overlay/'`。此条件不可硬编码。
- **替代方案**：两个独立 vite.config（维护成本高，否决）；运行时检测（hash 路由不适用，否决）。
- **状态**：生效
- **→ AGENTS.md**：已知坑「vite.config.ts base 路径必须保持条件化」

---

## right_panel_order_v2

- **日期**：2026-07-23
- **上下文**：右侧工具箱面板需要排序以匹配用户操作频率。
- **决策**：面板顺序为元数据（展开）→ 自动叠图（展开）→ 峰分析（折叠，个人维护版新增）→ 层间距（折叠）→ 标签样式（折叠）→ 曲线样式（折叠）→ 显示设置（折叠）。
- **替代方案**：字母序（不符合使用频率，否决）。
- **状态**：生效

---

## auto_overlay_panel_rename

- **日期**：2026-07-23
- **上下文**：原"自动对齐"面板功能扩展后名称不准确，且"数据处理"面板内容已并入其他面板。
- **决策**："自动对齐"面板改名为"自动叠图"，合入归一化和重置按钮；"数据处理"面板因内容已并入而删除。
- **替代方案**：保留原名（误导，否决）。
- **状态**：生效

---

## scaling_model_two_factor

- **日期**：2026-07-23
- **上下文**：缩放模型从三层（归一化层 × 全局层 × 手动层）过度复杂，用户难以理解。
- **决策**：简化为两乘数——归一化直接写入 `curveScales[id]`，去掉独立的 `normalizeFactors`；最终倍率 = `globalScale * curveScales[id]`。还原归一化 = 清空所有 `curveScales`。
- **替代方案**：保留三层（用户困惑，否决）；单层归一化（不够灵活，否决）。
- **状态**：生效
- **→ AGENTS.md**：状态管理「缩放模型两层」

---

## toolbox_panel_no_merge_default_collapsed

- **日期**：2026-07-23
- **上下文**：标签样式和曲线样式面板是否需要合并为一个面板。
- **决策**：标签样式和曲线样式面板不合并，两者默认折叠。初始展开状态仅包含"元数据"和"自动对齐"。
- **替代方案**：合并为一个面板（内部逻辑耦合降低可维护性，否决）。
- **状态**：生效

---

## label_edit_double_click

- **日期**：2026-07-23
- **上下文**：区间标签和点标签的编辑浮层触发方式需要明确，避免与拖拽移动冲突。
- **决策**：编辑浮层由双击触发（`onDoubleClick`），单击不触发。拖拽位移阈值 5px 判定为移动（超过阈值触发拖拽，未超过触发其他交互）。
- **替代方案**：单击触发编辑（与拖拽冲突，否决）；长按触发（不符合用户习惯，否决）。
- **状态**：生效
- **→ AGENTS.md**：已知坑「区间/点标签编辑双击触发，5px 阈值」

---

## overlay_agent_dialog_vision

- **日期**：2026-07-23
- **上下文**：最终功能愿景——用户通过自然语言描述叠图效果，由 agent 完成细节调整。
- **决策**：在工具箱提供一个对话框，由人用自然语言描述叠图效果，由 agent 完成叠图细节调整。前置工作包括：统一 OverlayParams 类型、Param API（getOverlayParams/setOverlayParams）、预设系统（meta 信息自动应用 + 手动导入导出）。
- **替代方案**：无（未来方向）。
- **状态**：未来/未实现

---

## curve_data_in_zundo_history

- **日期**：2026-07-28
- **上下文**：`curveStore` 经 zundo `temporal` 包裹但无 `partialize`，默认追踪整个 state（含 `curves` 完整数据）。原 AGENTS.md 与 `curveStore.ts` 注释声称"raw curve data must not enter undo history"，与无 `partialize` 的实现矛盾——曲线数据其实早已进历史。删除撤销原走独立的 `DeletionSnapshot`/`restoreDeletion` 快照机制，与 `temporal.undo()` 形成两套互相打架的路径。
- **决策**：方向 1——接受曲线数据以引用形式进入 zundo 历史。`removeCurves`（删除）与 `applyAlignmentOffsets`（对齐）均走 tracked `set` 入历史；Toast 撤销按钮改调 `temporal.undo()`，退役 `DeletionSnapshot`/`restoreDeletion`。curve id 含时间戳保证唯一，`temporal.undo()` 回放前态不会撞同名曲线，故无需原"never clobber"保护。
- **替代方案**：方向 2（加 `partialize` 排除曲线、删除走旁路 setState 只由 Toast 撤销）会放弃 Ctrl+Z 撤销删除，与用户诉求矛盾；方向 3（墓园机制）改动过大。均否决。
- **状态**：生效
- **→ AGENTS.md**：撤销/重做段落已修订为方向 1 表述

---

## uiStore_not_undoable

- **日期**：2026-07-28
- **上下文**：`state-management` spec 规定 `uiStore` 不挂载 zundo。曾有人把"视图设置（showGrid/showXAxis 等）不可 Ctrl+Z 撤销"误判为 bug。
- **决策**：`uiStore` 整体不进 zundo 历史——视图设置（showGrid/showXAxis/showYAxis/showLegend/labelStyle/lineStyle/xRange/yZoomRange）与纯 UI 态（面板折叠/interactionMode/selectionMode/selectedCurveId/colorHistory）均不可撤销。这是设计，非 bug：避免 Ctrl+Z 关面板/切模式等噪声淹没真正的数据操作历史。
- **替代方案**：按字段细分（视图设置可撤销、纯 UI 态不可）——增加复杂度且视图设置撤销价值低，否决。
- **状态**：生效（已知设计）

---

## undo_cooloff_known_limitation

- **日期**：2026-07-28
- **上下文**：zundo `handleSet` 的 400ms cool-off（`curveStore.ts:510-524`）会合并 cool-off 窗口内的连续 `set()`——新 state 覆写 `coolOffPending`，定时器到点只 flush 最后一份。对滑块拖拽是预期合并；但对快速离散动作（删除/对齐/切可见性间隔 <400ms）会丢中间帧，使该中间态不可单独撤销。
- **个人版修订**。快速导入、删除和 Toast 撤销能重现退回空工作区的问题。现在每个离散操作都立即记录自身的前态，批量入叠或批量对齐只执行一次 `set`。仅同一控件、同一目标的连续编辑允许在 400ms 内合并。撤销、重做、清空历史都会结束合并，取消延迟写入。
- **验证**。见 `src/store/__tests__/history.test.ts` 和 `e2e/curve-delete-undo.spec.ts`。

---

## csv_export_deferred

- **日期**：2026-07-28
- **上下文**：README 与 PRD（需求 6.7、范围条目、右键菜单条目）均声称支持「导出单条曲线数据为 CSV」，但代码中从未实现该功能（工具栏仅有 PNG / PPTX / 工作区 JSON 三种导出，全仓无 CSV 导出逻辑）。文档声称超前于实现。
- **决策**：CSV 导出暂缓。PRD 中相关条目从「现有能力」降级为「非目标/暂缓」并保留需求描述与恢复路径（`docs/2026-07-06_134131_prd-gap-analysis.md` TODO-5）；README 删除该声称。需求本身真实存在，不删除，仅降级保留可追溯性。
- **替代方案**：立即实现 CSV 导出——超出本次文档同步范围，用户选择移除声称，否决；整段删除需求——丢失历史意图，否决。
- **状态**：生效（暂缓）

---

## Tauri 相关决策

以下决策与 Tauri 桌面端相关，不在本文档重复，完整理由见 [TAURI_BUILD.md](TAURI_BUILD.md#技术决策) 和 [TAURI_BUILD.md](TAURI_BUILD.md#已知问题)：

- `tauri_desktop_framework` — Tauri v2 而非 Electron 的选型理由
- `webview2loader_dll_workaround_approach` — WebView2Loader.dll 打包方案演进（早期 package.json 包装脚本 → 最终 tauri.conf.json bundle.resources 映射 + 直接 `npx tauri build`）
- `tauri_bundle_resources_for_dll` — bundle.resources 映射格式 `{ "src": "dst" }` 而非数组
- `tauri_build_command` — 直接 `npx tauri build`，无需包装脚本
- `tauri_capabilities_fs_permission` — 使用 `fs:allow-write-file`（非不存在的 `fs:allow-write-binary-file`）
- `rust_gnu_toolchain_setup` — Rust GNU 工具链需将 `C:\msys64\mingw64\bin` 加入 PATH
