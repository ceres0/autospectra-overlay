# Changelog

All notable changes to this project are documented in this file.

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Release workflow: see [docs/VERSIONING.md](docs/VERSIONING.md).

## [Unreleased]

### Added
- 靶向分析新增可选干扰峰复核，支持邻峰改选、肩峰切分、时间漂移找回、长尾和宽峰提示。保存四轮真实样本盲测、区间诊断、重抽样范围和可本地生成的对照报告。
- 新增可选的本机 MRM 靶向分析、报告质量建议、复核排序、分歧检查和需确认的积分试算。提供两项公开研究的标注适配、独立测试、浏览器复算和本地交互报告。
- 自动降阈值前检查整批峰表、后续范围与位移的影响，保留每轮检查依据。新增终态核验、独立 Web Worker 复算、核验记录下载和 100 条合成任务的离线试算报告。
- 工作台支持在本地导入自包含标注和工作区空白模板，核对样本顺序，分别显示自动与人工调整后的统计。
- 支持单次任务预授权和最多三轮自动修订，逐曲线核对范围扩展、突出度下限与位移变化。默认逐项确认，预授权不包含任何云端发送。
- 新增 108 条可解多轮任务及 36 条停止对照，按工作台与合成批次两种口径比较自动完成、数值正确和人工介入，可离线核对 2,032 条执行记录。
- 新增按恢复偏好选择、范围与阈值及对齐算法硬锁、修订上限和决策来源。保留默认 V3，模型只在显式启用的混合模式遇到未决取舍时提供建议。
- 新增 44 对合成场景，比较固定优先级、增强规则、本机和云端直接选择及混合决策。支持无密钥离线复核首次执行、同题回归和单条信号变化的对照。
- 闭环任务支持让模型根据分类反馈选择下一步，云端逐轮授权。本机独立校验动作，记录模型用量和被阻止的提议。新增 8 对反馈场景及可离线复验的策略对照报告。
- 个人版默认启动 FastAPI 本机分析服务，SQLite 方法库原位迁移，另支持 PostgreSQL、Redis、Celery 与本地脱敏 OpenTelemetry。
- 新增 LangGraph 闭环任务、SSE 轨迹、人工确认、断点续算、任务幂等及原始和修订结果对照。普通分析继续用 Web Worker。
- 智能推荐优先完整本机规则，复杂请求可逐次授权 Qwen3.8 Flash，也可明确改用 Ollama。新增 253 条历史端到端回归和 48 条执行恢复专项验收。
- 新增 96 条按表达族分离的指令和 12 对相似请求。支持复现完整技能菜单实验，分开统计多步骤、模糊和不兼容请求，并在本机补全缺少目标的指令。
- 云端启用后首选 Qwen3.8 Flash，发送预览显示主机和模型。本机自动模式可直接解析常见口语指令，保留 Ollama 和独立规则模式。
- 助手评测支持 133 条合并预检、共同完成任务耗时对照、分层误接收率和同一次运行保存 JSON 与 HTML。
- 云端工具调用支持两种可选的关闭推理参数格式，默认保持服务商原有配置。
- 助手新增本机自动路由、显式授权的云端函数调用与本地计划修订。支持查看规划来源、耗时和可用的计费统计。
- 执行反馈包含实时进度、分步耗时、可选择的恢复建议和本地 Markdown 报告。
- 提供合成指令与数值执行评测、退出码门槛、JSON 结果和离线 HTML 对照报告。
- 个人维护版增加可见曲线的批量正峰识别、谷间基线扣除与梯形积分。峰表可联动主图复核、改变积分边界、还原自动值和导出逐峰 CSV。
- 可选本机服务通过 Express 提供分析计划与 SQLite 方法库。支持 Ollama 结构化规划、独立的规则模式、执行前预览、取消请求和逐工具执行记录。
- 增加双曲线合成演示、独立标注评估和规划回归脚本。静态版与桌面版保留离线计算。

