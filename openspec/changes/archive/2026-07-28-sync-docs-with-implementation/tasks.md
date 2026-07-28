# Tasks: sync-docs-with-implementation

## 1. README.md 修订

- [x] 1.1 「数据导入与解析」：格式列表改为 `.arw`、`.txt`、`.csv`、`.asc`、`.cdf`，并简注 ASC（Beckman 32 Karat）/ CDF（AIA/ANDI NetCDF）
- [x] 1.2 「导出与持久化」：删除「单曲线数据 CSV」声称，仅保留 PNG / 工作区 JSON / PPTX / IndexedDB
- [x] 1.3 「标注工具」：删除「标注样式 5 种预设可切换」；大括号创建手势改为「工具栏区间标签模式 + 拖拽框选创建」（Shift+拖拽为单曲线缩放模式的 Y 平移手势，不得混淆）
- [x] 1.4 「数据操作」或新增行：补曲线自动分类（6 检项词表 + 文件夹）与删除 Toast 撤销（8 秒）两条 0.7.x 特性
- [x] 1.5 「桌面端」小节后新增「使用统计（埋点）」小节：默认关闭（`VITE_TRACKING=1` opt-in）、白名单字段（ext/count/status 等，不含文件名与曲线数据）、默认同源相对端点 `/t/api/send`、契约指向 `openspec/specs/usage-tracking/spec.md`

## 2. CONTEXT.md 修订

- [x] 2.1 重写「交互模式」条目：单一 `InteractionMode` 七值枚举（`select | brush | brace | pointLabel | move | zoomGlobal | zoomCurve`），全部互斥，与 `src/types/interaction.ts` 对齐
- [x] 2.2 删除「缩放模式 (Scale Mode)」独立条目，其语义并入「交互模式」（缩放类模式 zoomGlobal/zoomCurve）与「曲线缩放」（倍率模型）条目
- [x] 2.3 「区间标签 (Brace)」数据结构补全：`{ id, type, startX, endX, label, y }`，注明 `y` 为绝对数据 Y（与点标签同参照系）

## 3. PRD 与决策记录

- [x] 3.1 docs/PRD.md：L34 范围条目删除「曲线数据导出（.csv）」；L74 右键菜单条目删除「导出曲线数据为 CSV」；需求 6.7（L109）整体移入「非目标/暂缓」并注明「截至 0.7.1 未实现，暂缓；恢复路径见 docs/2026-07-06_134131_prd-gap-analysis.md TODO-5」
- [x] 3.2 docs/DECISIONS.md：新增决策记录 `csv_export_deferred`——CSV 导出暂缓的理由（从未实现、文档声称超前于实现、需求保留于 PRD 暂缓区）
- [x] 3.3 CHANGELOG.md：Unreleased 下新增 Changed 条目，概述本次文档同步

## 4. AGENTS.md 修订

- [x] 4.1 「禁止事项」第一条网络外发条款补充例外：usage-tracking 埋点（opt-in + 白名单 + 同源端点）为唯一例外，指向 `openspec/specs/usage-tracking/spec.md`，并说明白名单由 `src/lib/__tests__/track.test.ts` 钉住；曲线数据/文件名/批次号的绝对禁止不变

## 5. Spec 同步

- [x] 5.1 将本变更 `specs/scale-slider/spec.md` 的 MODIFIED delta 应用进 `openspec/specs/scale-slider/spec.md`（归档时由 openspec archive 完成，或手动 sync）；并在该 spec 顶部加一行注释：「本 spec 其余部分存在与现行代码的命名偏差（如 `globalScaleMode` 布尔），整体待后续清理」

## 6. 验证

- [x] 6.1 重跑简易核查：grep README/CONTEXT 中 `.asc|.cdf|CSV|预设|Shift` 等关键词，确认每条声称可在代码/spec 找到对应
- [x] 6.2 `openspec validate sync-docs-with-implementation` 通过
- [x] 6.3 人工通读 README/CONTEXT/AGENTS 改动后的全文，确认无新旧表述互相矛盾
