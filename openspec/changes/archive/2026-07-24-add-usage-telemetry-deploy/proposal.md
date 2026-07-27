## Why

AutoSpectra Overlay 当前无任何使用数据采集，无法衡量工具的实际使用价值。需要一套隐私安全、零外部依赖的轻量埋点方案，在服务器部署版中记录关键操作事件，并通过统计看板展示 DAU、功能使用次数、错误次数等指标。同时需要一键部署方案，无需 Docker/PostgreSQL 等额外软件。

## What Changes

- 新增前端埋点模块 `src/lib/track.ts`：提供 `track(event, data)` 方法和字段白名单过滤（`sanitize`），通过 `sendBeacon`/`fetch` 直发埋点端点，无第三方脚本依赖
- 新增 `deploy.js` 一键部署脚本：Express + sql.js（纯 JS SQLite）同时托管静态文件、接收埋点事件、提供统计看板
- 扩展 `vite.config.ts`：通过 `VITE_TRACKING` 环境变量注入三个构建时常量（`__TRACKING_ENABLED__`、`__TRACK_ENDPOINT__`、`__WEBSITE_ID__`），未启用时 `track()` 为 no-op，物理隔离 Pages/Tauri 版
- 在 5 个关键操作点接入埋点：页面加载（`page_view`）、文件打开（`file_open`）、自动叠图（`auto_overlay`）、归一化（`normalize`）、导出（`export`）、异常（`error`）
- 新增 `sql.js` 和 `express` npm 依赖
- 新增 `.gitignore` 排除 `analytics.db*`

## Capabilities

### New Capabilities
- `usage-tracking`: 前端埋点模块，定义固定事件目录、字段白名单过滤、构建时启停控制、sendBeacon/fetch 直发
- `one-click-deploy`: Express 部署服务器，sql.js 存储埋点事件，统计看板展示 DAU/事件分布/错误记录/最近事件

### Modified Capabilities
- `file-parser`: 文件解析成功时触发 `file_open` 事件（含扩展名），解析/读取失败时触发 `error` 事件（含错误类型）
- `toolbar-tool-system`: 三种导出（图片/PPTX/工作区）成功/失败时触发 `export` 事件，失败时额外触发 `error` 事件
- `alignment-behavior`: 自动叠图成功时触发 `auto_overlay` 事件，失败时触发 `error` 事件；归一化确认时触发 `normalize` 事件

## Impact

- **新增依赖**: `express`（^4.21.0）、`sql.js`（^1.12.0，纯 JS WebAssembly SQLite，无原生编译）
- **新增文件**: `src/lib/track.ts`、`src/lib/__tests__/track.test.ts`、`deploy.js`
- **修改文件**: `vite.config.ts`（define 注入）、`src/vite-env.d.ts`（类型声明）、`src/App.tsx`（page_view）、`src/components/data/FileUpload.tsx`（file_open + error）、`src/components/toolbox/AlignmentControls.tsx`（auto_overlay + normalize + error）、`src/components/toolbar/Toolbar.tsx`（export + error）、`package.json`（依赖 + deploy 脚本）、`.gitignore`
- **无破坏性变更**: 所有埋点调用为旁路逻辑，`try/catch` 包裹绝不抛错；未启用 `VITE_TRACKING=1` 时 `track()` 为 no-op，构建产物零额外代码
- **隐私红线**: `track()` 的 `data` 参数仅接受白名单字段（ext、count、status、reason、kind、errorType），运行时 `sanitize` 丢弃未知键，文件名/批次号/曲线数据/错误堆栈绝不外发