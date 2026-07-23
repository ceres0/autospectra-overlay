# AutoSpectraOverlay — 色谱数据可视化分析工作台

基于 React 18 + TypeScript + ECharts 6 的离线色谱数据对比分析工具。零服务器依赖，数据 100% 留存本地。

支持两种部署目标：
- **Web**：GitHub Pages，静态站点
- **桌面**：Tauri v2，Windows 原生应用（NSIS 安装包）

## 快速开始

### Web 开发

`ash
npm install
npm run dev          # 启动 Vite 开发服务器
npm run build        # 构建生产版本（静态文件，可离线部署）
npm run preview      # 预览构建产物
`

### 桌面应用开发

`ash
npm install
npx tauri dev        # 启动 Tauri 开发模式（带热更新）
npx tauri build      # 构建生产安装包
`

详细桌面构建指南见 [docs/TAURI_BUILD.md](docs/TAURI_BUILD.md)。

## 项目结构

`
src/
├── components/
│   ├── layout/          # 三栏布局（左可折叠 / 中弹性 / 右可折叠）
│   │   ├── ThreeColumnLayout.tsx
│   │   ├── LeftPanel.tsx      # 数据区：文件上传 + 曲线列表
│   │   ├── CenterPanel.tsx    # 渲染区：ECharts 画布 + 工具栏
│   │   └── RightPanel.tsx     # 工具箱：偏置控制 + 对齐面板
│   ├── chart/           # ECharts 画布 + SVG 大括号覆盖层
│   │   ├── WaterfallChart.tsx
│   │   └── BraceOverlay.tsx
│   ├── data/            # 文件拖拽上传 + 曲线列表
│   │   ├── FileUpload.tsx
│   │   └── CurveList.tsx
│   ├── toolbox/         # 偏置滑块 + 对齐面板
│   │   ├── OffsetControls.tsx
│   │   └── AlignmentControls.tsx
│   └── toolbar/         # 顶部工具栏（撤销/重做/导出）
│       └── Toolbar.tsx
├── lib/                 # 平台抽象层（Web/桌面运行时切换）
│   └── platform.ts      # isTauri, saveFile, openFiles, loadPersisted
├── store/               # Zustand 状态管理
│   ├── curveStore.ts    # 曲线数据 + 偏置 + 基准线 + 大括号 (zundo)
│   └── uiStore.ts       # 折叠状态 + 选取模式
├── engine/              # 对齐算法引擎（纯函数）
│   └── alignment.ts     # ROI 最大峰 + 互相关
├── parser/              # 文件解析模块（纯函数）
│   ├── detectFormat.ts  # 自动检测格式
│   └── parseFile.ts     # 解析为 ParsedFile
├── workers/             # Web Worker
│   └── alignment.worker.ts
├── persistence/         # 持久化（平台抽象层切换）
│   └── index.ts
├── types/               # TypeScript 类型定义
│   ├── curve.ts         # CurveData, ParsedFile
│   ├── brace.ts         # BraceAnnotation
│   └── alignment.ts     # AlignmentAlgorithm
└── utils/               # 通用工具

src-tauri/                # Tauri v2 桌面应用配置
├── Cargo.toml           # Rust 依赖
├── tauri.conf.json      # 窗口/安全/打包配置
├── src/main.rs          # Rust 入口（纯壳模式，注册插件）
├── capabilities/        # Tauri 权限声明
└── icons/               # 应用图标（各平台尺寸）
`

## 技术栈

| 层级 | 选型 |
|------|------|
| 语言 | TypeScript（严格模式） |
| 框架 | React 18 |
| 构建 | Vite 8 |
| 图表 | Apache ECharts 6 |
| 状态管理 | Zustand + zundo |
| UI 样式 | Tailwind CSS |
| 持久化 | 平台抽象层（桌面：Tauri Store，Web：localForage/IndexedDB） |
| 桌面打包 | Tauri v2（Rust 纯壳模式，NSIS 安装包） |
| 文件 I/O | 平台抽象层（桌面：Tauri dialog/fs 插件，Web：Blob/FileReader） |

## 相关文档

- [产品需求文档 (PRD)](docs/PRD.md) — 产品目标、功能需求、验收标准
- [技术架构设计](docs/ARCHITECTURE.md) — 技术栈选型、设计约束、替代方案
- [桌面应用构建指南](docs/TAURI_BUILD.md) — Tauri 构建环境、已知问题、DLL workaround
- [OpenSpec 规格](openspec/specs/) — 各模块的详细规格定义
