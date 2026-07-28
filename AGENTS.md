# AutoSpectraOverlay — Agent 开发指南

## 项目上下文

AutoSpectraOverlay 是一个纯前端离线色谱数据可视化分析工作台。基于 React 18 + TypeScript + ECharts 6，零服务器依赖，数据 100% 留存本地。

**双部署目标**：Web（GitHub Pages，base `/autospectra-overlay/`）+ 桌面（Tauri v2，base `./`）。`vite.config.ts` 通过 `TAURI_ENVIRONMENT` 环境变量自动切换 base 路径。

**技术栈**：React 18 / TypeScript 严格模式 / Vite 8 / ECharts 6 / Zustand + zundo / Tailwind CSS + Radix UI 原语 / localForage (IndexedDB) / pptxgenjs / Tauri v2（桌面壳）。

## 目录约定

```
src/
├── components/
│   ├── chart/         # ECharts 画布 + SVG 大括号覆盖层 + 标注迁移/导出
│   ├── data/          # 文件上传、曲线列表、颜色面板、右键菜单
│   ├── layout/        # 三栏布局（左可折叠 / 中弹性 / 右可折叠）
│   ├── toolbar/       # 顶部工具栏（撤销/重做/导出/交互模式）
│   ├── toolbox/       # 工具箱面板（对齐、层间距、样式、元数据、显示设置）
│   └── ui/            # 设计系统组件（Accordion/Dropdown/Tooltip/Toast/图标）
├── store/             # Zustand 状态管理（curveStore + uiStore + zundo 撤销）
├── engine/            # 对齐算法引擎（纯函数，禁引 React/DOM）
├── parser/            # 文件解析模块（纯函数，禁引 React/DOM）
├── workers/           # Web Worker（独立 chunk，不打包进主线程）
├── persistence/       # 数据持久层（localForage → IndexedDB）
├── hooks/             # 全局键盘快捷键 hook
├── lib/               # 平台抽象（platform.ts）、颜色、主题、快捷键、工具
├── types/             # 全局 TypeScript 类型定义（curve/brace/alignment/pointLabel/interaction）
└── utils/             # 通用工具（当前为空）
src-tauri/             # Tauri 桌面端（Rust 壳 + 配置）
test/                  # 样本测试数据文件
e2e/                   # Playwright e2e 测试
openspec/              # OpenSpec 规格（specs/ 主规格，changes/archive/ 历史变更）
docs/                  # 项目文档
```

**新文件归属**：
- 纯算法/解析逻辑 → `engine/` 或 `parser/`
- UI 组件 → `components/<domain>/`
- 状态 → `store/`
- 类型 → `types/`
- 平台相关 → `lib/`
- 测试跟随源文件：`__tests__/` 子目录

## 编码规则

- **`engine/` 和 `parser/` 禁止引用 React 或 DOM API**——纯函数模块，必须可独立单元测试。
- **组件间禁止直接通信**——所有共享状态通过 `store/` 中转。数据流严格单向：`components/` → 读 `store/` → 触发 action → `store/` 更新 → 重渲染 `components/`。
- **Store 中严禁存储计算偏置后的派生数据**——Store 仅持有原始数据（`Record<id, [number, number][]>`）与偏置标量值（`{ xOffset, yOffset }`）。渲染时通过 `useMemo` + `map` 算子动态计算坐标转换。
- **TypeScript 严格模式**——所有核心数据结构在编译期类型检查，禁止 `as` 绕过。
- **`AlignmentAlgorithm` 接口**（`engine/`）是扩展对齐算法的唯一契约——新增算法只需新建文件 + 实现接口，不波及组件层。

## 状态管理

- **Zustand + zundo**：`curveStore.ts`（曲线数据、偏置、大括号、缩放）+ `uiStore.ts`（折叠、模式、UI 状态）。
- **撤销/重做**：zundo 中间件自动记录，历史栈深度 50 步。曲线数据以引用形式进入 zundo 历史（无 `partialize`，zundo 存引用非深拷贝，内存代价可控），删除/对齐/归一化均经 tracked `set` 入历史，`temporal.undo()` 可撤销任一。详见 `DECISIONS.md` #curve_data_in_zundo_history。
- **持久化**：`persistence/` 通过 Zustand `subscribe` 自动监听并异步写入 IndexedDB（debounce 500ms），对组件层透明。
- **缩放模型**：两层 `composite = globalScale * curveScales[id]`。归一化直接写入 `curveScales`，还原 = 清空所有 `curveScales`。（详见 DECISIONS.md #scaling_model_two_factor）

## 样式

- **Tailwind CSS** + 设计令牌 CSS 变量（`src/index.css`）。组件用语义变量（`--color-*`、`--radius-*` 等），非裸色值。
- **Radix UI 原语**：Accordion、DropdownMenu、ToggleGroup、Tooltip 均使用 Radix 无样式原语 + Tailwind 装饰。
- **图标**：lucide-react + `src/components/ui/icons.tsx` 自定义 SVG。

## 测试约定

- **单元测试**：vitest，文件命名 `*.test.ts`，位于 `src/**/` 或 `test/` 下。
- **E2E 测试**：Playwright，文件位于 `e2e/`，命名 `*.spec.ts`。
- **测试命令**：`npx vitest` / `npx playwright test`。**无 `npm test` 脚本**。
- **样本数据**：`test/` 目录含 `.arw`、`.txt`、`.csv` 样本文件，测试解析逻辑时使用。
- **已知限制**：Playwright 合成 `input`/`change` 事件无法触发 React 18 对 `<input type="color">` 的 `onChange`（详见 DECISIONS.md #color_input_native_change_event）。

