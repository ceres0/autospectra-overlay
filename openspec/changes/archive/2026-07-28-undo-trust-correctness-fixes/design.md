## Context

`curveStore` 经 zundo `temporal` 中间件提供撤销/重做（`state-management` spec "zundo 中间件挂载"要求，`limit: 50`，400ms cool-off）。撤销信任依赖所有数据变更都经过 tracked `set`。但核验发现两处真实绕过与一路径分叉，加上持久化层一处冗余写入。

**当前撤销模型事实**（核验 `curveStore.ts:107-525`）：
- store 由 `temporal((set) => ({...}), { limit: 50, handleSet })` 包裹，注入的 `set` 即 zundo tracked set。
- `removeCurvesWithSnapshot`（`:149`）在 `:172` 调 tracked `set` → **删除本就进 zundo 历史**。但 `curveStore.ts:23-27` `DeletionSnapshot` 注释与 `AGENTS.md` 都声称"raw curve data must not enter undo history"，且无 `partialize` 配置 → 注释/文档与实现矛盾。
- Toast 撤销调 `restoreDeletion(snapshot)`（`:202`，又一次 tracked `set`）→ 作为新历史条目入栈，与 `temporal.undo()` 形成两套路径。
- `AlignmentControls.tsx:109` 用 `useCurveStore.setState({ offsets: newOffsets })` → **绕过** tracked `set`，对齐不入历史。

**核验排除项**（误判，本轮不动）：对齐 baseline 偏移"双计"实为正确数学（同一 `baselineOffset` 加到 ref 与 target 临时数据，相对运算抵消，存储时加回以落入共同绝对帧）；"二次对齐累加"实为 xOffset 覆盖、yOffset 保留；归一化覆盖手动缩放已有确认弹窗明示；导出恢复只换 legend/dataZoom/grid（series/xAxis/yAxis 未动）；restore 半应用态不可能（`applyWorkspaceSnapshot` 是纯函数先算完整对象再传 setState）。

## Goals / Non-Goals

**Goals:**
- 让一键对齐的偏置结果进入 zundo 历史，且整批 N 条曲线为单条原子历史（一次 Ctrl+Z 撤销整次对齐）。
- 让曲线删除的撤销路径统一为 `temporal.undo()`，退役 `restoreDeletion`/`DeletionSnapshot`/`removeCurvesWithSnapshot` 快照返回值。
- 让 `restoreWorkspace` 期间不触发订阅式 save，消除加载后冗余写回。
- 把"曲线数据以引用形式进 zundo 历史"的方向 1 决策落地到文档（AGENTS.md / curveStore 注释 / DECISIONS.md）。
- 记录 `uiStore_not_undoable` 与 `undo_cooloff_known_limitation` 两条已知限制。

**Non-Goals:**
- **不**收窄 zundo 400ms cool-off（`3.18`）——记为已知限制 + 后续 P2 草案（给离散动作开 `commitNow` 通道），本轮不动以避免滑块/拖拽连续态回归。
- **不**改对齐/归一化数学（簇 II 全部移出）。
- **不**改导出/持久化的恢复逻辑（簇 III 除 `3.15` 守卫外均为误判）。
- **不**给 uiStore 加 zundo（视图设置与纯 UI 态均不可撤销，`2.13` 为已知设计）。
- **不**引入 `partialize` 排除曲线数据——方向 1 接受曲线数据进历史。
- **不**改快照 `version`（保持 7；`DeletionSnapshot` 不在快照字段集）。

## Decisions

### D1. 对齐偏置经新增 tracked action 提交，整批原子化

**选择**：在 `curveStore` 新增 action `applyAlignmentOffsets(newOffsets: Record<string, CurveOffsets>)`，内部 `set((s) => ({ offsets: { ...s.offsets, ...newOffsets } }))`（tracked）。`AlignmentControls.tsx:109` 改调 `useCurveStore.getState().applyAlignmentOffsets(newOffsets)`。

**理由**：`AlignmentControls` 现在主线程循环里逐条累加 `newOffsets`，最后一次性 `setState`。改为一次性 `set` 提交整批，自然形成单条历史。无需改动循环本身（仍由组件算 `newOffsets`），只换提交入口。

**替代方案**：逐条 `set` —— 会产生 N 条历史，Ctrl+Z 要按 N 次才能撤完，且被 cool-off 合并丢中间帧，劣于此方案。组件内自己调 `useCurveStore.setState` 改走 `set` —— 但组件不应直接持 `set`，应由 action 封装（符合 AGENTS.md "组件间禁止直接通信、状态经 store 中转"）。

**cool-off 交互**：对齐是离散动作，若紧跟前次操作 <400ms，cool-off 可能合并丢帧（已知限制 D5）。本轮接受。

### D2. 删除撤销统一到 `temporal.undo()`，退役 `DeletionSnapshot`

**选择**：
- `removeCurvesWithSnapshot` → 改名 `removeCurves(ids: string[]): void`，删除 `:154-170` 的 `DeletionSnapshot` 构建逻辑，保留 `:172-198` 的 tracked `set` 删除体，返回 `void`。
- 删除 `restoreDeletion` action（`:202-241`）、`DeletionSnapshot` interface（`:29-37`）、`CurveState` 中两者类型签名（`:56-57`）。
- `CurveList.tsx:184` `const snap = removeCurvesWithSnapshot(ids)` → `removeCurves(ids)`；`:191` Toast"撤销" `onClick: () => restoreDeletion(snap)` → `onClick: () => useCurveStore.temporal.getState().undo()`。

