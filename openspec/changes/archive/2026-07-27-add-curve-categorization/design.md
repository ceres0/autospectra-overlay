## Context

当前数据区（`src/components/data/CurveList.tsx`）是一条扁平两段列表：顶部 `叠图区 (stagingOrder)` + 底部 `未叠图数据区`，中间一条分割线。`stagingOrder` 是有序数组，承担 `deriveBaseline`（curveStore.ts:67）、层间距、归一化等算法依赖的顺序语义。曲线对象 `CurveData` 仅 `name/data/displayName/lineStyle/metadata`，无任何分类字段。各格式 metadata：ASC 有 `sampleId/method/...`，CDF 有 `sampleName/detectorMethodName/...`，ARW 有 `SampleName/...`，均无单一"检项"字段。

约束（来自 AGENTS.md + 现有架构）：
- `engine/`、`parser/` 禁引 React/DOM；分类器作为纯函数应落 `parser/`。
- Store 禁存派生/偏置数据——`categoryId` 是权威赋值，非派生，可存。
- 现有"按 id 引用原始曲线、归属关系放平行集合"模式（`stagingOrder: string[]`、`visibleCurves: Record<string,boolean>`）是分类数据形状的先例。
- 持久化走 `buildWorkspaceSnapshot`/`applyWorkspaceSnapshot` 共享纯函数，版本化快照当前 v5，有 v2→v3/v3→v4/v4→v5 迁移先例。
- zundo 挂在 curveStore（limit 50 + cool-off 400ms），uiStore 不挂——选中集合属临时 UI 状态，应入 uiStore。

## Goals / Non-Goals

**Goals:**
- 新增 `classifyCurve(filename, metadata)` 纯函数 + 6 检项词表 + 未分类兜底。
- curveStore 加 `categories`/`curveCategory` 状态 + 6 个分类 action；`addCurves` 调分类器；`removeCurve` 清映射。
- uiStore 加 `selectedUnstagedIds` + 3 个选中 action。
- CurveList 未叠图区重构为文件夹分组 + 折叠 + 统一选中 + 批量操作；叠图区基本不动。
- ContextMenu 加"移动到分类 ▸"子菜单 + 文件夹标题头右键菜单。
- 持久化快照 v5→v6，迁移重跑分类器。
- 全局跨文件夹搜索。

**Non-Goals:**
- 嵌套文件夹（树形拖拽/路径/级联删除）——明确排除。
- 跨文件夹 Shift 范围选——排除。
- 分类器加 token 边界 / 别名扩展——本期不做，仅在误判率高时作为后续小改。
- 改动 parser 现有解析逻辑——分类器只读 metadata，不改 parser。
- 改动叠图区顺序语义 / baseline 派生 / 层间距 / 归一化——明确不动。
- 新增 npm 依赖——分类器是纯函数，零新依赖。

## Decisions

### D1: 分类器放 `src/parser/classifyCurve.ts`，纯函数

**选择**：`classifyCurve(filename: string, metadata: Record<string,string> | undefined): string`（返回 `categoryId` 常量）。
**理由**：AGENTS.md 约束 `parser/` 禁引 React/DOM 且必须可独立单测；分类器读 metadata、按词表做子串匹配，本质是解析期派生，与 parser 同源。`addCurves`（curveStore）和 v5→v6 迁移（persistence）都 import 它，单向依赖，无循环。
**替代方案**：
- (a) 放 `engine/`——engine 是对齐算法，分类不属于此域，否决。
- (b) 放 `lib/`——lib 是平台抽象/工具，分类是领域逻辑，不如 parser 贴合。
- (c) 放 `utils/`——当前为空目录，无先例，否决。

### D2: 系统分类 id 用稳定常量，词表内联常量数组

**选择**：`src/parser/classifyCurve.ts` 导出 `CATEGORY_IDS` 常量对象（`CE: 'cat:CE'`、`CE_SDS: 'cat:CE-SDS'`、…、`UNCATEGORIZED: 'cat:uncategorized'`）与 `SYSTEM_CATEGORIES: Array<{id,name}>`（7 条，按词表顺序）。curveStore 初始 `categories` 直接引用 `SYSTEM_CATEGORIES`。
**理由**：稳定 id 保证多次导入/多文件落同一文件夹实例；常量集中定义避免魔法字符串散落。词表与匹配字面量同文件内聚（`{原始,全大写,全小写}` 三态由 `name` 派生，无需手写别名表）。
**替代方案**：每次导入生成 uuid——会致同检项曲线分散到多个文件夹实例，否决。

### D3: 匹配规则——特异性优先 + 大小写敏感三态子串

