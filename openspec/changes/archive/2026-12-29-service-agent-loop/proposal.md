## Why

现有 Express 规划器与 Worker 只能执行静态步骤，无法从实际测量中选择恢复路径。需要可恢复的本机服务、明确的人工确认、统一的任务记录，以及能独立验证动态执行收益的专项评测。

## What Changes

- 使用 uv 管理的 FastAPI、Pydantic v2、SQLAlchemy 2 和 Alembic。复用现有本机中文校验逻辑，保留兼容 HTTP 与方法库。
- 引入 LangGraph、持久检查点、工具契约、SSE、TanStack Query、可选 Celery + Redis、PostgreSQL 和本地 OpenTelemetry。
- 在用户单独确认提交本机闭环任务时使用 NumPy / SciPy。现有浏览器离线执行和静态部署保持独立。
- 冻结新测试，比较固定、动态和评估恢复三条路径，另跑既有 253 条。
