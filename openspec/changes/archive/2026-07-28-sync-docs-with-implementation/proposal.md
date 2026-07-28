# Proposal: sync-docs-with-implementation

## Why

2026-07-28 的文档一致性核查发现 README.md、CONTEXT.md、docs/PRD.md 与实际实现存在 6 处不一致：文件格式列表缺 `.asc`/`.cdf`、声称未实现的「单曲线 CSV 导出」与「标注样式 5 种预设」、大括号创建手势描述错误、CONTEXT 交互模式/缩放模式术语与单枚举实现矛盾、埋点遥测系统（usage-tracking）在 README/AGENTS 中完全未披露且与「零服务器依赖 / 禁止 fetch 外发」字面冲突。这些文档是第三方对接与 agent 开发的上下文入口（README「用 agent 开发本项目」一节），错误信息会直接误导使用者与 agent。此外核查还发现 `scale-slider` spec「两个缩放按钮各自独立开关、不互斥」与 `y-axis-zoom` spec 及代码（单一 `InteractionMode` 枚举，互斥）相互矛盾，需一并修正。

## What Changes

文档修订（不改运行时代码）：

- **README.md**：文件导入格式补 `.asc` / `.cdf`；删除「单曲线数据 CSV」导出声称；删除「标注样式 5 种预设可切换」声称；大括号创建手势改为「工具栏区间标签模式 + 拖拽」（Shift+拖拽是单曲线缩放模式下的 Y 平移手势）；功能概览补 0.7.x 已实现特性（曲线自动分类、删除 Toast 撤销）；新增「使用统计（埋点）」小节，披露 track.ts 的 opt-in 机制、字段白名单与默认关闭事实。
- **CONTEXT.md**：重写「交互模式」术语为单一 `InteractionMode` 七值枚举（select/brush/brace/pointLabel/move/zoomGlobal/zoomCurve，全部互斥）；删除独立的「缩放模式（Scale Mode）三态枚举」条目，其内容并入交互模式与曲线缩放条目；「区间标签」数据结构补 `y` 等字段。
- **docs/PRD.md**：将「导出单曲线 CSV」（需求 6.7 及 L34/L74 相关条目）移入非目标/暂缓，标注为未实现的暂缓需求而非现有能力。
- **AGENTS.md**：「禁止事项」中的网络外发条款补充例外说明——usage-tracking 埋点（`VITE_TRACKING=1` opt-in、白名单字段、同源相对端点）是唯一例外，指向 `openspec/specs/usage-tracking/spec.md`。
- **DECISIONS.md / CHANGELOG.md**：追加一条决策记录（CSV 导出暂缓的理由）与 Unreleased 条目。

Spec 修正：

- **scale-slider**：将「全局缩放与单曲线缩放按钮各自独立开关、不互斥」的要求修正为互斥（单一 `InteractionMode` 枚举），与 `y-axis-zoom` spec 和代码实现对齐。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `scale-slider`: 修正「缩放模式按钮不互斥」要求为互斥，消除与 `y-axis-zoom` spec 及代码的矛盾（纯 spec 文案修正，代码行为不变）。

## Impact

- **文档**：README.md、CONTEXT.md、AGENTS.md、docs/PRD.md、docs/DECISIONS.md、CHANGELOG.md
- **Spec**：openspec/specs/scale-slider/spec.md（delta 修正）
- **代码**：无改动（本变更不改任何运行时行为）
- **验证**：无需 vitest/playwright；以人工审读 + `openspec validate` 为准