**选择**：拼 metadata 所有 value 为 blob；按 `[CE-SDS, icIEF, CEX, SEC, Glycan, CE]` 顺序逐项 `blob.includes(literal)`，命中即停；每项字面量 = `{name, name.toUpperCase(), name.toLowerCase()}` 去重。ASC 扩展名 fast-path 直接 `cat:CE-SDS`。
**理由**：用户明确要求只保留 {原始,全大写,全小写} 三态、无额外别名；CE 在末位保证已被 CE-SDS/CEX 截走的不误落 CE。大小写敏感匹配三态字面量，比全 blob 小写折叠更精确（避免 `"ce"` 命中 `"process"` 的部分风险——虽未完全消除，见 Risks）。
**替代方案**：
- (a) 全 blob 小写折叠 + 仅小写字面量——更简单但误判面更大（`"sec"` 命中 `section`/`second`），且违反用户"保留大小写"要求。
- (b) 正则 token 边界 `\b`——本期不做，留作后续优化。

### D4: 数据形状——`categories: Array<{id,name}>` + `curveCategory: Record<curveId,categoryId>`，均入 curveStore

**选择**：照搬 `stagingOrder`/`visibleCurves` 的"按 id 引用、归属放平行集合"模式。`categories` 有序（顺序即显示顺序，系统分类在前、用户分类在后按创建序）；`curveCategory` 映射缺失即隐式 `cat:uncategorized`。
**理由**：与现有 store 模式同构，zundo + localForage 白嫖；`removeCurve`/`removeSelectedCurves` 在已有 set 里顺手清 `curveCategory` 映射，零额外接线。不入 CurveData（保持 CurveData 纯净，与 `displayName`/`lineStyle` 作为可选字段的曲线级数据分离）。
**替代方案**：
- (a) `categoryId` denormalize 到 `CurveData`——破坏 CurveData 纯净，且 zundo 对深嵌套曲线对象 diff 更重，否决。
- (b) 独立 `categoryStore`——需另接持久化 + 跨 store zundo 协调 + 曲线删除跨 store 清理，成本远超收益，否决。

### D5: 分类与叠图正交，叠图区扁平不动

**选择**：曲线持有正交的 `curveCategory[id]`（归属文件夹）与 `visibleCurves[id]`+`stagingOrder`（叠图）。勾选入叠只改 `visibleCurves`/`stagingOrder`，不动 `curveCategory`；移动分类只改 `curveCategory`，不动叠图状态。已叠图曲线在文件夹内隐藏（渲染时 `filter` 掉 `visibleCurves[id]` 为真的）。
**理由**：`stagingOrder` 的有序语义是 `deriveBaseline`/层间距/归一化的算法地基，拆散它得不偿失；分类的真实价值在"未叠图曲线多时按检项归档"，与叠图正交。隐藏式呈现避免双处 checkbox 状态同步问题。
**替代方案**：
- (a) 叠图区也归文件夹——`stagingOrder` 扁平有序语义被打散，`deriveBaseline` 要重写，否决。
- (b) "叠图"作为特殊分类文件夹——心智统一但 baseline 锚定规则要额外定义，复杂度上升无收益，否决。
- (c) 已叠图曲线在文件夹内灰显+角标——双处 checkbox 冗余、拖拽语义打架，否决。

### D6: 统一选中集合 `uiStore.selectedUnstagedIds`，未叠图行删 checkbox

**选择**：`selectedUnstagedIds: string[]` 放 uiStore（不入 zundo，符合"选中是临时 UI 状态"）；未叠图行删逐行 checkbox，改行点击/Ctrl/Shift 多选；叠图区行保留 checkbox（取消单条叠图）。批量操作（纳入叠图/移动分类/批量拖拽）完成后清空选中。文件夹标题头加"纳入全部 (N)"。
**理由**：用户在拷问中明确要求"选中 N 条后可点纳入叠图、可右键移动到分类、可整批拖拽"，统一选中比"staging checkbox + 另一套多选"两套语义干净。选中入 uiStore 不入历史，避免选中外操作污染 undo 栈。
**替代方案**：保留未叠图逐行 checkbox + 加另一套多选——两套选中语义在同一些行上打架，否决。

### D7: 持久化 v5→v6，迁移重跑分类器

**选择**：`buildWorkspaceSnapshot` 写入 `categories`/`curveCategory`，`version` 升 6；`applyWorkspaceSnapshot` 对 `version < 6` 的快照，遍历 `curves`，对不在 `curveCategory` 映射中的曲线调 `classifyCurve(curve.metadata?.fileName ?? '', curve.metadata)` 填充；先执行既有 v2→v5 链再执行 v5→v6。
**理由**：旧曲线此前无手动赋值，重跑分类器无覆盖风险；`CurveData.metadata` 已随曲线持久化，迁移时可直接读。分类器只在 `addCurves` + v5→v6 两处跑，不全局定时扫描，保证手动赋值不被后续 import 覆盖。
**替代方案**：旧曲线全落未分类让用户手动归档——200 条手动归档不可接受，否决。