### Fixed
- 视口内全部峰积分等完整请求可以由本机直接解析。修正临时故障调用计数，并在工作区变化时拒绝载入过期测量。
- 校验“之前”的依赖顺序、并列否定、必要读取、询问和单峰筛选条件。支持前置数值语序，拒绝易拼接成错误阈值的输入。
- 修复云端词表贪心匹配造成的合法短语误拒，拒绝无法表达的曲线限定、额外统计量及有歧义的横移要求。
- 修正互相关位移方向并校验信号重叠，异常或平坦区域不再写入假位移。
- 保留明确时间表头中的通道名，拒绝缺列、无效采样值和不可用的时间轴，避免同名文件在同一毫秒内导入时相互覆盖。
- 快速删除和对齐可立即独立撤销，批量入叠只占一条历史，连续拖动仍按目标合并。

## [1.0.0] - 2026-07-28

### Changed
- 文档与实现对齐（sync-docs-with-implementation）：README 文件格式补 `.asc`/`.cdf`、删除未实现的「单曲线 CSV 导出」与「标注样式 5 种预设」声称、修正大括号创建手势描述、补曲线自动分类与删除撤销特性、新增「使用统计（埋点）」披露小节；CONTEXT.md 交互模式重写为单一 `InteractionMode` 七值枚举、删除过时的「缩放模式」独立条目；PRD 将 CSV 导出降级为暂缓需求（DECISIONS.md `csv_export_deferred`）；AGENTS.md 网络外发禁令补充 usage-tracking 例外说明；scale-slider spec 缩放按钮互斥性修正（与 y-axis-zoom spec 及代码对齐）。
- README 重构为面向人类读者：重排章节为「开发流程 + 三种发布方式」优先，新增 npm run dev 全流程、GitHub Pages / Tauri 安装包 / 公司网站版（含使用统计）发布指南。

## [0.7.1] - 2026-07-28

### Fixed
- 撤销信任统一：对齐偏置改经 zundo tracked set 原子提交（整批 N 条曲线单次 Ctrl+Z 撤销），对齐不再绕过 zundo 历史。
- 删除撤销路径统一：Toast 撤销按钮与 Ctrl+Z 走同一 `temporal.undo()` 通道，删除后 Toast 过期仍可经 Ctrl+Z 撤销，退役独立的 `DeletionSnapshot`/`restoreDeletion` 快照机制。
- 持久化加载后冗余写回：`restoreWorkspace` 执行期间抑制订阅触发的 `saveWorkspace`，消除加载后 500ms 内把刚加载数据冗余写回 IndexedDB 的行为。

### Changed
- 明确曲线数据以引用形式进入 zundo 历史（方向 1 决策），修订 AGENTS.md 与 DECISIONS.md 相关文档与注释，新增 `uiStore_not_undoable`、`undo_cooloff_known_limitation` 决策记录。

## [0.7.0] - 2026-07-27

### Added
- 曲线自动分类：6 检项词表（CE / CE-SDS / CEX / SEC / icIEF / Glycan）+ 未分类文件夹，基于文件名与 metadata 自动归类，支持手动改分类与拖拽移入文件夹。
- 左侧数据区 UX 全面升级：
  - 删除曲线改为 Toast + 撤销（8 秒），移除全部 `window.confirm` 确认框（删除分类的 confirm 保留）。
  - 右键菜单迁移至 Radix ContextMenu（键盘导航、边界碰撞翻转、ARIA 语义）。
  - 新建分类改为树内内联输入框，移除 `window.prompt`。
  - 叠图区/文件夹区行尾操作图标语义分离：`X`（移出）vs `Trash2`（删除，可撤销）。
  - 叠图区曲线支持拖回文件夹卸载。
  - 文件拖放升级为整窗拖放（全屏遮罩提示）。
  - 搜索同时匹配文件夹名。
  - 选中高亮区分：单选（左侧竖条+浅底）vs 批量（实色块+ring）。
  - 空文件夹引导文案、重命名输入校验（maxLength 80）、文件夹树 ARIA 属性。
- ASC / CDF 色谱格式解析支持（`parseAsc` / `parseCdf` + cdflib 纯前端库）。
- 使用量埋点（`track`），可选启用，默认关闭。

