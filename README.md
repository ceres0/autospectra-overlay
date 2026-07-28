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

## 开发流程

**环境要求**：Node.js ≥ 18（CI 使用 22）。Rust 工具链仅桌面端开发才需要。

```bash
# 1. 安装依赖
npm install

# 2. 启动开发服务器（Web 端，默认 http://localhost:5173）
npm run dev
```

**可选：桌面端开发模式**（需 Rust GNU 工具链 + MSYS2 MinGW-w64，环境准备见 [docs/TAURI_BUILD.md](docs/TAURI_BUILD.md)）：

```bash
npx tauri dev
```

**测试**（无 `npm test` 脚本，裸命令为准）：

```bash
npx vitest              # 单元测试
npx playwright test     # E2E 测试
```

**发布前可选自检**：`npm run build` 执行类型检查并生成 `dist/` 静态产物（三种发布方式用的都是它）；`npm run preview` 本地预览该生产构建。日常开发不需要跑，CI 会兜底。

## 发布

本项目有三种发布方式，共用同一份 `npm run build` 产物（`dist/`），区别在于构建环境变量与分发渠道。

### 方式一：GitHub Pages 在线版

推 `v*` tag 即触发 `.github/workflows/deploy.yml` 自动构建并部署到 GitHub Pages；推 `master` **不会**触发部署，可随时推代码。版本号唯一真相源是 `package.json` 的 `version` 字段。

日常发布 5 步：

```bash
# 1. 检查：工作树干净、类型检查通过、构建通过
git status && npx tsc --noEmit && npm run build

# 2. 手动更新 CHANGELOG.md：把 [Unreleased] 内容移到新版本小节

# 3. bump 版本（自动改 package.json + 提交 + 打 tag）
npm version minor   # 新功能；纯 bug 修复用 patch

# 4. 推送代码与 tag（tag 推送触发部署）
git push origin master --follow-tags

# 5. 验证：2-3 分钟后
gh run list --limit 1
```

线上地址：https://henlius-asd.github.io/autospectra-overlay/ （工具栏右下角应显示新版本号）。

紧急回滚、历史 tag 的坑、版本号一致性检查等详见 [docs/RELEASE_PROCESS.md](docs/RELEASE_PROCESS.md) 与 [docs/VERSIONING.md](docs/VERSIONING.md)。

### 方式二：Windows 桌面安装包

**前置环境**：Node.js ≥ 18 + Rust GNU 工具链 + MSYS2 MinGW-w64 + WebView2 Runtime（Win10 1803+ 通常内置）。仅 Windows 可构建，环境准备详见 [docs/TAURI_BUILD.md](docs/TAURI_BUILD.md)。

```bash
npx tauri build
```

产物为 NSIS 安装包：`src-tauri\target\release\bundle\nsis\AutoSpectra Overlay_<version>_x64-setup.exe`。

两个常见坑：

- **首次构建可能失败**：WebView2Loader.dll 在 Rust 编译阶段才生成，打包阶段找不到它。先跑一次 `npx tauri dev`（生成 DLL 后 Ctrl+C 退出），再执行 `npx tauri build`。
- **仅 Windows**：`tauri.conf.json` 的 `beforeBuildCommand` 使用 Windows `set` 命令，macOS/Linux 需改为 `export` 写法。

### 方式三：公司网站版（含使用统计）

自建 Node 服务托管，启用使用统计埋点（仅白名单字段：`ext`/`count`/`status`/`reason`/`kind`/`errorType`，不含曲线数据、文件名、批次号；埋点在常规构建中默认关闭、产物零埋点代码）。

```powershell
# 1. 构建（PowerShell；两个环境变量的作用见下）
$env:TAURI_ENVIRONMENT="production"; $env:VITE_TRACKING="1"; npm run build

# 2. 启动服务
npm run deploy
```

- `TAURI_ENVIRONMENT=production`：使 Vite base 为 `./`（相对路径），可在公司网站任意路径下部署
- `VITE_TRACKING=1`：启用埋点；可选 `VITE_WEBSITE_ID=<站点标识>` 区分多个部署站点

启动后：

| 地址 | 说明 |
|------|------|
| `http://localhost:3000` | 应用本体（端口可用 `PORT` 环境变量修改） |
| `http://localhost:3000/t/` | 统计看板（DAU、事件分布、近 7 天错误记录） |
| `http://localhost:3000/t/api/send` | 埋点接收端点 |

事件数据落盘在项目根目录 `analytics.db`（sql.js SQLite 文件），随服务运行持续累积。埋点完整契约见 [openspec/specs/usage-tracking/spec.md](openspec/specs/usage-tracking/spec.md)，白名单由 `src/lib/__tests__/track.test.ts` 钉住。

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

## 已知问题

- 编码时必须遵守的特殊规则见 [`AGENTS.md#已知坑`](AGENTS.md#已知坑)
- 桌面端构建专属问题见 [`docs/TAURI_BUILD.md#已知问题`](docs/TAURI_BUILD.md#已知问题)

## 用 agent 开发

用 AI agent 协助开发时，开工前让它先读 [`AGENTS.md`](AGENTS.md)（唯一 agent 指令源，含编码规则、禁止事项、验证命令）、[`CONTEXT.md`](CONTEXT.md)（领域术语）、[`docs/PRD.md`](docs/PRD.md)（产品范围）、[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)（模块边界）、[`docs/DECISIONS.md`](docs/DECISIONS.md)（过往决策理由），并按需读 `openspec/specs/<相关模块>/spec.md`。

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
