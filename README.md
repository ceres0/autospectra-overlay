# AutoSpectraOverlay — 纯前端离线色谱数据可视化分析工作台

基于 React 18 + TypeScript + ECharts 6 的离线色谱数据对比分析工具。零服务器依赖，数据 100% 留存本地。

**双部署目标**：Web（GitHub Pages，base `/autospectra-overlay/`）+ 桌面（Tauri v2，base `./`）。

## 功能概览

**数据导入与解析**
- 拖拽/点击上传 `.arw`、`.txt`、`.csv`、`.asc`（Beckman 32 Karat）、`.cdf`（AIA/ANDI NetCDF），自动检测分隔符、列数、表头
- 多列文件自动拆分为多条独立曲线，支持 ARW 元数据标签解析
- 曲线自动分类：6 检项词表（CE / CE-SDS / CEX / SEC / icIEF / Glycan）+ 文件夹管理，支持手动改分类与拖拽归类

**色谱可视化**
- Waterfall 叠峦图渲染，支持 10 条以上曲线、单条最大 100,000 点
- 滚轮缩放、框选缩放、拖拽平移，视口状态在工具切换/刷新后保持
- 图例面板（曲线显隐切换 + 点击选中），曲线颜色与线条样式（实线/虚线/点线）自定义
- X/Y 轴刻度与网格开关，图例显隐可调

**标注工具**
- 区间大括号标注（工具栏「插入区间标签」模式 + 拖拽框选创建，随缩放物理粘随）
- 点标签标注（贴近曲线最高点），标注字号/字体/加粗/颜色可调
- 标注锁定、手动移动、对齐线吸附跳过，双击编辑标签文字

**数据操作**
- 全局 Y 轴层间距滑动条，单曲线 X/Y 轴独立微调
- 两层复合缩放模型（全局缩放 + 单曲线缩放），一键归一化/还原
- ROI 最大峰对齐 + 互相关波形对齐（Web Worker 异步执行，不阻塞 UI）
- 基准线切换（右键菜单），50 步撤销/重做（Ctrl+Z / Ctrl+Y），删除曲线 Toast 8 秒内可撤销

**导出与持久化**
- 图表截图 PNG（跟随缩放视图）
- 工作区导出/导入 `.json`（跨设备迁移，含全部数据与配置）
- PPTX 矢量导出（多图层可编辑，每条曲线独立折线 shape）
- IndexedDB 自动持久化，页面刷新/关闭后 100% 还原现场

**桌面端**
- Tauri v2 桌面壳，NSIS 安装包，Windows，无自动更新
- 详见 [docs/TAURI_BUILD.md](docs/TAURI_BUILD.md)

**使用统计（埋点）**
- 默认关闭：仅当以 `VITE_TRACKING=1` 构建时启用，常规开发/构建不发送任何数据
- 仅发送白名单字段（`ext`/`count`/`status`/`reason`/`kind`/`errorType`），不含曲线数据、文件名、批次号
- 默认端点为同源相对路径 `/t/api/send`（配合 `deploy.js` 自建统计服务），无外发第三方
- 完整契约见 [openspec/specs/usage-tracking/spec.md](openspec/specs/usage-tracking/spec.md)，白名单由 `src/lib/__tests__/track.test.ts` 钉住

## 快速开始

```bash
# 环境要求：Node.js ≥ 18
node --version

# 安装依赖
npm install

# 启动开发服务器
npm run dev

# 构建生产版本（纯静态文件，可离线部署）
npm run build

# 预览构建产物
npm run preview
```

**测试**（无 `npm test` 脚本，裸命令为准）：

```bash
npx vitest              # 单元测试
npx playwright test     # E2E 测试
```

**桌面端构建**：详见 [docs/TAURI_BUILD.md](docs/TAURI_BUILD.md)。

## 项目结构

