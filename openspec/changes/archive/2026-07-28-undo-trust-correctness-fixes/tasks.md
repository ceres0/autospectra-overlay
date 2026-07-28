## 1. 对齐偏置经 tracked set 原子入历史（D1）

- [x] 1.1 在 `src/store/curveStore.ts` 新增 tracked action `applyAlignmentOffsets(newOffsets: Record<string, CurveOffsets>)`，内部用 `set((s) => ({ offsets: { ...s.offsets, ...newOffsets } }))`，并在 `CurveState` interface 与 export 中声明该 action 签名
- [x] 1.2 修改 `src/components/toolbox/AlignmentControls.tsx:109`，把 `useCurveStore.setState({ offsets: newOffsets })` 改为 `useCurveStore.getState().applyAlignmentOffsets(newOffsets)`
- [x] 1.3 确认 `AlignmentControls` 内对齐循环逻辑（`newOffsets` 累加、`applyOffset`、worker 调度）不动，仅替换提交入口
- [x] 1.4 验证一键对齐后 `temporal.getState().pastStates` 末尾新增单条历史，`undo()` 一次恢复全部偏置

## 2. 删除撤销统一到 temporal.undo（D2）

- [x] 2.1 在 `src/store/curveStore.ts` 把 `removeCurvesWithSnapshot` 改名为 `removeCurves`，返回 `void`，删除 `:154-170` 的 `DeletionSnapshot` 构建逻辑，保留 `:172-198` 的 tracked `set` 删除体
- [x] 2.2 删除 `restoreDeletion` action（`:202-241`）、`DeletionSnapshot` interface（`:29-37`）、`CurveState` 中 `removeCurvesWithSnapshot`/`restoreDeletion` 的类型签名（`:56-57`），新增 `removeCurves` 签名
- [x] 2.3 修改 `src/components/data/CurveList.tsx:44-45`：移除 `removeCurvesWithSnapshot`/`restoreDeletion` 选择器，改为取 `removeCurves`
- [x] 2.4 修改 `src/components/data/CurveList.tsx:184`：`const snap = removeCurvesWithSnapshot(ids)` → `removeCurves(ids)`
- [x] 2.5 修改 `src/components/data/CurveList.tsx:191`：Toast"撤销" `onClick: () => restoreDeletion(snap)` → `onClick: () => useCurveStore.temporal.getState().undo()`，同步更新 `:194` 依赖数组（移除 `restoreDeletion`）
- [x] 2.6 验证删除→Toast 撤销、删除→Toast 过期→Ctrl+Z、删除→Ctrl+Z 三条路径均能恢复曲线本体/分类/偏置/可见性/staging 顺序

## 3. 持久化 load 守卫（D3）

- [x] 3.1 在 `src/persistence/index.ts` 顶部模块作用域加 `let isRestoring = false`
- [x] 3.2 在 `restoreWorkspace` 主体（`:217-246`，含 curveStore `:230` 与 uiStore `:235` 两次 setState）包 `isRestoring = true; try { ... } finally { isRestoring = false }`
- [x] 3.3 在 `initPersistence` 的 curveStore subscribe（`:252`）与 uiStore subscribe（`:253`）回调开头加 `if (isRestoring) return;`
- [x] 3.4 验证加载后 500ms 内无 IndexedDB 写入；加载后用户拖滑块仍正常 500ms 防抖 save

## 4. 文档对齐方向 1 与已知限制记录（D4、D5）

- [x] 4.1 修订 `AGENTS.md`：把"原始曲线数据本身不进历史（仅存引用 ID），避免 IndexedDB 膨胀"改为方向 1 表述"曲线数据以引用形式进入 zundo 历史（无 `partialize`，limit 50 步，zundo 存引用非深拷贝，内存代价可控）"
- [x] 4.2 修订 `src/store/curveStore.ts:23-27` `DeletionSnapshot` 相关注释：T2 已删该 interface，同步移除"raw curve data must not enter undo history"措辞；如保留撤销模型说明则改为方向 1 表述
- [x] 4.3 在 `docs/DECISIONS.md`（若不存在则创建对应章节）新增 `uiStore_not_undoable`：uiStore 整体不进 zundo 历史，视图设置与纯 UI 态均不可撤销
- [x] 4.4 在 `docs/DECISIONS.md` 新增 `undo_cooloff_known_limitation`：400ms cool-off 合并 <400ms 内连续 set 丢中间帧；滑块拖拽为预期合并，快速离散动作会丢中间态；本轮不修，后续 P2 草案为离散动作开 `commitNow` 通道（先 flush `coolOffPending` 再立即 `handleSet`）

## 5. 测试改写与验证（curveStore.test.ts）

- [x] 5.1 改写 `src/store/__tests__/curveStore.test.ts` 中 `removeCurvesWithSnapshot` 用例（约 `:149/362/372/482/492`）为 `removeCurves`
- [x] 5.2 改写 `:508-592` 的 `removeCurvesWithSnapshot / restoreDeletion` describe 块：原 `restoreDeletion(snap)` 调用改为 `useCurveStore.temporal.getState().undo()`
- [x] 5.3 删除测试中所有 `DeletionSnapshot` 类型引用，更新断言以 zundo 历史回放语义为准
- [x] 5.4 新增用例：删除→新增曲线→undo 回放前态会移除新增曲线（确认该语义差异可接受，与原 `restoreDeletion` never-clobber 不同）
- [x] 5.5 新增用例：对齐 N 条曲线→单次 `temporal.undo()` 恢复全部偏置；undo→redo 恢复对齐结果
- [x] 5.6 运行 `npx vitest` 全绿

## 6. 构建与回归验证

- [x] 6.1 运行 `npx tsc --noEmit` 确认 `DeletionSnapshot`/`removeCurvesWithSnapshot`/`restoreDeletion` 引用清除干净，无类型错误
- [x] 6.2 运行 `npx playwright test` 确认删除撤销、对齐撤销交互 e2e 通过
- [x] 6.3 运行 `npm run build` 构建验证（Web 端）
- [x] 6.4 核验快照格式未变（`buildWorkspaceSnapshot`/`applyWorkspaceSnapshot` 字段集未引入 `DeletionSnapshot`，`version` 保持 7）