## Git 约定

- **Conventional Commits**：`feat:` / `fix:` / `refactor:` / `chore:` / `docs:` 前缀，中文 body 可接受。
- **部署**：推 `v*` tag 触发 GitHub Pages 部署（`.github/workflows/deploy.yml`）。推 `master` 不部署。
- **版本号**：`package.json` 的 `version` 字段为唯一真相源。详见 `docs/VERSIONING.md`。

## 禁止事项

- 禁止任何将数据（曲线数据、文件名、批次号）发送至外部网络的 `fetch`/`ajax`/`websocket` 行为。**唯一例外**：usage-tracking 埋点（`src/lib/track.ts`）——默认关闭（`VITE_TRACKING=1` 构建时才启用），仅发送白名单字段（`ext`/`count`/`status`/`reason`/`kind`/`errorType`），默认端点为同源相对路径 `/t/api/send`；白名单由 `src/lib/__tests__/track.test.ts` 钉住，完整契约见 `openspec/specs/usage-tracking/spec.md`。
- 禁止引用外部 CDN 依赖——所有依赖通过 Vite 打包为纯静态资源。
- 禁止 `engine/`、`parser/` 中引用 React 或 DOM API。
- 禁止在 Store 中存储派生数据（偏置后的坐标）。
- 禁止使用 React `onChange` prop 处理 `<input type="color">` → 必须用原生 `change` 事件 + ref。

## 验证命令

改完代码后，按以下顺序验证（裸命令为准，RTK 可选加速）：

```
npx tsc --noEmit        # 类型检查（或 npm run build，后者已含 tsc）
npx vitest              # 单元测试
npx playwright test     # E2E 测试
npm run build           # 构建验证（Web 端）
```

桌面端构建验证见 `docs/TAURI_BUILD.md`。

## 已知坑

以下规则必须遵守，每条对应一条决策记录（`→ DECISIONS.md #<id>`）：

- `<input type="color">` 取色器：必须用原生 `change` 事件 + ref（`addEventListener('change')`），**禁用 React `onChange`**。React 的 onChange 绑定原生 `input` 事件，拖拽期间连续触发，会污染 store 和颜色历史。正确参照：`src/components/ui/useColorCommit.ts`。（→ color_input_native_change_event）
- ECharts dataZoom 的 `type` 始终保持不变（如 `'inside'`），非交互模式下用 `disabled: true` 阻止用户缩放但保留当前 zoom 范围。**禁止切换 `type`**（切到 `'slider'` 会导致组件重建并重置 zoom 到 full range，导致标签跳跃）。（→ datazoom_type_switch_resets_zoom）
- 调色板颜色块拖动时**不连续选中**，仅在鼠标抬起时选中一个颜色（`onMouseUp`），禁用 `onMouseDown`/`onClick` 选中。（→ color_palette_swatch_selection）
- 区间标签和点标签的编辑浮层由**双击**触发（`onDoubleClick`），单击不触发。拖拽位移阈值 5px 判定为移动。（→ label_edit_double_click）
- `vite.config.ts` 的 base 路径必须保持 `TAURI_ENVIRONMENT ? './' : '/autospectra-overlay/'` 条件化，**不可硬编码**——如只写一个 base 会破坏另一个部署目标。（→ dual_deployment_target）
- Playwright 合成的 `input`/`change` 事件无法触发 React 18 对 `<input type="color">` 的 `onChange`，只有真实拖拽产生的可信事件才触发。取色器连续选色症状只能真人拖拽复现，自动化回路只能钉住修复契约（确认原生 `change` 监听器对合成 `change` 会触发）。（→ color_input_native_change_event）
- Tauri 桌面端专属坑见 `docs/TAURI_BUILD.md#已知问题`（WebView2Loader.dll 打包、fs 权限、Rust GNU 工具链等）。

## OpenSpec 工作流

- `openspec/specs/` — 当前生效的模块规格（约 15 个模块）。每个 spec 定义该模块的行为契约。
- `openspec/changes/archive/` — 已完成变更的 proposal/design/tasks/specs 归档。
- **新功能流程**：先写 openspec delta spec → 实现 → 归档。不可跳过 spec 直接写代码。
- 改动某模块前，先读 `openspec/specs/<module>/spec.md` 了解其当前契约。

## RTK（可选加速）

RTK（Rust Token Killer）是一个 token 优化的命令行包装器。**非必装**——所有命令均有裸命令回退。如果装了，命令一律加 `rtk` 前缀（含 `&&` 链中每条），可大幅节省 token 输出。

| 类别 | 常用命令 | 裸命令回退 |
|------|---------|-----------|
| 类型检查 | `rtk tsc` | `npx tsc --noEmit` |
| 单元测试 | `rtk vitest` | `npx vitest` |
| E2E 测试 | `rtk playwright test` | `npx playwright test` |
| Git 状态 | `rtk git status` | `git status` |
| Git 日志 | `rtk git log` | `git log --oneline` |
| Git 差异 | `rtk git diff` | `git diff` |
| Git 提交 | `rtk git add/commit/push` | `git add/commit/push` |

已装 RTK 时：`rtk --help` / `rtk discover` / `rtk gain` 查看完整命令列表和节省统计。