**理由**：删除已进 zundo 历史（`removeCurves` 走 tracked `set`），`temporal.undo()` 回放删除前态即可恢复曲线本体、`curveCategory`、`offsets`、`visibleCurves`、`stagingOrder`（全在 state 内）。原 `restoreDeletion` 的"never clobber 同名曲线"保护（`:211`）不再需要——curve id 形如 `${name}_${Date.now()}_${i}`（`addCurves:132`）含时间戳，唯一性强，`temporal.undo()` 回放前态不会撞同名。

**基准线派生**：`restoreDeletion:228-239` 用 `deriveBaseline(restoredOrder, visibleCurves)` 派生而非快照直覆盖。zundo 回放的前态本就含删除前的 `baselineId`，但若用户删除后又显式 `setBaseline` 改了基准线，`temporal.undo()` 会把基准线也回滚到删除前——这与原 spec "撤销不覆盖用户删除后显式选择的新基准线"语义有差异。**这是已知行为差异**：方向 1 下，Ctrl+Z/Toast 撤销删除会同时回滚删除后到撤销前的一切状态变更（包括显式 `setBaseline`）。这是纯栈语义的固有结果，可接受（用户撤销删除即要求回到删除前状态）。在 `curve-deletion` delta 中显式记录此语义变更。

**替代方案**：保留 `DeletionSnapshot` 同时往 zundo 推一条（双写）——两条路并存复杂且重复恢复，已否决。

### D3. `isRestoring` 守卫抑制 load 期间的订阅式 save

**选择**：`persistence/index.ts` 模块级 `let isRestoring = false`。`restoreWorkspace` 主体（含 curveStore 与 uiStore 两次 setState，`:230/235`）包 `isRestoring = true; try {...} finally { isRestoring = false }`。`initPersistence` 的两个 subscribe 回调开头 `if (isRestoring) return;`。

**理由**：subscribe 在 `setState` 时同步触发，但 `saveWorkspace` 内部已 500ms 防抖。守卫直接跳过订阅回调，比靠防抖"白跑一次"更干净，也避免调试时看到 load 后立刻 save 的困惑。零功能影响（load 后用户操作仍正常触发 save）。

**替代方案**：仅依赖 500ms 防抖——能避免无限循环但仍有冗余写，且无法消除"load 即 save"的可观察行为。已否决。

### D4. 方向 1 文档对齐：接受曲线数据进 zundo 历史

**选择**：修订 `AGENTS.md` 与 `curveStore.ts:23-27` 注释，把"raw curve data must not enter undo history"改为"曲线数据以引用形式进入 zundo 历史（无 `partialize`，limit 50 步，zundo 存引用非深拷贝，内存代价可控）"。

**理由**：无 `partialize` 的现实下曲线数据早已进历史，文档滞后于实现。方向 1 是把"已发生的现实"理顺，而非新引入。zundo 存引用、不深拷贝，limit 50 步，内存代价可控（极端情况：50 步内大量增删大曲线会累积引用，但远低于深拷贝）。

**替代方案**：方向 2（加 `partialize` 排除曲线，删除走旁路 setState 只由 Toast 撤销）会放弃 Ctrl+Z 撤销删除，与用户最初诉求矛盾；方向 3（墓园机制）改动过大。均已否决。

### D5. cool-off 与 uiStore 不可撤销记为已知限制

**选择**：`DECISIONS.md` 新增 `undo_cooloff_known_limitation`（400ms cool-off 合并 <400ms 内连续 set，丢中间帧；滑块拖拽为预期合并，快速离散动作会丢中间态；后续 P2 草案：给离散动作开 `commitNow` 通道——先 flush `coolOffPending` 再立即 `handleSet`，绕过合并，滑块仍走原窗口）与 `uiStore_not_undoable`（视图设置与纯 UI 态均不进 zundo）。

**理由**：cool-off 收窄需回归测试滑块/拖拽连续态，本轮"小而稳"目标下不划算；uiStore 不可撤销本就是 `state-management` spec "zundo 中间件挂载"要求第 1 条已声明（"uiStore 不挂载"），仅需在 DECISIONS 显式记录以免后续误判为 bug。

## Risks / Trade-offs

- **[D2 行为差异：撤销删除会回滚删除后的显式 setBaseline]** → 在 `curve-deletion` delta 显式记录"撤销删除即回到删除前状态，含删除后到撤销前的一切变更"；用户撤销删除的意图本就是回到删除前，可接受。测试用例显式覆盖。
- **[D2 测试改写量大]** `curveStore.test.ts` 约 10 处引用 `removeCurvesWithSnapshot`/`restoreDeletion`/`DeletionSnapshot` → 改写为 `removeCurves` + `temporal.undo()`；需验证"删除→新增曲线→undo"语义（zundo 回放前态会移除新增曲线，与原 `restoreDeletion` never-clobber 不同，需测试确认可接受）。
- **[D1 cool-off 交互]** 对齐紧跟前次操作 <400ms 可能被合并丢帧 → 已知限制 D5，本轮接受。
- **[D4 历史内存]** limit 50 步 + 引用存储，极端增删大曲线场景内存累积 → 无 `partialize` 是既有现实，本轮不引入；后续若成瓶颈再评估 `partialize` 排除重字段。
- **[快照兼容]** `DeletionSnapshot` 不在 `buildWorkspaceSnapshot`/`applyWorkspaceSnapshot` 字段集（核验 `persistence/index.ts:26-45`）→ 退役不影响快照，`version` 保持 7，无迁移。