### D8: 搜索全局跨文件夹

**选择**：搜索框过滤逻辑改为遍历所有文件夹，含命中的文件夹自动展开仅显示命中行，无命中的折叠置灰；叠图区行一并过滤；清空搜索恢复各文件夹搜索前折叠态。
**理由**：200 条曲线散在 6 文件夹里要找一条 "A2604-003"，必须先翻文件夹的搜索无价值。文件夹折叠态需在搜索前后各存一份（搜索进入时记录当前折叠态，清空时恢复）——可用 uiStore 的 `folderCollapseState` + `searchPreCollapseSnapshot` 两个临时字段实现。
**替代方案**：当前文件夹内搜索——必须先展开文件夹，体验差，否决。

## Risks / Trade-offs

- **[Risk] `"ce"`/`"sec"` 大小写敏感子串命中英文自由文本**（`process`/`section`/`second`/`service`）致误分类。
  - **Mitigation**：本期接受风险，依赖实验室 metadata（CDF `detectorMethodName`、ARW `SampleName`）多为受控短串而非自由叙述；若实测误判率高，后续在 `classifyCurve` 加 `\b` token 边界或字段白名单（仅扫 `method`/`detectorMethodName`/`SampleName` 等特定字段），属小改不动架构。
- **[Risk] 三态字面量对混合大小写 metadata（如 `"GlyCan"`）漏匹配**。
  - **Mitigation**：实验室写法预期是受控的（全大写/全小写/标准驼峰），混合异常写法概率低；漏匹配落未分类，用户可手动归档，不致数据丢失。
- **[Risk] v5→v6 迁移重跑分类器在大数据集（数百曲线）时阻塞首屏**。
  - **Mitigation**：分类器是纯内存子串匹配，单条 <1ms，数百条仍在 100ms 量级，迁移在 `restoreWorkspace` 异步路径内同步完成，可接受；若未来曲线上千，可考虑迁移结果缓存到快照（v6 已含 `curveCategory`，二次加载不再迁移）。
- **[Risk] 统一选中集合与 staging `visibleCurves` 语义混淆**。
  - **Mitigation**：`selectedUnstagedIds` 仅含未叠图曲线 id；入叠后曲线从该集合移除（操作完成后清空）；曲线删除时 `removeCurve` 同步清选中。叠图区行不参与 `selectedUnstagedIds`。
- **[Trade-off] 已叠图曲线在文件夹内隐藏**致"折叠文件夹时找不到刚叠图的曲线"。
  - **接受**：叠图区已是跨文件夹聚合视图，曲线在叠图区有完整席位；后续可加"在文件夹中定位"动作补，本期不做。
- **[Trade-off] 不支持嵌套文件夹**。
  - **接受**：6 检项 + 未分类 + 用户自建几层的规模不需要树；嵌套会引爆树形拖拽/路径/级联删除复杂度。

## Migration Plan

1. 实现 `classifyCurve.ts` + 单测（先于 store 改动，纯函数可独立验证）。
2. curveStore 加状态 + action + `addCurves`/`removeCurve`/`removeSelectedCurves` 接线 + 单测。
3. uiStore 加 `selectedUnstagedIds` + 3 action + 单测。
4. persistence v6：`buildWorkspaceSnapshot` 加字段、`applyWorkspaceSnapshot` 加迁移 + 单测（含 v5→v6、缺失 version 视为 v2 链式迁移）。
5. CurveList 未叠图区重构 + 文件夹标题头 + 选中交互 + 批量操作条。
6. ContextMenu 加"移动到分类 ▸"子菜单 + 文件夹标题头右键菜单。
7. 验证：`npx tsc --noEmit` / `npx vitest` / `npx playwright test` / `npm run build`。

**回滚**：分类字段为新增不破坏旧字段；回滚仅需 revert 代码，旧 v5 快照仍可被旧代码读取（新字段对旧代码是未知字段，Zustand set 忽略）。v6 快照被旧代码读取时 `categories`/`curveCategory` 被忽略、曲线无分类但仍可用——向后兼容。

## Open Questions

- 实验室真实 metadata 写法校准：CDF `detectorMethodName` 写 `"SEC"` 还是 `"Size Exclusion Chromatography"`？ARW `SampleName` 是否含检项名？需在实现期用真实样本验证三态字面量命中率，决定是否触发 Risks 的 token 边界后续优化。
- 文件夹折叠态搜索前后恢复的具体实现（`folderCollapseState` 字段形状）留待实现期定，不影响 spec 契约。