### Fixed
- `restoreDeletion` 撤销时可能覆盖用户显式设定的基准线。
- 删除曲线后 `selectedUnstagedIds` 未同步清理，导致批量操作携带陈旧 id。
- 内联新建分类 Enter+blur 可能重复创建同名分类。
- 移除 `removeCurve` / `removeSelectedCurves` / `removeUnstagedCurves` 死代码。

### Changed
- **BREAKING** 工作区快照升至 v6：新增 `categories` 与 `curveCategory` 字段，v5→v6 自动迁移。
- 叠图区/未叠图区标题头按钮精简：叠图区仅保留"全部移出"，未叠图区保留"新建分类"与"删除全部"。

## [0.6.0] - 2026-07-24

### Added
- UI 重设计 Phase 1-3：工具栏、工具箱、响应式布局重构。
- 设计令牌体系：语义化 CSS 变量 + Tailwind 映射 + 全组件色值替换。
- Radix 原语化：DropdownMenu / Accordion / ToggleGroup / Tooltip + lucide-react 图标。
- 交互模式重构为统一工具系统（toolbar tool system）。
- 图例图标继承系列样式，统一圆点和线段颜色。
- 视口保持：刷新 / 切工具 / 缩放 / 框选后不再丢失 X/Y 缩放。
- 面板宽度可拖拽调整并持久化到 localStorage。
- 交互增强：模式快捷键、面板拖拽调宽、icon rail、模式指示器。
- Brace 区间标签 PPT 风格 shape + 自由位置放置。
- 曲线线条样式自定义（颜色 / 宽度 / 虚线）+ 取色器。

### Changed
- **BREAKING** 缩放模型简化：归一化合并入 `curveScales`，三层模型（normalize × global × manual）简化为两层（global × curveScale）；快照升至 v4，v3→v4 自动迁移。
- 工具箱面板重排：元数据 → 自动叠图 → 层间距 → 标签样式 → 曲线样式 → 显示设置；默认仅展开元数据+自动叠图；归一化/重置前加确认提示。
- Brace 区间标签纵向参考系对齐点标签绝对数据 Y（持久化 v4→v5 迁移 + 首渲染保位置迁移）。
- 点标签 legacy yOffset 迁移从有损 `y=0` 升级为保位置。
- 移除 `LabelStyle.backgroundColor` 死代码。

### Fixed
- brace 模式放置区间标签时 Y 轴缩放坍塌（brace 分支保留四组件 + disabled 冻结 Y）。
- 受控 color picker `el.value` 还原导致取色器无法确认选择——改为非受控 `defaultValue`。
- 全局样式水合缺字段触发受控/非受控警告——`restoreWorkspace` 改用 `hydrate*` 合并默认+类型校验。
- null 样式颜色导致 PPTX/PNG 导出 crash——`resolveLineStyle` / `LabelStyle` 兜底。
- 框选放大后 select 模式拖拽平移失效——`dataZoom.disabled` 未清除。

## [0.5.0] - 2026-07-14

### Added
- 标注样式工具箱（LabelStyle）：支持 5 种预设样式（默认、实心圆、菱形、方形、三角），标注样式全局切换。
- 标注锁定（locked）：锁定后标注不可拖拽移动，工具栏按钮切换。
- 对齐锁定跳过（alignmentLockSkip）：拖拽标注时按住 Shift 可跳过对齐线吸附。
- 图例面板：可切换曲线显隐，点击图例选中对应曲线。
- 轴间距（axisGap）：X/Y 轴与图表边缘的间距可调。
- ARW V2 解析：非两列数据行不再静默丢弃，改为输出 `__v2ParseWarnings` 警告（含行号与原始内容）并 `console.warn`，同时跳过该行继续解析。
- 持久化单元测试：覆盖 workspace 快照与 apply 流程。

