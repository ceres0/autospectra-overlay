# agent-service Specification

## Purpose
规定本机分析服务的同源 API、可恢复任务、质量确认、持久化与隐私边界，确保离线工作台不依赖可选服务。
## Requirements
### Requirement: Python 服务与持久化
服务 SHALL 通过 FastAPI 与 Pydantic v2 严格校验，兼容 v1 方法库、规划契约和已有 SQLite 记录。SQLAlchemy 与 Alembic 支持 SQLite 和 PostgreSQL。写操作强制同源与载荷边界，异常不返回敏感内容。

#### Scenario: 老方法库
- **WHEN** 对已有 methods 表的本机数据库应用迁移
- **THEN** 原标识和计划仍可列出，重复保存不会产生新记录

### Requirement: 持久化状态图
任务 SHALL 按会话隔离，由 LangGraph 完成规划、工具执行、观测、评估和重规划，保存检查点和人机中断状态。限制步骤、重试、计划循环和运行时间。不会执行模型提供的任意代码。加入输入上限、模型调用及 token 限制。

#### Scenario: 重启后确认
- **WHEN** 任务等待确认时服务重启，用户同意待处理建议
- **THEN** 从原检查点继续，保留首次结果与依据，同一决定重放不重复执行

#### Scenario: 可恢复失败
- **WHEN** 一项工具发生临时故障
- **THEN** 只在预算内重试该工具。参数错误或永久故障不允许无效循环

### Requirement: 事件、幂等和控制
服务 SHALL 提供 SSE 进度与历史游标、取消、显式恢复、幂等创建与决策。可选 Redis/Celery 队列只接收任务 ID。OpenTelemetry 仅输出本地白名单字段。部署配置不把模型私钥发送给工作进程。

#### Scenario: 并发与断线
- **WHEN** 同一任务重复投递、客户端断线或用户取消
- **THEN** 只有有效租约可提交结果。客户端按序号重放缺失事件。已取消的任务不能被迟到的响应覆盖
