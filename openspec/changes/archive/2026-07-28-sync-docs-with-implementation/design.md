# Design: sync-docs-with-implementation

## Context

项目文档体系分为：面向人/agent 的入口文档（README.md、AGENTS.md、CONTEXT.md）、产品范围文档（docs/PRD.md）、决策记录（docs/DECISIONS.md）、以及 OpenSpec 规格（openspec/specs/，约 50 个模块契约）。2026-07-28 核查（详见本变更 proposal）确认入口文档严重滞后于 0.6–0.7 两个版本的实现演进：`.asc`/`.cdf` 解析与曲线自动分类已上线、CSV 导出与「5 种标签预设」从未实现、交互模式重构为单枚举、usage-tracking 埋点系统已存在且有独立 spec 但入口文档只字未提。

约束：

- 本变更不改任何运行时代码，纯文档 + 一处 spec 文案修正。
- AGENTS.md 是「唯一 agent 指令源」，其「禁止事项」条款必须与 usage-tracking spec 协调，不能留下字面矛盾。
- README「用 agent 开发本项目」一节承诺文档可信，修订后须能经受同类核查。

## Goals / Non-Goals

**Goals:**

- README/CONTEXT/AGENTS 每条功能性声称都能在代码或 spec 中找到对应实现。
- 埋点机制在入口文档中如实披露（opt-in、白名单、同源端点、默认关闭），消除与「数据 100% 留存本地」叙事的字面冲突。
- PRD 中 CSV 导出从「现有能力」降级为「暂缓需求」，与 gap-analysis 的 TODO-5 状态一致。
- 消除 scale-slider 与 y-axis-zoom 两个 spec 之间关于缩放模式互斥性的矛盾。

**Non-Goals:**

- 不实现 CSV 导出功能（用户已明确选择移除声称而非实现）。
- 不实现「标注样式预设」功能，仅删除声称。
- 不改动 usage-tracking 的代码行为（白名单、开关、端点均保持现状）。
- 不重构 scale-slider spec 中其他过时表述（如 `globalScaleMode` 布尔命名），仅修正互斥性矛盾——其余留待后续 spec 清理。

## Decisions

### D1: CSV 导出——PRD 降级为暂缓而非删除

PRD L34/L74/L109 的 CSV 导出条目移入「非目标/暂缓」小节并注明「截至 0.7.1 未实现，暂缓；如需恢复见 docs/2026-07-06_134131_prd-gap-analysis.md TODO-5」。
**备选**：整段删除——否决，需求来源（用户场景）仍然真实存在，删除会丢失历史意图；降级保留可追溯性。

### D2: 埋点披露方式——README 新增小节 + AGENTS 禁止条款加例外

README 在「桌面端」小节后新增「使用统计（埋点）」小节，四句话说清：默认关闭（`VITE_TRACKING=1` 才启用）、仅发送白名单字段（ext/count/status 等，不含文件名与曲线数据）、默认端点为同源相对路径 `/t/api/send`、完整契约见 `openspec/specs/usage-tracking/spec.md`。AGENTS.md「禁止事项」第一条改为「禁止任何将**曲线数据、文件名、批次号**发送至外部网络的行为；usage-tracking 埋点（见 specs/usage-tracking）是唯一例外，其字段白名单由 `src/lib/__tests__/track.test.ts` 钉住」。
**备选**：从代码中移除埋点以匹配文档——否决，埋点是有意为之的功能且有 spec 与测试，文档应服从实现。

### D3: CONTEXT.md 交互模式重写为单枚举事实

「交互模式」条目改写为：`InteractionMode` 是单一七值枚举（`select | brush | brace | pointLabel | move | zoomGlobal | zoomCurve`），同一时刻仅一个值，全部互斥；其中 brace/pointLabel/move/brush 为操作类模式，zoomGlobal/zoomCurve 为缩放类模式。删除独立的「缩放模式（Scale Mode）」条目，其「无」态对应 `select`。与 `types/interaction.ts`、`y-axis-zoom` spec 对齐。
**备选**：保留三态 Scale Mode 抽象、改称「概念模型」——否决，文档应描述实现真相而非已不存在的抽象层。

### D4: scale-slider spec 互斥性修正

将「Requirement: 两个独立缩放按钮」改写为：两按钮互斥，点击其一将 `interactionMode` 设为对应值（`'zoomGlobal'`/`'zoomCurve'`），再点或 Esc 退出回 `'select'`；删除「两者同时激活」场景，替换为「切换互斥」场景，与 y-axis-zoom spec 的「全局缩放模式与单曲线缩放模式互斥」场景一致。
**备选**：反向修改 y-axis-zoom 与代码以支持共存——否决，代码单枚举是现行架构，改代码超出本变更范围。

### D5: README 功能概览补 0.7.x 特性但保持简洁

仅补两行：曲线自动分类（6 检项词表 + 文件夹拖拽）与删除 Toast 撤销（8 秒）。其余细节指向 CHANGELOG，避免功能概览再次膨胀失真。

## Risks / Trade-offs

- [文档修订引入新的不准确表述] → 每条修订对照代码/spec 逐一核实；完成后重跑一次简易核查（grep 关键声称）。
- [PRD 降级 CSV 导出被视为范围缩水] → 在 DECISIONS.md 记录理由与恢复路径（TODO-5），保留可追溯性。
- [scale-slider 只修互斥性，其余过时表述仍在] → 在 tasks 中加注「该 spec 整体待后续清理」，避免读者误以为全文可信。
- [AGENTS.md 禁止条款加例外被解读为放宽数据外发限制] → 例外文字明确限定「白名单字段 + opt-in + 测试钉住」，不改变对曲线数据/文件名的绝对禁止。

## Migration Plan

纯文档变更，单 commit 或少数几个 commit 合入 master 即可，无部署/回滚考量。归档时按 OpenSpec 流程将 scale-slider delta 同步进主 spec。

## Open Questions

（无）
