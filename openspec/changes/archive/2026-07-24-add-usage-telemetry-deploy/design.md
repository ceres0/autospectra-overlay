## Context

AutoSpectra Overlay 是纯前端离线色谱分析工具，双向部署（GitHub Pages + Tauri 桌面）。当前无任何使用数据采集，无法衡量工具价值。需要新增服务器部署版（第三种部署形态），在该版本中开启轻量埋点，其余版本保持离线契约。

约束：
- 仅服务器部署版发埋点，Pages/Tauri 版物理隔离
- 埋点不能泄露文件名/批次号/曲线数据（AGENTS.md 红线）
- 不能引入需要编译的原生依赖（用户环境无 Python/node-gyp）
- 不能要求 Docker/PostgreSQL 等额外软件
- 内部受众，无需 consent 横幅

## Goals / Non-Goals

**Goals:**
- 在服务器部署版中采集 6 类关键事件，通过统计看板展示 DAU、事件分布、错误记录
- 构建时决定是否启用埋点，未启用时 track() 为 no-op
- 一键部署：`npm install && npm run build && npm run deploy`，不需要 Docker/Python/PostgreSQL
- 埋点失败绝不拖垮主功能（旁路 try/catch，不弹 toast）

**Non-Goals:**
- 不引入第三方统计服务（如 Umami/Plausible/GA），自建轻量 Express + sql.js
- 不建漏斗/goal 分析（file_open 有持久化，export 可多次，漏斗口径扭曲）
- 不重试、不队列、不离线回灌（丢事件不关紧要）
- 不写用户鉴权或管理后台（统计看板无鉴权，内部受众）
- 不接受 consent 横幅（内部工具）

## Decisions

### 1. 构建时启停控制

**选择**: 通过 `VITE_TRACKING=1` 环境变量注入 `__TRACKING_ENABLED__` 布尔常量到 Vite `define`，`track()` 函数顶部 `if (!__TRACKING_ENABLED__) return`。

**备选**: 运行时检测 `location.hostname` 匹配服务器域名。

**理由**: 构建时变量在 minifier 中直接替换为 `true`/`false`，false 时整个函数体被 tree-shake 移除，零包体代价、零运行时判断。运行时检测会在产物中保留 track 逻辑和 endpoint 字符串，增加泄露风险。

### 2. 发送机制：sendBeacon 优先 + fetch keepalive 兜底

**选择**: `navigator.sendBeacon` 优先（页面卸载不丢），失败时回退 `fetch({ keepalive: true })`。不设超时、不重试。

**备选**: `fetch` 仅、XMLHttpRequest、同步 XHR（已废弃）。

**理由**: sendBeacon 为 fire-and-forget，浏览器保证页面关闭后继续发送，最契合 page_view 和 export 等可能伴随页面跳转的场景。fetch keepalive 兜底不支持 sendBeacon 的环境。不设超时因为 sendBeacon 无超时概念，fetch 也设 keepalive 保证不被页面关闭打断。

### 3. 存储：sql.js vs better-sqlite3

**选择**: `sql.js`（纯 JavaScript WebAssembly SQLite，无原生编译）。

**备选**: `better-sqlite3`（Node.js 原生模块，需要 node-gyp + Python）。

**理由**: 用户环境无 Python，`better-sqlite3` 编译失败。`sql.js` 完全在 Node.js 中运行，npm install 即可，无需任何编译工具链。代价是内存数据库 + 每次写盘（`db.export()`），但内部小规模使用完全可接受。

### 4. 字段白名单

**选择**: `TrackData` 接口仅含 6 个字段（ext、count、status、reason、kind、errorType），`sanitize()` 函数运行时丢弃未知键，dev 环境 console.warn 告警。

**备选**: 信任调用方不传敏感字段、仅靠 TS 类型约束。

**理由**: 类型约束编译后消失，运行时无保护。`sanitize` 是硬护栏，确保即使将来有人误传 `fileName`、`curveData` 也会被丢弃，不违反 AGENTS.md 红线。dev 告警帮助开发期发现非法调用。

### 5. 事件目录

**选择**: 6 个固定事件：`page_view`、`file_open`、`auto_overlay`、`normalize`、`export`、`error`。不设"开始转换"等模糊事件，不建漏斗。

**理由**: 代码中无"转换"概念，用 `file_open` 覆盖"一次处理开始"语义。`export` 3 种类型通过 `kind` 字段区分。`error` 通过 `errorType` 字段区分错误来源。只统计绝对量，不建漏斗（file_open 有持久化、export 可多次，漏斗口径会扭曲）。

### 6. 部署架构：单 Express 进程

**选择**: 单 `deploy.js` 文件，Express 同时提供静态文件托管、`/t/api/send` 埋点 API、`/t/` 统计 HTML 看板。sql.js 数据库文件存储在项目根目录 `analytics.db`。

**备选**: 分离静态服务器（nginx/Caddy）和 API 服务（独立端口）。

**理由**: 单进程、单端口、零配置，`npm run deploy` 一条命令启动。统计看板服务器端渲染 HTML 内嵌 CSS，无额外前端依赖。适合内部小规模部署，不需要反向代理的复杂度。

### 7. 会话标识：IP + UA 哈希

**选择**: 服务端 `crypto.createHash('sha256').update(ip + userAgent).digest('hex').slice(0, 16)` 生成会话 ID。

**备选**: 客户端 UUID 存 localStorage 随请求发送、Cookie session。

**理由**: 无 Cookie、无客户端存储、无隐私侵犯。IP+UA 哈希在一天内稳定（DAU 去重），跨天可能变化但不影响 DAU 口径。不引入 Cookie 避免 consent 问题。

## Risks / Trade-offs

- **[Risk] sql.js 内存数据库重启丢失数据** → **Mitigation**: 每次写操作后立即 `db.export()` + `writeFileSync` 持久化。服务异常退出可能丢失最后一次写入，但埋点数据丢失不关紧要。
- **[Risk] 统计看板无鉴权，任何人可访问 `/t/`** → **Mitigation**: 内部受众，不暴露公网。未来如需鉴权，可在 Express 中间件加 Basic Auth。
- **[Risk] 构建时忘记设置 `VITE_TRACKING=1` 导致服务器版无埋点** → **Mitigation**: 文档化构建命令，`deploy.js` 启动时打印提示信息。
- **[Trade-off] 不重试/不队列** → 丢失个别事件但大幅降低复杂度，符合"轻量"原则。内部工具规模小，丢失不影响统计信度。
- **[Trade-off] 无异步写库** → sql.js 同步 API 在事件写入时阻塞事件循环。但单个事件写入 <1ms，且内部用户量小，不会成为瓶颈。