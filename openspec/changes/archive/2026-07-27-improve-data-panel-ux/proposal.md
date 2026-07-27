# Proposal: improve-data-panel-ux

## Why

左侧数据区（文件上传 + 曲线列表）存在一组经分析确认的交互与安全问题：删除曲线永久不可恢复且依赖原生 `window.confirm`；右键菜单为自写组件，缺键盘导航/碰撞翻转/focus 管理；叠图区与文件夹区共用 `×` 图标但语义相反；搜索不匹配文件夹名；文件拖放目标区域过小；选中高亮两种状态肉眼无法区分。这些问题对照成熟实现（VS Code Explorer、Gmail、OriginLab）均有明确范式可循。

## What Changes

- **删除可撤销**：单条删除与"删除全部"改为立即执行 + Toast（含"撤销"按钮，8 秒超时），Toast 闭包持有全量快照（曲线数据、分类、别名、线型、可见性、叠图顺序原位、基准线身份），撤销即完整恢复。移除全部删除路径上的 `window.confirm`。**BREAKING**（行为层面）：删除不再有二次确认，改为事后撤销。
- **右键菜单 Radix 化**：自写 `ContextMenu.tsx` 整体替换为 `@radix-ui/react-context-menu`，批量操作条改用 Radix `DropdownMenu`；获得键盘导航、边界碰撞翻转、ARIA menu 语义与 focus 管理。删除 CurveList 中的 `menu` 状态机与 click-outside 监听。
- **新建/重命名去 prompt**：`window.prompt` 新建分类（3 处）替换为树内内联输入框（复用 rename input 样式与 Enter/Escape/Blur 逻辑）；"移动到分类 → 新建分类…"通过 pending-batch 状态机实现即建即移。
- **图标语义拆分**：叠图区"移出"用 lucide `X`；文件夹"删除"用 lucide `Trash2`（hover 显现 + danger 色）。
- **对称拖拽**：叠图区曲线可拖回文件夹卸载（取消可见性；若目标文件夹与当前分类不同则同时移动分类）。
- **搜索匹配文件夹名**：搜索词命中文件夹名时该文件夹整体视为匹配（展开并显示全部行）。
- **整窗拖放上传**：App 根层监听文件拖入，显示全屏遮罩"松开以导入数据文件"，松开走统一 `processFiles`；按 `dataTransfer.types` 含 `Files` 与曲线行内部拖拽区分。
- **选中高亮区分**：plain-click 单选（元数据）= 左侧 2px accent 竖条 + 浅底；Ctrl/Shift 批量选中 = `bg-accent-subtle` 实色块；同行同时命中时批量样式优先。
- **收尾项**：修复 `draggable={... || true}` 残留；空文件夹显示"拖拽曲线到此处"引导；重命名输入校验（trim、maxLength 80、仅 Escape 或空值确认才清空别名）；文件夹树补基础 ARIA（`role="tree"/"treeitem"`、`aria-expanded`、`aria-selected`）；`stagingIds` 过滤等 O(n²) 查找改 Set。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `curve-deletion`：删除改为无确认 + Toast 撤销（替代原 confirm 与 zundo 撤销描述）；Toast 快照与恢复粒度定义。
- `context-menu`：菜单实现改为 Radix ContextMenu；菜单项行为修正（删除无确认、新建分类走内联输入）；边界翻转与键盘导航成为需求。
- `curve-filter`：搜索范围扩展为曲线名 + 文件夹名。
- `overlay-staging`：叠图区行支持拖回文件夹卸载；叠图区/文件夹区图标语义（X vs Trash2）；`draggable` 恒真残留修复。
- `curve-categorization`：新建分类改内联输入；空文件夹引导文案；两套选中高亮的视觉规范更新；批量条菜单改 DropdownMenu。
- `curve-alias`：重命名输入校验规则（trim/maxLength/清空语义）。
- `file-parser`：上传入口扩展为整窗拖放 + 遮罩提示。
- `ui-primitives`：Toast 组件需支持 action 按钮（撤销）；新增 Radix ContextMenu 原语条目。

## Impact

- **代码**：`src/components/data/CurveList.tsx`（大幅瘦身）、`ContextMenu.tsx`（删除）、`FileUpload.tsx`（拖放处理提取共享）、`src/components/ui/Toast`（action 按钮）、`src/App.tsx`（整窗拖放层）、`src/store/curveStore.ts`（删除快照/恢复 action 或暂存辅助）、`src/components/ui/`（新增 Radix ContextMenu 封装）。
- **依赖**：新增 `@radix-ui/react-context-menu`（若未安装）。
- **约束**：parser/engine 纯函数约束不受影响；`<input type="color">` 原生 change 约束不受影响；zundo 设计约束（原始曲线数据不进历史）保持不变——Toast 撤销快照不经过 zundo。
- **测试**：CurveList 相关 e2e（删除、右键菜单、拖拽）需更新；新增 Toast 撤销单元测试。
