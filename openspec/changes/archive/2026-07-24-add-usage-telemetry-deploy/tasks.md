## 1. 前端埋点模块

- [x] 1.1 创建 `src/lib/track.ts`：定义 `EventName` 类型、`TrackData` 接口、`ALLOWED_KEYS` 白名单 Set
- [x] 1.2 实现 `sanitize()` 函数：运行时过滤白名单外字段，dev 环境 console.warn 告警
- [x] 1.3 实现 `track()` 函数：检查 `__TRACKING_ENABLED__`，组装 Umami 格式 payload，sendBeacon 优先 + fetch keepalive 兜底
- [x] 1.4 实现 `trackPageView()` 便捷函数
- [x] 1.5 创建 `src/lib/__tests__/track.test.ts`：覆盖合法字段保留、非法字段剥离、空输入、全未知字段、partial 合法字段
- [x] 1.6 在 `src/vite-env.d.ts` 声明 `__TRACKING_ENABLED__`、`__TRACK_ENDPOINT__`、`__WEBSITE_ID__` 全局类型

## 2. 构建时注入

- [x] 2.1 修改 `vite.config.ts`：在 `define` 中新增三个全局常量，由 `VITE_TRACKING`、`VITE_TRACK_ENDPOINT`、`VITE_WEBSITE_ID` 环境变量注入
- [x] 2.2 验证：构建时设置 `VITE_TRACKING=1` 产物包含 `/t/api/send` 和 website_id
- [x] 2.3 验证：构建时不设置 `VITE_TRACKING` 产物不包含 `/t/api/send` 和 website_id

## 3. 组件接入埋点

- [x] 3.1 `src/App.tsx`：useEffect 中调用 `trackPageView()`
- [x] 3.2 `src/components/data/FileUpload.tsx`：解析成功时 `track('file_open', { ext })`，解析失败时 `track('error', { errorType })`，读取失败时 `track('error', { errorType: 'read_file' })`
- [x] 3.3 `src/components/toolbox/AlignmentControls.tsx`：对齐成功 `track('auto_overlay', { status: 'ok' })`，对齐失败 `track('error', { errorType: 'overlay' })`，归一化确认 `track('normalize')`
- [x] 3.4 `src/components/toolbar/Toolbar.tsx`：三种导出成功/失败各发 `track('export', { kind, status })`，失败时追加 `track('error', { errorType })`

## 4. 一键部署服务器

- [x] 4.1 创建 `deploy.js`：Express 服务器，sql.js 数据库初始化（自动建表 `events`，索引 `session_id`/`event_name`/`timestamp`）
- [x] 4.2 实现 `POST /t/api/send`：解析 JSON 请求体，提取 session_id（IP+UA 哈希），写入 events 表，即时持久化
- [x] 4.3 实现 `GET /t/`：服务端渲染 HTML 统计看板，展示今日 DAU、总访问用户、总事件数、今日事件分布、最近 30 条事件、近 7 天错误记录
- [x] 4.4 实现静态文件托管：`express.static('dist')` + SPA fallback（`app.get('*', ...)` → `dist/index.html`）
- [x] 4.5 添加 `express` 和 `sql.js` 到 `package.json` dependencies
- [x] 4.6 添加 `deploy` 脚本到 `package.json`：`"deploy": "node deploy.js"`
- [x] 4.7 更新 `.gitignore`：排除 `analytics.db`、`analytics.db-wal`、`analytics.db-shm`

## 5. 验证

- [x] 5.1 运行 `npx tsc --noEmit` 确保类型检查通过
- [x] 5.2 运行 `npx vitest` 确保所有单元测试通过（track 5 条新测试全部通过）
- [x] 5.3 构建服务器版（`TAURI_ENVIRONMENT=production VITE_TRACKING=1`），启动 `npm run deploy`，验证埋点端点 `/t/api/send` 返回 200
- [x] 5.4 发送 6 种测试事件，验证统计看板 `/t/` 正确展示数据
- [x] 5.5 构建不带 `VITE_TRACKING` 的版本，验证产物中不包含 `/t/api/send` 字符串