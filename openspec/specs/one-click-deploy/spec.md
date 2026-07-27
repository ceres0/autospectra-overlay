# one-click-deploy Specification

## Purpose
一键部署 Express 服务器，sql.js 存储埋点事件，提供静态文件托管、埋点 API、统计看板，无需 Docker/Python/PostgreSQL。

## Requirements
### Requirement: 埋点事件接收

系统 SHALL 提供 `POST /t/api/send` 端点，接收 JSON 格式的埋点事件。事件 SHALL 被解析并存入 sql.js 数据库。请求体 MUST 为 `{ type: 'event', payload: { name: string, data: object } }` 格式。无效请求 MUST 返回 200 并静默丢弃。

#### Scenario: 接收有效埋点事件

- **WHEN** 客户端发送 `{ type: 'event', payload: { name: 'page_view', data: {} } }` 到 `/t/api/send`
- **THEN** 事件被写入 `events` 表，返回 200 "ok"

#### Scenario: 接收无效请求

- **WHEN** 客户端发送格式错误的 JSON 到 `/t/api/send`
- **THEN** 返回 200 且不写入数据库，不抛出 4xx/5xx 错误

### Requirement: 事件持久化

系统 SHALL 使用 sql.js 内存数据库存储事件，表结构包含 `id`、`timestamp`、`session_id`、`event_name`、`event_data` 字段。每次写入 MUST 同步持久化到磁盘文件 `analytics.db`。

#### Scenario: 事件写入后持久化

- **WHEN** 一个埋点事件被写入数据库
- **THEN** `analytics.db` 文件在磁盘上即时更新

#### Scenario: 服务重启后数据保留

- **WHEN** 服务重启
- **THEN** 之前写入的埋点事件仍然可查询

### Requirement: 会话标识

系统 SHALL 根据请求的 IP 地址和 User-Agent 头部，使用 SHA-256 哈希生成 16 位十六进制会话 ID（`session_id`）。同一 IP + UA 组合在一天内 MUST 产生相同的会话 ID。

#### Scenario: 同一客户端生成相同会话 ID

- **WHEN** 同一浏览器连续发送多个埋点事件
- **THEN** 所有事件的 `session_id` 字段值相同

#### Scenario: 不同客户端生成不同会话 ID

- **WHEN** 两个不同浏览器发送埋点事件
- **THEN** 两个事件的 `session_id` 字段值不同

### Requirement: 统计看板

系统 SHALL 在 `GET /t/` 端点提供 HTML 格式的统计看板，展示：(1) 今日 DAU（当天去重 session_id 数）、(2) 总访问用户数、(3) 总事件数、(4) 今日事件分布表、(5) 最近 30 条事件记录、(6) 近 7 天错误记录。

#### Scenario: 统计看板展示数据

- **WHEN** 数据库中已有 6 条不同事件记录
- **THEN** `/t/` 页面显示今日 DAU 为 1，总事件数为 6，事件分布表包含所有 6 种事件类型

#### Scenario: 空数据库统计看板

- **WHEN** 数据库无任何事件记录
- **THEN** `/t/` 页面显示 DAU 为 0，各模块显示"暂无数据"

### Requirement: 静态文件托管

系统 SHALL 托管 `dist/` 目录下的静态文件，支持 SPA 路由（所有未匹配的 GET 请求回退到 `index.html`）。静态文件 MUST 在 `/t/` 和 `/t/api/send` 之外的路径上提供服务。

#### Scenario: 访问应用首页

- **WHEN** 浏览器访问 `http://localhost:3000/`
- **THEN** 返回 `dist/index.html` 及关联的 JS/CSS 资源

#### Scenario: SPA 路由回退

- **WHEN** 浏览器直接访问 `http://localhost:3000/some-route`
- **THEN** 返回 `dist/index.html`（由前端路由接管）

### Requirement: 一键启动

系统 SHALL 通过 `npm run deploy` 命令启动服务，无需额外配置。启动时 MUST 自动创建数据库表（如不存在），并在控制台打印应用地址、统计看板地址、埋点端点地址。

#### Scenario: 首次启动自动初始化

- **WHEN** 首次运行 `npm run deploy`（`analytics.db` 不存在）
- **THEN** 系统自动创建数据库和表结构，服务正常启动

#### Scenario: 启动时打印地址信息

- **WHEN** 服务成功启动
- **THEN** 控制台输出应用地址、统计看板地址、埋点端点地址