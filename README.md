# AutoSpectra Overlay · 色谱叠图与自动积分

从仪器导出文件到逐峰面积表。可以手动设定分析参数，也可以把“按最大峰对齐，再对当前视口积分并汇总”交给本机助手。助手生成可编辑的计划。普通测量在浏览器 Web Worker 中完成，也可单独提交给本机 FastAPI 和 LangGraph，由执行结果决定下一步。

这是 [ceres0 的个人维护版](https://github.com/ceres0/autospectra-overlay)，延续[原项目](https://github.com/henlius-asd/autospectra-overlay)的文件解析、叠图、标注和导出功能。个人版增加峰分析、人工标注评估和可选的分析助手。静态版与 Tauri 版仍可独立离线运行。

![两条合成曲线经本机助手规划并确认执行，在主图高亮第二个峰的积分区域，右侧列出峰面积与占比](docs/images/peak-review.png)

## 用两条合成曲线试一次

纯前端使用 Node.js 22.18+ 或 24+，运行 `npm ci` 和 `npm run dev` 即可。下方完整助手另需 uv 和 Python 3.12，在仓库根目录运行以下命令。

```bash
npm ci
uv sync --directory backend --locked
npm run assistant
```

打开[本机工作台](http://127.0.0.1:3210/autospectra-overlay/)。默认使用智能推荐，规则能完整解析时无需模型。

1. 导入 [demo.csv](test/fixtures/demo.csv)。在左侧将两条曲线依次加入叠图区，保留第二条在底部作为基准线。
2. 打开右侧「峰分析」，输入“先对齐再积分并汇总”，点击「生成计划」。核对步骤、范围与阈值，再点击「运行分析」。
3. 两条曲线各检出 3 个峰。`demo_Shifted` 横移约 −0.45，原始主峰位置 6.45 与 `demo_Reference` 的基准峰 6.00 重合。点选 6.45 可以在主图查看高亮峰、峰顶与直线基线。
4. 展开「执行记录」，查看读取、对齐、识别、积分和汇总各步骤的耗时与完成情况。基准线不参与移动。点击「保存报告」下载含测量值和复核状态的 Markdown 文件。
5. 选择「修订当前计划」，输入“改为当前视口，峰距 0.3”，其余参数保持不变。修订只在当前浏览器生效。「保存当前方法」可将参数存到本机 SQLite 方法库。

## 有预期保留时间的单目标

对同一 MRM 目标的可见曲线，打开「峰分析 → 靶向峰分析」，输入方法预期峰顶并选择原始 X 单位。在本机查看峰顶、基线、积分、暂缓建议和分歧提示，不会更改原全峰分析。

启用「比较干扰峰和积分边界」可以检查近邻峰、肩峰、时间漂移和宽峰的备选测量，放大查看后单独确认或试算。标准结果不变。[干扰峰诊断与四轮盲测](docs/INTERFERENCE.md)记录了不同研究的结果。在最终独立的 4,857 个记录中，5% 面积一致率从 74.21% 到 75.62%，全部阳性中正确量化净增 83 项。

继续勾选「区分弱峰与噪声」，可在本机检查连续响应、背景和预期时间。只有明确指定同次进样的其他通道或独立历史对照，才可能建议不报告。手工复核和原始面积始终保留。[43 条原始误报与五轮独立验证](docs/WEAK_PEAKS.md)中，末轮 352 对记录的误报从 250 条减到 244 条，272 个正确峰和 167 个达标积分全部保留。剩余误报率仍达 69.32%，只适合作为复核提示。

[上一轮公开色谱实测和复现步骤](docs/PUBLIC_MRM.md) · [分组汇总 JSON](docs/examples/public-mrm.json)。在 automRm 留出组，报告建议与人工判断相符 1,935/2,150。另一研究中明确标为人工积分的主目标只有 56 项，优化版命中 45 个，16 个面积偏差不超过 5%。两种来源不能直接合并。

## 观察一次重规划

在空工作区导入[漂移示例](test/fixtures/agent-drift.csv)。全程积分并汇总，突出度设为 55%。打开「本机闭环分析」，核对输入并提交。等待确认时可以检查首轮未检出的原因，选择保留原方案或批准建议。批准后能看到两次测量、参数与面积差异，点击载入后才会改动工作区。

![漂移信号经本机服务复核，确认修改后保留初始与修订面积](docs/images/agent-recovery.png)

「执行决策」默认由本机确定性策略处理。多种异常同时出现时，可勾选「按恢复偏好选择」，填写“先找回弱峰，再补全边界”，锁定必须保留的设置并限制调整次数。规则无法判断时，默认交人工复核。也可显式选用 Qwen3.8 Flash 或 Ollama 辅助取舍。每次云端请求单独授权，定量调整默认逐项批准。

**一次授权，多轮重算**。在偏好模式中可以为当前任务勾选「启用单次自动修订」，指定是否允许扩大到全程、最低突出度和最大位移改变量。系统按本机观测在权限内重测，每类至多一次，超界或无法解决时停止。结果需手动载入。自动修订不会授权模型外发或下一次任务。

当同一批曲线共用突出度阈值时，系统会先检查调整是否破坏其他曲线的已有峰表。无法兼顾时保留测量并列出冲突。自动任务载入前，浏览器从原始采样独立复算。选择[三曲线示例](test/fixtures/agent-assurance.csv)，在全程积分下使用 55% 的初始突出度和 5% 的授权下限，可以看到建议从 12.5% 调整到 22% 的依据。

[阈值预检、逐题试算与核验结果](docs/RESULT_VERIFICATION.md) · [导入独立标注或生成空白模板](docs/EVALUATION.md)

[双曲线自动修订与 144 条合成任务实测](docs/AUTOMATIC_RECOVERY.md) · [逐项确认的两轮重规划](docs/HYBRID_DECISIONS.md) · [模型逐步与分支决策对照](docs/FEEDBACK_POLICY.md)

[部署、同源 API、断点恢复与隐私边界](docs/AGENT_SERVICE.md) · [253 条规划回归和 48 条执行专项对照](docs/EXECUTION_BENCHMARK.md)

**启用本机模型**时，先启动 Ollama 并准备可信的本地 GGUF 模型。以下命令适用于 macOS 和 Linux，获取模型需要联网。启动带模型的服务前先停止同端口的规则服务。

```bash
ollama pull qwen2.5:1.5b
OLLAMA_MODEL=qwen2.5:1.5b npm run assistant
```

首次加载模型可能较慢。配置 Ollama 后，「本机自动」会先解析能完整匹配的指令，包括常见口语表达，其余合规指令交由本地模型选择技能。界面标明实际来源。遇到失败可手动切换模式，支持取消规划和执行。

如果只给出“当前视口，突出度 8%，峰距 0.2”，面板会让你补选识别峰、计算峰面积或积分并汇总。选择后只更新输入框。询问是否需要某项操作、限制只计算最大峰面积或操作顺序冲突时，先澄清需求再生成计划。

**云端首选 Qwen3.8 Flash**，默认关闭。将 [配置示例](.env.assistant.example) 复制为 `.env.assistant.local`，在服务端配置可信的完整 HTTPS Chat Completions 地址，将密钥临时注入 FastAPI 进程环境，设 `ASO_CLOUD_ENABLED=1` 后重启助手。示例为 `qwen3.8-flash` 配置 `qwen-off`，可按网关能力调整。仅支持带命名函数调用的服务。每次使用云端前都需核对目标主机、模型及外发意图。系统不会自动从本机转到云端。初始规划只发送白名单重建的动作词和固定工具描述。可选的云端重规划另行预览分类状态，偏好模式还包含词表重建的目标、修订限制和已批准的动作类别。曲线、标识和定量结果留在本机。详见[本机助手与 API](docs/ASSISTANT.md)。

## 数据与分析

| 环节 | 能力 |
| --- | --- |
| 导入 | 批量拖放 ARW、TXT、CSV、ASC 和 AIA/ANDI NetCDF，解析元数据，按检测项目归类，识别多通道列头并校验采样行 |
| 叠图 | 瀑布图、ROI 最大峰与互相关对齐、曲线锁定、平移与缩放、归一化、撤销与重做 |
| 分析 | 正峰突出度筛选、最小峰距、平顶峰、相邻峰谷分段、直线基线扣除、非等距梯形积分 |
| 复核 | 峰表与主图联动，可手动修改与恢复积分边界、重算面积及占比，分开报告无峰和异常曲线 |
| 导出 | 逐峰 CSV、Markdown 分析报告、PNG、可编辑 PPTX、工作区 JSON。浏览器使用 IndexedDB 保存工作区，分析结果按需重新生成 |

分析只读取勾选的可见曲线。视口范围按每条曲线的横移反算，积分始终使用原始时间和响应值。面积单位为响应单位乘以原始横轴单位。不同单位或检测通道的面积不直接相加。百分比仅表示同曲线本次检出的面积构成。重叠峰、漂移基线和视口截断可能造成偏差，结果需要人工复核。

**边界复核示例**。单独导入 [sample.csv](e2e/fixtures/sample.csv)，勾选后按全程默认参数运行。峰顶为 22，自动区间 13–30 的面积为 533。点击「调整边界」，将左右界改为 17 和 26，面积更新为 227。CSV 会同时保留自动值和本次修改值，点击「恢复自动边界」可回到原结果。重新分析、变更分析范围、切换工作区或刷新会清除手动复核，离开前请导出 CSV。

CSV 和 TXT 支持以 `Time`、`RT`、`Retention Time`、`时间` 或 `保留时间` 开头的列头。没有明确列头时自动分配通道名。每一行的列数必须一致。时间与响应值支持科学计数法，缺失单元格和无法完整解析的数值会提示出错行。

## 架构

- **前端**使用 React 18、TypeScript、ECharts 6、Zustand、zundo、TanStack Query、Tailwind 和 Radix。静态文件由 Vite 8 打包。
- **离线计算**由 [解析器](src/parser)、[峰识别与积分](src/engine/peaks.ts)、[对齐](src/engine/alignment.ts)和[批处理](src/engine/analysis.ts)组成，计算模块独立于 React 和 DOM。
- **本机服务**使用 [FastAPI](backend/app/api.py)、Pydantic v2、SQLAlchemy 2、Alembic 和 SQLite。通过[共用语义校验](server/intentBridge.ts)和[模型适配器](backend/app/planning.py)处理指令，保留 Express 兼容入口。
- **执行闭环**由 [LangGraph](backend/app/flow.py) 根据[数值工具](backend/app/tools.py)的真实观测进行检查、切换工具、有限重试或暂停确认。SSE 推送事件，检查点支持重启恢复。可选 [Compose](compose.agent.yaml) 部署包含 PostgreSQL、Redis 和 Celery，OpenTelemetry 仅做本地脱敏追踪。
- **部署**支持 GitHub Pages 的 `/autospectra-overlay/` 和 Tauri 的 `./`。本机服务单独启动，不随静态页面或桌面版自动运行。

## 验证

```bash
npx tsc --noEmit
npx vitest run
npx playwright install chromium --only-shell
npx playwright test
npm run test:service
npm run build
uv run --locked --directory backend python -m pytest -q
```

Playwright 在本机启动开发版和使用独立内存库的助手服务，分别占用 5180 和 5181 端口。服务版浏览器测试另用 5182 端口及临时数据库。仪器原始样本不随库分发，缺少对应文件时相关测试会显式跳过。合成 NetCDF、文本格式和已提交的 CSV 样例始终参与回归。

```bash
npm run evaluate -- test/fixtures/peaks-example.json
OLLAMA_MODEL=qwen2.5:1.5b npm run evaluate:planner
npm run evaluate:agent -- --suite all --preflight
OLLAMA_MODEL=qwen2.5:1.5b npm run evaluate:agent -- --suite all --mode rules,auto,ollama
```

第一条命令演示一对一峰匹配和面积一致率计算，第二条跑最初的 17 条规划回归。第三条离线预检 133 条合成指令的云端准入情况，不调用模型。第四条在同一批指令上比较本机路径，核验参数、工具顺序、位移、峰数与面积，报告完成率、误接收率与规划耗时。详见[助手任务评测](docs/AGENT_EVALUATION.md)。真实样本上的识别和积分表现需用独立[人工标注集](docs/EVALUATION.md)测量。

[公共阈值专项](docs/RESULT_VERIFICATION.md)在 60 条针对性合成保留题中正确完成 36 条可解任务，在降低阈值前停止其余 24 条冲突任务。运行以下命令可在本机复查四种策略的 400 条轨迹，并在 `agent-run-verify/index.html` 拖动阈值查看影响。

```sh
uv run --offline --locked --directory backend python -m bench.verification_report --published --out ../agent-run-verify
```

[自动完成专项](docs/AUTOMATIC_RECOVERY.md)对比了固定顺序、增强规则、Ollama 和 Flash 混合策略，单列工作台人工介入、数值错误、停止反例与外发授权。镜像保留组中，加入逐曲线检查后，本机正确完成由 12/18 提高至 18/18，6 条反例均按预期停止。该结果仅代表构造的合成任务。可用以下命令离线重放，打开 `agent-run-auto/index.html` 查看每轮曲线、修订和数值差异。

```sh
uv run --offline --locked --directory backend python -m bench.authorized_report --published --out ../agent-run-auto
```

[88 条合成多目标恢复实验](docs/HYBRID_DECISIONS.md)区分了理解陌生偏好和随观测改变动作的能力。相对规则拿不准时回到固定顺序的对照，Flash 混合策略在 16 条末轮保留题中多通过 1 题，在 16 条观测反转题中少通过 1 题。安装后端依赖后，以下命令在本机重放 528 条执行记录，不调用模型。打开 `agent-run-priority/index.html` 即可逐题查看。

```sh
uv run --offline --locked --directory backend python -m bench.priority_report --published --out ../agent-run-priority
```

另有 [120 条新指令的盲测与迁移验收](docs/BLIND_EVALUATION.md)。在两端收到同样 68 条意图、均有全部四种技能和拒绝选项的实验里，云端选对 32/35 条有效任务，本机选对 14/35 条。分别误接收 16/33 和 33/33 条反例。实际工作流继续执行本机约束与人工确认。可用 `npm run evaluate:selection -- --suite blind --frozen --preflight` 离线核对第一批比较样本。

## 运行与维护

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动纯前端开发版，手动分析可用 |
| `npm run build` / `npm run preview` | 构建和预览静态版 |
| `npm run assistant` / `npm run assistant:start` | 构建后启动 FastAPI / 复用已有 Web 构建 |
| `npm run assistant:legacy` | 启动原 Express 兼容服务，不提供闭环任务 |
| `npm run api:types` | 从 Python 的 OpenAPI 定义重新生成 TypeScript 类型 |
| `npx tauri dev` / `npx tauri build` | 桌面端开发与[构建](docs/TAURI_BUILD.md) |
| `npm run deploy` | 原项目可选的静态托管与统计看板，独立于助手，详见[托管规格](openspec/specs/one-click-deploy/spec.md) |

个人版日常维护在 `ceres0/autospectra-overlay`。推送普通提交不会触发 Pages 发布。发布之前请核对远程仓库、[版本号](docs/VERSIONING.md)和[发布流程](docs/RELEASE_PROCESS.md)。原项目的[产品背景](docs/PRD.md)、[技术决策](docs/DECISIONS.md)、[模块规格](openspec/specs/)和[开发约定](AGENTS.md)保留供查阅。
