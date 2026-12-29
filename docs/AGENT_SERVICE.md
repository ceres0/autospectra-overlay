# 本机执行服务与恢复

个人维护版将服务入口迁移到 FastAPI。原浏览器 Web Worker、纯静态 Web 和 Tauri 仍可以在没有 Python、数据库或模型时独立计算。服务默认只监听本机，面向单一可信使用者。不要直接对公网或多用户开放。

模型默认只用于初始规划。另有[根据观测选择下一步的实验路径与对照数据](FEEDBACK_POLICY.md)，可以在「执行决策」中单独开启。云端模式逐次授权，确定性模式不会请求模型。遇到多个可行修订时，可用[按恢复偏好选择](HYBRID_DECISIONS.md)设置硬锁与优先目标。可选[单任务自动修订](AUTOMATIC_RECOVERY.md)，对已明确预批的本机操作免逐次确认。

## 五分钟验证一条闭环

准备 Node.js 22.18+ 或 24+、uv 和 Python 3.12。项目固定在 `backend/uv.lock` 的依赖可以通过以下方式安装。

```sh
npm ci
uv sync --locked --directory backend
npm run assistant
```

在[本机工作台](http://127.0.0.1:3210/autospectra-overlay/)打开一个空工作区。导入[漂移信号](../test/fixtures/agent-drift.csv)并勾选可见。打开右边「峰分析」，使用全程、积分与汇总，不启用对齐，把最小突出度设为 55%。

1. 点击「运行分析」可以单独验证浏览器离线结果。原阈值下没有检出峰。
2. 展开「本机闭环分析」，核对作用范围，勾选本次本机计算后提交。页面会显示读取、检测、汇总和待处理建议。没有峰时会跳过积分。
3. 核对降低阈值的原因和影响。可以刷新浏览器或重启服务，重新展开任务记录。点击「保留原结果」将结束并标为待复核。若同意，选择「确认调整并继续」。
4. 确认后再做检测、积分和汇总，初始测量仍然可见。该演示信号在修订后有 2 个峰，总面积约 25.7982，较初始多 2 个峰。每次调整仅在本任务内有效。
5. 点击「载入测量结果」才会更新工作区。数据、曲线顺序、锁定、横移或相关视口已变化时，仅允许查看历史。可以复核边界、保存报告或导出 CSV。关闭面板不会自动撤销任务，使用「取消任务」停止处理。「清除记录」会删除该任务的事件和检查点。

![当前阈值没有检出峰，本机服务保留初始测量并请求确认调整](images/agent-consent.png)

![用户批准后得到两个峰，初始和修订数据可同时查看](images/agent-recovery.png)

阈值建议基于已观察到的局部峰，可能把噪声当成峰。模拟数据没有临床或质量放行意义，真实检测需要使用经验证的方法和人工复核。

## 数据在哪里

| 边界 | 允许的内容 | 明确排除 |
| --- | --- | --- |
| 静态版与普通运行 | 浏览器本地数据与 Worker | 探测后端、自动提交任务 |
| 本机规划 API | 输入的操作指令、模式、单次授权 | 自动附带窗口样本、曲线、历史或结果 |
| 云端 API | 白名单词重建的意图、占位词、固定的系统说明和工具约束 | 原始提示、工作区、真实阈值数字、文件名、批次号、曲线与结果 |
| 执行阶段云端决策（可选） | 单独批准的分类反馈、固定任务说明、动作菜单。偏好模式还包括分词后目标、修订锁、已批准动作和剩余次数类别 | 原始结果、数值、曲线、提示原文、错误正文、标识和用户历史 |
| 显式闭环 API | 按序号排列的采样点、横移、锁定、视口、已确认计划与可选的修订授权 | 文件、文件名、样本标签、浏览器曲线 ID |
| Redis | 一项随机任务 ID 与 Celery 信封 | 采样点、服务商密钥、操作指令 |
| SQL 与检查点 | 运行或等待中的输入、状态、结果、判断依据、规范化偏好和本任务授权 | 模型密钥、原始规划指令 |
| 可选本地 OpenTelemetry | 随机追踪编号、阶段、工具名、计数和耗时 | 任务号、文件名、采样点、面积、指令、异常原文 |

提交服务任务会把数值复制到本机存储。结束或取消后任务表不再保留原始点，测量、轨迹和恢复记录保留至删除。删除为逻辑记录清理，不保证擦除数据库 WAL、系统备份或已经下载的报告。浏览器仅为任务保存会话及任务标识和工作区校验摘要，工作区自己的 IndexedDB 持久化不受影响。清除站点存储会使浏览器失去对应会话入口。请始终选择本机或受信任的私有存储。若使用外置 PostgreSQL，它将接收任务内容。

## 规划与工具

智能推荐始终先尝试完整规则。复杂请求若符合外发条件且云端已配置，服务返回 409 和 `recommend: cloud`，浏览器切换到显示主机、模型、意图的确认界面。此时没有云端调用。编辑内容会撤销确认，拒绝或服务失败不会静默调用另一个模型。云端关闭或词表拒绝时，页面提供显式本机自动或规则选项。Ollama 只连接 127.0.0.1:11434，提交文本前先检查本地 GGUF 元信息。

[本机语义编译器](../server/intentBridge.ts)使用 Node.js 标准输入输出，不启动第二个 HTTP 服务，不继承模型密钥。它复用与网页相同的词表、数值绑定、完整解析和技能约束，减少两种语言的语义漂移。Python [规划器](../backend/app/planning.py)校验模型返回，使用 OpenAI SDK 的严格单函数调用或本机 JSON Schema。React 使用生成的 OpenAPI 类型和运行时 Zod 检查。Express 作为兼容入口保留，先运行 `npm run build`，再运行 `npm run assistant:legacy`。不要在同一个端口同时启动两个服务。

```mermaid
flowchart LR
    A[已确认的计划与输入] --> P[Planner 规划下一步]
    P --> X[Executor 调用注册工具]
    X --> O[Observation 记录测量与问题]
    O --> E[Evaluator 核对结果]
    E -->|有可执行的后续工具| P
    E -->|需要恢复| R[Replanner 选择恢复动作]
    R -->|暂时故障且有重试预算| P
    R -->|改变量化条件| H[暂停并等待决定]
    H -->|批准新计划| P
    H -->|保持原方案| M[人工复核]
    E -->|满足目标| S[保留结果，待手动载入]
    E -->|无法恢复| M
```

状态图默认在本机按结构化观测和质量策略做决定。启用实验选项后，模型可根据反馈类别选动作，但没有数值、原始曲线或修改参数的权限。每个决定都经过注册表与 Pydantic 契约。参见[图](../backend/app/flow.py)、[工具与观测](../backend/app/tools.py)和[数值实现](../backend/app/numeric.py)。

| 观测 | 后续动作 |
| --- | --- |
| 所有曲线失败 | 停止，明确报告失败。若有可扩展的视口，先申请用户决定 |
| 部分无效曲线、无效基线或全部锁定 | 跳过不可用的曲线或对齐，保留其他行和失败依据，不隐式更换基线 |
| 最大峰位移质量低于 0.75 | 在原始范围内做有界互相关诊断。只有匹配分数至少 0.8、改善超过 0.08 且位移实际改变时才提出建议，否则需要人工复核 |
| 视口内不足 3 点或峰侧翼被截断 | 申请扩大到全程。全程测量从读取开始重新计算 |
| 没有峰且有低于阈值的局部候选 | 建议将最小突出度设为相关曲线中最弱候选相对突出度的一半。批准后才应用。没有候选的平坦信号进入复核 |
| 临时故障或工具超时 | 在剩余预算内仅重试失败的工具一次，永久错误不重试 |
| 用户拒绝、计划重复或调整次数用尽 | 停止调整，保留原结果供复核 |

匹配质量是按重叠比例加权的正 Pearson 相关分数，不是校准过的概率。互相关按较粗的采样间距搜索正负 120 个步长，最多使用 4096 个点做诊断，面积始终在原始 X 轴积分。首版质量条件是工程启发式，需要领域标注进一步验证。

## 持久化与运行限制

默认在项目根目录使用 `methods.sqlite` 和 `methods.sqlite.checkpoints`。Alembic 启动时检查既有 methods 表并原位接管。原来的编号、参数、时间和去重键保持兼容。单独升级或定位迁移状态可运行以下命令。

```sh
uv run --locked --directory backend alembic upgrade head
uv run --locked --directory backend alembic current
```

- 每任务最多 128 条曲线、单条 10 万点、总共 20 万点，HTTP 载荷上限 16 MiB。其余 JSON 请求上限 4 KiB。单机进程使用两个后台线程，重计算可用单独队列。
- 执行图最多 24 次工具尝试、1 次故障重试，逐次确认最多 2 次方案修订，显式单任务预授权最多 3 次。默认运行时间 60 秒，等待用户不计时。取消和超时在节点、曲线、诊断搜索边界检查。正在执行的单次底层数值操作不会被强行中止，迟到结果不能覆盖取消状态。
- `ASO_TASK_TIMEOUT` 允许 1–300 秒，`ASO_MAX_MODEL_CALLS` 允许 1–2 次，`ASO_MAX_MODEL_TOKENS` 允许 64–8192，默认 2048。云端单次输出另限 256 tokens。用量已报告时，超额结果会被拒绝。未报告或已产生的服务商费用仍应以账单为准。
- 规划请求共用 30 秒云端或 90 秒本机时限。只有明确 429 且短 Retry-After 时重试云端。模型明确拒绝时不会重复消费。
- `ASO_DATABASE_URL` 可选择本机 SQLite 或 PostgreSQL。队列和 API 必须指向同一数据库。在 PostgreSQL 中使用持久检查点。在 SQLite 中使用独立检查点连接。队列消息、任务事件和计算输入分别保存。
- `ASO_DECISION_CALLS` 和 `ASO_DECISION_TOKENS` 单独限制执行阶段的模型调用，默认为 10 次和 10,000 tokens。初始模型规划预算与它分开。
- 配置 `ASO_TRACE_PATH` 启用本地 JSONL 追踪。没有外部追踪端点。日志文件随运行增长，需要按本机存储策略轮转。生产中须单独管理备份、访问权限和任务清理。

## 任务 API

v1 接口延续[本机规划与方法库](ASSISTANT.md)。v2 基础路径是 `/api/v2/sessions/{session_id}/tasks`，浏览器生成随机会话 ID。所有写请求都需要与回环地址一致的 Origin。POST 使用 application/json。交互式 API 边界在 `/openapi.json` 可查看，避免依赖外部 CDN。更新契约后运行 `npm run api:types`。

| 方法与相对路径 | 作用 |
| --- | --- |
| POST 根路径 | 提交 `requestId`、`confirmLocal: true` 和 `analysis`。同一会话和请求键重复提交返回原任务，不同输入返回 409 |
| GET 根路径 | 返回本会话最近 50 条摘要 |
| GET /{id} | 读取状态、原计划、快照、每次差异、建议和事件 |
| GET /{id}/events | SSE 事件流，支持 `after` 和 `Last-Event-ID`。断线只影响展示，等待确认或结束时流关闭 |
| POST /{id}/consult | 仅限云端执行决策，逐次确认当前云端反馈预览并请求一个动作，也可停止。不能用于批准定量修改 |
| POST /{id}/decisions | 只接受当前建议的 `decisionId` 和 `approve` 或 `keep`。同一决定可重放，冲突或过期返回 409 |
| POST /{id}/recover | 使用空 JSON 对象，显式恢复队列异常或租约过期任务 |
| POST /{id}/cancel | 使用空 JSON 对象，取消运行或等待确认 |
| DELETE /{id} | 清理已停止任务的记录、结果、事件及检查点 |

创建任务默认使用 `policy=deterministic` 和 `cadence=branch`。需要按恢复偏好选择时，追加以下字段，并在 `policy` 中明确选择 `deterministic`、`cloud` 或 `ollama`。

```json
{
  "policy": "deterministic",
  "cadence": "hybrid",
  "recovery": {
    "brief": "先找回弱峰，再补全边界",
    "lockScope": false,
    "lockThreshold": false,
    "lockAlignment": true,
    "maxChanges": 2
  }
}
```

`hybrid` 与 `recovery` 同时出现。默认手动确认，可设 0 至 2 次修订。仅接受词表可完整重建、最多 96 个规范化字符的偏好。更改偏好或锁定项需要新请求键。硬锁在提议和确认时均检查，`lockAlignment` 禁止切换对齐算法。默认不写偏好时沿用固定顺序。仅规则时有歧义就保留复核，另两种策略仅在有可行选项且语义无法判定时申请模型选择。任务详情的 `routing` 给出每轮可申请项、判断来源、原因和选择。`turn` 等待云端授权，`proposal` 等待参数批准，两者使用不同的决定编号。

### 单次本机预授权

只在希望自动处理所有可恢复异常时提供同级字段 `grant`。在上面示例的基础上，针对视口内、初始突出度 55% 的积分任务，可以预批以下两类操作。

```json
{
  "grant": {
    "confirmed": true,
    "resolveAll": true,
    "expandToFull": true,
    "minProminencePct": 18,
    "maxShiftDelta": null
  }
}
```

`grant.confirmed` 和 `grant.resolveAll` 都必须显式为 true，并在 `recovery.maxChanges` 明确指定 1 至 3 次。授权只能用于 `hybrid` 测量，至少批准一项，不得与硬锁或初始计划冲突。每种操作最多执行一次。省略的操作均无权限。低阈值下限不能为负或达到初值，位移变化上限必须为正。扩大视口导致的对齐变化也受位移上限约束。数值仅留在本机服务。

在该模式下，软偏好用于安排次序，依赖关系可优先。规则不清且用户只选确定性策略时，可按解决全部异常的授权采用固定顺序。辅助模型只能选择动作类别。云端照常等待 `/consult` 的单独授权。记录中的 `automatic` 包含每次修订的动作、决策来源、前后计划、影响范围、位移差及原因。`snapshots` 保存实际重算结果，`routing` 记录每轮依据。超界或未获授权的改动不能靠 `/decisions` 强行批准。如需扩大权限，请审阅并单独提交新任务。

### 自动测量核验

新任务的 `verification` 数组记录每轮阈值预检和终态核验。检查节点保留 `proposedPct`、`chosenPct`、`ceilingPct` 及按零起始曲线序号记录的 `findings`。预检通过或调整建议不代表已经执行，实际修订以 `automatic` 为准。预检若被延后，下轮使用新观测重新判断。核验事件名为 `verified`，经过 SSE 发送。核验属于只读的本机检查，开销单列并计入任务超时，不消耗新的修订次数。

最终结果如果被判定为 `blocked`，状态为 `review`，浏览器不允许将失败测量载入。自动任务载入前还会检查授权变更记录，再以 Worker 对原始数据独立复算。更改工作区、切换任务或取消复算都会阻止迟到结果写入。新字段和旧流程的完整对照见[自动结果复核](RESULT_VERIFICATION.md)。

状态流转为 queued → running → waiting / succeeded / review / failed / cancelled。确认会从原检查点恢复。任务线程使用独立 ID；运行租约、事件键和数据库事务保证重复投递不会二次发布同一步结果。崩溃时最后一个未持久化的纯计算步骤可能重算。运行中的旧租约最长保留配置的计算时限再加 30 秒。等待确认的任务不会自动同意。

## Compose 本机部署

```sh
export ASO_DB_PASSWORD="$(openssl rand -hex 24)"
docker compose -f compose.agent.yaml up -d --build --wait
docker compose -f compose.agent.yaml ps
docker compose -f compose.agent.yaml down
```

首次生成的数据库密码应交由本机密钥管理器保存，同一持久卷重启要使用同一密码。`down` 保留记录卷。默认只发布 127.0.0.1:3210，`ASO_PORT` 可调整。数据库、Redis、Celery 仅连接私有网络。API 容器单独读取按需注入的模型配置，工作进程不继承云端密钥。启用云端后只在使用期间传入环境变量，使用结束后移除密钥并重新创建 API 容器。

容器中的 127.0.0.1 不指向宿主机。需要同一网络空间的 Ollama 时，先设置 `OLLAMA_MODEL=qwen2.5:1.5b` 并启用 `--profile ollama`，再运行 `docker compose -f compose.agent.yaml --profile ollama exec ollama ollama pull qwen2.5:1.5b`。容器使用独立模型卷。使用本机已有权重时优先采用原生方式。

## 工程验证

```sh
uv run --locked --directory backend python -m pytest -q
uv run --locked --directory backend ruff check app tests bench migrations
npm run api:types
npx tsc --noEmit
npx vitest run
npx playwright test
npm run test:service
npm run build
```

浏览器服务测试使用 5182 端口、独立临时数据库与本机模拟模型。保留既有静态页面及 Express 验证，详见[三版本执行测量和 253 条规划回归](EXECUTION_BENCHMARK.md)。[持续集成](../.github/workflows/agent-ci.yml)仅在个人仓库执行，不请求真实模型。