### Changed
- **BREAKING** PPTX 导出由栅格图片重写为可编辑多图层矢量导出：每条曲线为独立 CUSTOM_GEOMETRY 折线 shape（降采样至 ≤200 点），点标签为椭圆+竖线+文本框组合，区间标签为二次贝塞尔弧线+竖线+文本框，X/Y 轴刻度为独立文本框。
- 标注支持手动移动（manualMove），移动后位置持久化到 workspace。
- `resetWorkspace` 重置功能补全持久化遗漏项。
- 移除未使用的 `CurveScaleOverlay.tsx` 组件与 `CURVE_COLORS` 调色板（死代码）。
- 更新 `detectFormat.ts` 注释：由"读前 5 行"修正为"全文件扫描"。

### Fixed
- App 与 store 测试用例适配新状态字段。

## [0.4.0] - 2026-07-10

### Added
- 三层复合缩放模型：归一化层 × 全局层 × 手动层，三层相乘 = 最终倍率。
- 两个独立缩放按钮：「全局缩放」和「单曲线」各自独立开关，不再互斥。
- 一键归一化：峰值对齐到基准线，「还原归一」可撤销。
- 统一曲线选中：列表点击、图表区域点击均可选中，元数据面板同步。
- 图表区域曲线点击：ECharts click 事件选中曲线。
- 缩放态持久化：globalScale 和 normalizeFactors 写入 workspace JSON。

### Changed
- 移除全屏覆盖层 div，缩放改用原生 addEventListener + passive:false。
- `computeYAxisRange` 改回从原始数据计算 Y 轴范围（clip:false）。
- 缩放模式由布尔值 `yScaleToolMode` 改为 3 态枚举 `scaleMode`。
- ECharts 缩放时禁用 inside dataZoom，防止滚轮事件被抢占。

### Fixed
- 修复 Y 轴范围自适应导致缩放视觉效果抵消。
- 修复单曲线选中只影响基准曲线（统一选中态）。
- 修复图表点击选中与列表不对齐（seriesIndex 映射）。
- 修复全局/单曲线滚轮被 ECharts dataZoom 抢占。

## [0.3.1] - 2026-07-09

### Fixed
- 修复 Y 轴层间距滑块在部分机器上轨道高度塌缩为圆点、无法拖动的问题：将百分比高度 `h-3/5` 从 `<input>` 移到包裹层 div（absolutely positioned，百分比解析到确定高度的定位祖先），input 改用 `flex-1` 填充剩余空间。

## [0.3.0] - 2026-07-09

### Added
- 点标签贴近最高曲线上方（`getTopCurvePixelYAtX` 基线 + 默认 `yOffset = -10`），去除外框 / 对齐原点 / 虚线，仅保留文字。
- 区域标签（brace）整段横向拖拽平移（宽度不变，5px 阈值区分点击 / 拖拽），Y 基线改为最高曲线峰值上方约 14px。
- PNG 导出跟随 `showAxes` 开关：去除图例与 x 轴预览条、保留当前缩放视图、try/finally 还原线上 option。
- 共享纯函数 helper `labelClamp.ts` / `labelGeometry.ts`，保证屏幕与导出标注位置一致。
- `updateBrace` store action（参与 undo/redo）。
- 构建时注入 `__APP_VERSION__`（来自 `package.json`），工具栏显示版本号。

### Changed
- `deploy.yml` 触发条件由 `push: branches: [master]` 改为 `push: tags: ['v*']`，推 master 不再自动部署。

## [0.2.0] - 2026-07-07

### Changed
- 移除过时的 `gh-pages` 分支依赖，改用 GitHub Actions 制品部署（`actions/deploy-pages`）。

## [0.1.0] - 2026-07-07

### Added
- 首个 GitHub Pages 自动部署工作流（push to master 触发构建并发布）。

[Unreleased]: https://github.com/henlius-asd/autospectra-overlay/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v1.0.0
[0.7.1]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v0.7.1
[0.7.0]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v0.7.0
[0.6.0]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v0.6.0
[0.5.0]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v0.5.0
[0.4.0]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v0.4.0
[0.3.1]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v0.3.1
[0.3.0]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v0.3.0
[0.2.0]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/v0.2.0
[0.1.0]: https://github.com/henlius-asd/autospectra-overlay/releases/tag/history-v0.1.0
