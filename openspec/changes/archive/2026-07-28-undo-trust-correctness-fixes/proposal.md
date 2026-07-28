## Why

撤销信任是所有数据操作的基石。当前 `curveStore` 经核验存在两处真实的撤销正确性缺陷：① 一键对齐的结果用 `useCurveStore.setState({ offsets })` 直接写 store，绕过 zundo `handleSet`，Ctrl+Z 撤不掉对齐；② 曲线删除的 Toast 撤销调的是 `restoreDeletion(snapshot)`（另一次 tracked `set`，作为新历史条目入栈），与 `temporal.undo()` 形成两套互相打架的撤销路径——delete→点 Toast 撤销→再 Ctrl+Z 会撤销掉 restoreDeletion（曲线又消失）。同时 `persistence/index.ts` 的 subscribe 在 `restoreWorkspace` 期间也会触发，导致加载后 500ms 把刚加载的数据冗余写回。

核验报告共 131 条发现，但簇 II（对齐/归一化数学）与簇 III（持久化/导出）经代码核对**大量为误判**（`3.6` baseline 偏移双计实为正确数学、`3.5` 是覆盖非累加、`3.4` 已有确认弹窗、`3.12/3.14/3.16/3.17` 均误判），真实可修面收敛到本轮三件实事。

## What Changes

- **对齐偏置改走 tracked set**：`AlignmentControls.tsx:109` 不再用 `useCurveStore.setState({ offsets: newOffsets })`，改调新增的 curveStore action（经 zundo 包过的 `set`）。整批 N 条曲线的偏置在一次 `set` 内提交，记为**单条**原子历史——一次 Ctrl+Z 撤销整次对齐。
- **统一删除撤销路径**：曲线删除改经 tracked `set` 入 zundo 历史（现状已如此，但 Toast 走独立路径）；Toast 的"撤销"按钮改调 `useCurveStore.temporal.getState().undo()`；退役 `restoreDeletion` action、`removeCurvesWithSnapshot` 改名 `removeCurves` 并退役 `DeletionSnapshot` interface 与快照返回值。curve id 含时间戳保证唯一，`temporal.undo()` 回放删除前态不撞同名曲线。
- **持久化 load 守卫**：`restoreWorkspace` 期间用模块级 `isRestoring` 标志抑制 `initPersistence` 两个 subscribe 触发的 `saveWorkspace`，消除加载后冗余写回。
- **文档对齐方向 1**：接受曲线数据以引用形式进 zundo 历史（无 `partialize`，limit 50 步，存引用非深拷贝）。修订 `AGENTS.md` 与 `curveStore.ts:23-27` 注释中"raw curve data must not enter undo history"的滞后表述。新增 `DECISIONS.md` 两条：`uiStore_not_undoable`（已知设计）、`undo_cooloff_known_limitation`（400ms cool-off 合并快速离散动作的已知限制 + 后续 P2 草案，本轮不修）。

## Capabilities

### New Capabilities
<!-- 本轮无新增 capability -->
（无）

### Modified Capabilities
- `curve-deletion`: 删除撤销机制从"SHALL NOT 经过 zundo 历史栈、独立 Toast 快照恢复"改为"删除经 zundo tracked set 入历史，Toast 撤销按钮调 `temporal.undo()`"；退役 `restoreDeletion`/`DeletionSnapshot`/`removeCurvesWithSnapshot` 的快照返回值。基准线仍由 `deriveBaseline(stagingOrder, visibleCurves)` 派生，不覆盖用户删除后显式选择的新基准线（语义由 zundo 回放前态天然保证）。
- `alignment-behavior`: 新增"对齐偏置写入经 zundo tracked set 原子入历史"要求——一键对齐的偏置写入 SHALL 经 curveStore tracked action（非直接 `setState`），整批 N 条曲线偏置 SHALL 在单次 `set` 内提交，`temporal.undo()` 一次撤销整次对齐结果。
- `workspace-persistence`: 新增"恢复期间抑制订阅触发的持久化写入"要求——`restoreWorkspace` 执行期间 SHALL 抑制 `initPersistence` 的 curveStore/uiStore subscribe 回调触发的 `saveWorkspace`，避免加载后立即把刚加载的同一份数据冗余写回 IndexedDB。

## Impact

- `src/store/curveStore.ts`：新增 tracked action 承接对齐偏置写入；`removeCurvesWithSnapshot` → `removeCurves`（返回 `void`）；删除 `restoreDeletion` action、`DeletionSnapshot` interface 及 `CurveState` 中两者类型签名；`:23-27` 注释同步修订。
- `src/components/toolbox/AlignmentControls.tsx:109`：改调 tracked action。
- `src/components/data/CurveList.tsx:44-45,184-194`：消费点改为 `removeCurves` + Toast 撤销调 `temporal.undo()`。
- `src/persistence/index.ts`：`restoreWorkspace` + `initPersistence` 加 `isRestoring` 守卫。
- `src/store/__tests__/curveStore.test.ts`：`removeCurvesWithSnapshot`/`restoreDeletion`/`DeletionSnapshot` 用例（约 10 处）改写为 `removeCurves` + `temporal.undo()`。
- `AGENTS.md`、`docs/DECISIONS.md`：文档修订（曲线数据进历史的方向 1 表述 + 两条新决策记录）。
- **快照格式不变**：`DeletionSnapshot` 不在 `buildWorkspaceSnapshot`/`applyWorkspaceSnapshot` 字段集中，退役不影响快照，`version` 保持 7。
- **无新增依赖、无 API 破坏性变更**（对外行为：Toast 撤销按钮从独立快照恢复改为 zundo undo，用户感知一致或更好；Ctrl+Z 现可撤销对齐）。
