# 本机分析助手

用户在「峰分析」中输入操作意图，生成计划后可检查和调整参数。只有点击「运行分析」才会读取当前叠图区和启动计算。规划不触发下载、删除、工作区导入或后台分析。

## 启动

使用 Node.js 22.18+ 或 24+ 和 `npm ci` 安装的锁定依赖。启动本机服务前请使用常规 Web 构建环境，不设置 `TAURI_ENVIRONMENT` 或 `VITE_TRACKING`。

```sh
npm run assistant
```

服务只监听 [127.0.0.1:3210](http://127.0.0.1:3210/autospectra-overlay/)。首次构建后可用 `npm run assistant:start` 直接启动。未配置模型时可使用规则解析器。纯静态版、开发版和桌面版不请求本机 API。

需要模型模式时，在本机运行可信的 Ollama 服务，仅启用本地模型。示例中的拉取步骤只在没有该模型时执行。模型文件由 Ollama 管理，项目不含模型权重。

```sh
ollama pull qwen2.5:1.5b
OLLAMA_MODEL=qwen2.5:1.5b npm run assistant
```

PowerShell 可使用以下命令。

```powershell
$env:OLLAMA_MODEL = "qwen2.5:1.5b"
npm run assistant
```

| 环境变量 | 作用 |
| --- | --- |
| `ASSISTANT_PORT` | HTTP 端口，默认 3210，允许 1024 至 65535 |
| `ASSISTANT_DB` | SQLite 路径，默认工作目录下的 `methods.sqlite`。使用 `:memory:` 时重启会清空 |
| `OLLAMA_MODEL` | 安装在本机的 GGUF 模型名，可附带版本标签。未配置时仅启用规则模式 |

工作区由浏览器按来源隔离。切换开发版、端口或桌面版后如需复用曲线，请先在原工作区导出 JSON，再从目标工作区手动导入。工作区 JSON 和结果 CSV 可能包含样本信息，应在本地保管。

## 数据流与职责

```mermaid
sequenceDiagram
    participant U as 用户
    participant B as 浏览器
    participant S as 本机 Express
    participant M as 本机 Ollama
    participant W as Web Worker
    U->>B: 导入文件，勾选曲线
    U->>B: 输入指令，点击生成计划
    B->>S: POST /api/v1/plan 仅指令与模式
    opt 用户选择模型
        S->>M: 核验本地模型，按 JSON Schema 规划
        M-->>S: 支持标志与参数
    end
    S-->>B: 已校验的技能与参数
    B-->>U: 预览依赖步骤、范围和阈值
    U->>B: 确认运行
    B->>W: 当前可见曲线的原始点与必要标量
    W-->>B: 逐曲线偏移、测量值或错误
    B-->>U: 结果复核与 CSV
    opt 主动保存方法
        B->>S: POST /api/v1/methods 仅结构化计划
    end
```

- [服务](../server/app.ts)校验 Host、来源、请求体类型和大小。模型模式最多同时处理一个请求，规则和方法管理可继续使用。接口不记录请求体。
- [规划器](../server/planner.ts)在规则模式下逐段解析整条指令，未知片段、依赖矛盾和参数冲突均拒绝。模型模式使用固定的 `127.0.0.1:11434`，先检查 `/api/show` 返回的模型信息，再向 `/api/chat` 提交指令与 JSON Schema。两次请求共享 90 秒超时，禁止重定向。显式配置的 Node 环境代理可能导致请求被拒绝。
- [计划契约](../src/types/analysis.ts)在前后端共享。模型只能选择有限技能，不能提供 URL、代码、文件路径或任意函数名。规则能够确定完整含义时，模型输出还会与其比对。冲突、超时或不支持时给出错误，不会自动使用其他模式执行。
- [执行器](../src/engine/analysis.ts)与 [Worker](../src/workers/analysis.worker.ts)在浏览器进程内计算。模型看不到曲线或积分结果。调用参数不能替代工作区的可见性或锁定状态。只有对齐可能改动工作区，整批通过一个可撤销的 action 写入。
- [方法库](../server/methods.ts)对字段规范化，以唯一约束去重，使用参数化 SQL。只存编号、创建时间和分析计划。重复保存相同计划返回原记录。方法的“当前视口”在每次执行时重新读取。

这是个人单机服务，不提供多用户身份验证。请勿对外代理或暴露端口。本机其他进程仍有能力访问本地服务。请确认 Ollama 的配置和来源可信，不要在指令中输入样本信息、文件名、批次号或原始数据。

## 工具与技能

| 技能 | 用户示例 | 依赖工具 |
| --- | --- | --- |
| `inspect` | 读取曲线概况 | 读取可见曲线，统计范围内采样点 |
| `detect` | 在当前视口识别峰，最小突出度 8%，最小峰距 0.2 | 读取、峰识别 |
| `integrate` | 只积分，不汇总 | 读取、识别、积分 |
| `report` | 先对齐再积分并汇总 | 读取、可选对齐、识别、积分、汇总 |

技能声明最终目标，依赖步骤由程序展开。所有技能都允许显式启用最大峰对齐。互相关对齐在「自动叠图」单独使用。对齐需要至少两条可见曲线，最后一条作为参考。锁定目标和无有效匹配的目标保留原偏移，仍可用原坐标分析。检测或积分失败的目标不提交临时位移。其他有效结果保留，失败和未检出分开显示。

规则模式可用“先”“再”“然后”“并”和标点连接操作，支持“不对齐，只检测峰”等否定形式。突出度必须带百分号，峰距使用原始横轴的数值。小模型对复杂表述、范围和否定可能理解错误，执行前应检查展开的步骤与参数。

## HTTP 契约

接口前缀为 `/api/v1`。写请求要求浏览器同源 Origin。POST 接收至多 4 KiB 的 JSON，不能添加自定义字段。

| 方法与路径 | 请求 | 成功结果 |
| --- | --- | --- |
| `POST /plan` | `{ "instruction": "先对齐再积分并汇总", "mode": "rules" }` | 200，包含 `mode` 和 `plan` |
| `GET /methods` | 无 | 200，`methods` 按编号倒序 |
| `POST /methods` | 下方计划对象 | 新建 201、重复 200，`method` 含 `id`、`createdAt` 和 `plan` |
| `DELETE /methods/:id` | 无 | 204，已删除的编号返回 404 |

```json
{
  "skill": "report",
  "align": true,
  "scope": "full",
  "minProminencePct": 5,
  "minDistance": 0
}
```

指令长度为 1 至 300，模式限 `rules` 或 `ollama`。范围限 `full` 或 `viewport`。突出度为 0 到 100 的有限数，峰距为非负有限数。

错误返回 `{ "error": "可读提示" }`。400 表示参数错误，403 表示来源不符，413 或 415 表示大小或编码不合规，422 表示指令无法完整执行，429 表示模型忙。模型服务异常或计划冲突返回 502，本地模型不可用返回 503，超时返回 504。

## 如何验证

```sh
npx vitest run test/planner.test.ts test/methods.test.ts
npx playwright test e2e/assistant-api.spec.ts e2e/assistant.spec.ts
OLLAMA_MODEL=qwen2.5:1.5b npm run evaluate:planner
```

前两组测试不需要真实模型。最后一条用[预设中文指令](../scripts/evaluatePlanner.ts)比对完整计划或预期拒绝，并对不匹配返回非零状态。它覆盖规划器整体，包括规则校验、模型调用与越权拒绝，属于开发回归集。它既不能估计模型在未知指令上的成功率，也不能代表[峰检测与积分表现](EVALUATION.md)。