```
src/
├── components/
│   ├── chart/         # ECharts 画布 + SVG 大括号覆盖层 + 标注迁移/导出
│   ├── data/          # 文件上传、曲线列表、颜色面板、右键菜单
│   ├── layout/        # 三栏布局（左可折叠 / 中弹性 / 右可折叠）
│   ├── toolbar/       # 顶部工具栏（撤销/重做/导出/交互模式）
│   ├── toolbox/       # 工具箱面板（对齐、层间距、样式、元数据、显示设置）
│   └── ui/            # 设计系统组件（Accordion/Dropdown/Tooltip/Toast/图标）
├── store/             # Zustand 状态管理（curveStore + uiStore + zundo 撤销）
├── engine/            # 对齐算法引擎（纯函数，禁引 React/DOM）
├── parser/            # 文件解析模块（纯函数，禁引 React/DOM）
├── workers/           # Web Worker（独立 chunk，不打包进主线程）
├── persistence/       # 数据持久层（localForage → IndexedDB）
├── hooks/             # 全局键盘快捷键 hook
├── lib/               # 平台抽象、颜色、主题、快捷键、工具
├── types/             # 全局 TypeScript 类型定义
└── utils/             # 通用工具
src-tauri/             # Tauri 桌面端（Rust 壳 + 配置）
test/                  # 样本测试数据文件
e2e/                   # Playwright e2e 测试
openspec/              # OpenSpec 规格（specs/ 主规格，changes/archive/ 历史变更）
docs/                  # 项目文档
```

## 技术栈

| 层级 | 选型 |
|------|------|
| 语言 | TypeScript（严格模式） |
| 框架 | React 18 |
| 构建 | Vite 8 |
| 图表 | Apache ECharts 6 |
| 状态管理 | Zustand + zundo |
| UI 样式 | Tailwind CSS + Radix UI 原语 |
| 图标 | lucide-react |
| 持久化 | localForage (IndexedDB) |
| 导出 | pptxgenjs |
| 桌面壳 | Tauri v2 |
| 字体 | @fontsource-variable/inter |

## 用 agent 开发本项目

如果使用 AI agent 协助开发，开工前务必让 agent 按以下优先级读取上下文（**必读 1–5，按需 6–8**）：

1. [`AGENTS.md`](AGENTS.md) — 必读，agent 编码规则、约定、禁止事项、验证命令
2. [`CONTEXT.md`](CONTEXT.md) — 必读，领域术语表
3. [`docs/PRD.md`](docs/PRD.md) — 必读，产品范围与非目标（防越界）
4. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — 必读，模块边界与设计约束
5. [`docs/DECISIONS.md`](docs/DECISIONS.md) — 必读，过往决策理由（防推翻已定方案）
6. `openspec/specs/<相关模块>/spec.md` — 按需，动哪个模块先读对应 spec
7. [`docs/TAURI_BUILD.md`](docs/TAURI_BUILD.md) — 按需，涉及桌面端/打包时
8. [`docs/VERSIONING.md`](docs/VERSIONING.md) + [`CHANGELOG.md`](CHANGELOG.md) — 按需，涉及发版时

**不同 agent 工具的具体做法**：

- **Kilo**：自动加载 `AGENTS.md`；其余文件让它读取或它会自行检索。
- **Claude Code**：自动读 `CLAUDE.md`（指向 `AGENTS.md`）；须显式指示"开工前先读 AGENTS.md、CONTEXT.md、docs/PRD.md、docs/ARCHITECTURE.md、docs/DECISIONS.md 及相关 openspec spec"。
- **其它（Cursor 等）**：把上述 1–5 清单贴入首条指令，或用 `@文件` 引用。

**通用原则**：无论用哪个 agent，`AGENTS.md` 是唯一 agent 指令源。所有验证命令以裸命令为准（`npx tsc --noEmit` / `npx vitest` / `npx playwright test` / `npm run build`）。RTK 为可选加速工具，如已安装可加 `rtk` 前缀。

## 已知坑

- 编码时必须遵守的特殊规则见 [`AGENTS.md#已知坑`](AGENTS.md#已知坑)
- 桌面端构建专属坑见 [`docs/TAURI_BUILD.md#已知问题`](docs/TAURI_BUILD.md#已知问题)

## 相关文档

- [产品需求文档 (PRD)](docs/PRD.md)
- [技术架构设计](docs/ARCHITECTURE.md)
- [决策记录](docs/DECISIONS.md)
- [领域术语表](CONTEXT.md)
- [变更日志](CHANGELOG.md)
- [版本管理](docs/VERSIONING.md)
- [发布流程](docs/RELEASE_PROCESS.md)
- [Tauri 桌面端构建](docs/TAURI_BUILD.md)
- [OpenSpec 规格](openspec/specs/)
- [AGENTS.md（agent 开发指南）](AGENTS.md)