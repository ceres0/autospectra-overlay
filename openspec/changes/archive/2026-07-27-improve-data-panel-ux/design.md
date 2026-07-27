# Design: improve-data-panel-ux

## Context

左侧数据区由 `FileUpload.tsx`（拖放/点击上传）、`CurveList.tsx`（852 行，叠图区 + 文件夹分组的未叠图区 + 搜索 + 右键菜单 + 颜色面板）、自写 `ContextMenu.tsx`、`ui/Toast.tsx`（`uiStore.showToast(message, type)`，3 秒自动消失，无 action）组成。删除走 `curveStore.removeCurve` / `removeUnstagedCurves`，永久移除且 `window.confirm` 前置确认。

约束（必须保持）：

- zundo 设计约束：原始曲线数据不进撤销历史（仅存引用 ID）——Toast 撤销快照 SHALL NOT 经过 zundo。
- parser/engine 纯函数约束不受影响。
- Toast 与 IndexedDB 持久化：持久化监听 store `subscribe`，删除会照常写入；撤销恢复后再次写入，无特殊处理。

## Goals / Non-Goals

**Goals**：删除可事后撤销；右键菜单/批量条菜单获得 Radix 级键盘与定位行为；消除所有原生 `confirm`/`prompt`；叠图区与文件夹区图标语义分离；搜索覆盖文件夹名；整窗文件拖放；两套选中高亮可区分。

**Non-Goals**：列表虚拟化；完整键盘导航（方向键遍历树、F2 重命名、Delete 删除）；删除分类的 Toast（无数据丢失）；目录拖入（webkitGetAsEntry）；多 Toast 堆叠系统。

## Decisions

### D1 — Toast 撤销快照机制

在 `curveStore` 新增两个 action：

- `removeCurvesWithSnapshot(ids: string[]): DeletionSnapshot` —— 删除前捕获全量快照并返回；删除逻辑复用现有 remove 路径。
- `restoreDeletion(snapshot: DeletionSnapshot)` —— 按快照完整恢复。

`DeletionSnapshot` 包含：每条曲线的 `CurveData` 本体（含 `displayName`、`lineStyle` 覆盖，均存于 curve 对象上）、`curveCategory` 映射、`offsets` 偏置、`visibleCurves` 成员、`stagingOrder` 数组整体（恢复时按快照数组过滤掉现存 id 后直接采用，保证原位）、`baselineId`（若被删曲线是基准线则恢复，否则保留现状）。

Toast 扩展：`uiStore.showToast` 签名扩为 `showToast(message, type, action?: { label: string; onClick: () => void })`，Toast 组件渲染 action 按钮；action 型 toast 超时 8 秒（普通 toast 保持现有 3 秒）。同一时刻仍只有一个 toast（现有实现即如此），连续删除时新 toast 顶替旧的，**旧快照随闭包丢弃**——这是有意的简化：最后 8 秒内的删除可撤销，更早的不可。选择理由：避免多 toast 堆叠系统（Non-Goal），且"最近一次删除可反悔"覆盖绝大多数误删场景。替代方案（多 toast 队列 / 快照栈合并）复杂度不成比例。

调用点：CurveList 行内删除、右键菜单删除、"删除全部"均改为 `removeCurvesWithSnapshot` + `showToast(..., { label: '撤销', onClick: () => restoreDeletion(snap) })`。

### D2 — Radix ContextMenu 封装

新增 `src/components/ui/Menu.tsx`：对 `@radix-ui/react-context-menu` 与 `@radix-ui/react-dropdown-menu` 的薄封装，导出数据驱动 API（`MenuItem = { key, label, danger?, disabled?, onClick }`、`MenuSubmenu = { key, label, items }`），样式复用现有 Dropdown.tsx 的 Tailwind 类，保证视觉一致。新增依赖 `@radix-ui/react-context-menu`。

CurveList 改造：每行/文件夹头用 `ContextMenu.Root > Trigger` 声明式包裹，删除 `menu` state、`CurveMenu` 联合类型、坐标状态；批量操作条的"移动到分类 ▸"用 `DropdownMenu`（受控 open 或按钮 trigger）。`buildMoveToCategorySubmenu` 保留为纯数据构建函数（迁到 Menu.tsx 旁或保留原处导出）。

注意 Radix ContextMenu 的 Trigger 是包裹元素而非全局监听，因此"右键已 Ctrl 选中的行时按批量处理"的逻辑保留：menu items 在渲染时根据 `selectedUnstagedIds.includes(id)` 动态计算。

### D3 — 内联新建分类

CurveList 新增局部 state `creatingFolder: { afterCategoryId: string | null; pendingBatch: string[] | null } | null`。"新建分类"（标题头按钮/右键菜单项）设置 `creatingFolder = { afterCategoryId: <末尾>, pendingBatch: null }`；"移动到分类 → ➕ 新建分类…"设置 `pendingBatch = batch`。渲染时在该位置插入一个与 folder rename 相同的 input 行；Enter/Blur 确认时 `createCategory(name)` + 若有 pendingBatch 则 `setCurvesCategory(batch, newId)` + `clearUnstagedSelection()`；Escape 取消。`buildMoveToCategorySubmenu` 的 `__new__` 项不再调 `window.prompt`，改为回调触发上述 state。

### D4 — 整窗文件拖放

`FileUpload` 的 `processFiles` 提取为 props 传入或提升到父组件（左栏容器/App），新增 `FileDropOverlay` 组件挂在 App 根：监听 window `dragenter/dragover/dragleave/drop`，仅当 `e.dataTransfer.types.includes('Files')` 时激活遮罩（曲线行内部拖拽 types 为 `application/x-staging` / `application/x-unstaged-batch` / `text/plain`，不含 `Files`，天然区分）。`drop` 时调用同一 `processFiles`。遮罩文案"松开以导入数据文件"，样式用现有 overlay 令牌。

### D5 — 叠图区拖回文件夹

叠图行 `dragstart` 设置 `application/x-staged: <id>`（保留 `application/x-staging` 排序标记——用不同 key 区分：排序用 `x-staging`，出叠用 `x-staged`，或同一 payload 加 mode 字段；实现时选单 key + mode 字段更简洁）。文件夹 `drop` 处理器分支：`x-unstaged-batch` → 移动分类（现有）；`x-staged` → `toggleCurveVisibility(id)` 出叠 + 若目标 folderId ≠ 当前分类则 `setCurveCategory(id, folderId)`。修复 `draggable={zone === 'staging' || true}` 为 `draggable`。

### D6 — 选中高亮视觉规范

- 单选（`selectedCurveId`）：行左侧 2px `bg-accent` 竖条（`box-shadow: inset 2px 0 0` 或伪元素）+ `bg-accent-subtle/50` 浅底，无 ring。
- 批量选中（`selectedUnstagedIds`）：`bg-accent-subtle` 实底 + `ring-1 ring-accent`。
- 同行同时命中：批量样式优先（批量是更"重"的待操作状态）。

### D7 — 小项实现

- 搜索文件夹名匹配：`folderFiltered` 计算中加 `cat.name.toLowerCase().includes(filterLower)` 分支，命中则 `ids = 全部行`。
- 重命名校验：input `maxLength={80}`；确认时 trim；空值 trim 后仅当用户按 Enter/Blur 且原值为空别名意图时清空（维持现有"空=清别名"语义，但 Escape 明确不改动）；曲线别名与文件夹重命名共用同一校验函数。
- ARIA：文件夹容器 `role="tree"`，文件夹头 `role="treeitem"` + `aria-expanded`，行 `role="treeitem"` + `aria-selected`，嵌套组 `role="group"`。
- 性能：`allCurveIds` 派生 `allCurveIdSet: Set<string>`，`stagingIds` 过滤与 `selectedCount` 用 Set 查找。

## Risks / Trade-offs

- [Toast 顶替导致早先删除不可撤销] → 文案明示"已删除 N 条曲线 [撤销]"，且删除前无任何确认摩擦，用户预期即为"反悔最近一次"；后续如需多级再升级为快照栈。
- [Radix ContextMenu Trigger 包裹影响行布局/拖拽] → Trigger 渲染为行内 div 需 `asChild` 或保持 flex 布局一致；HTML5 drag 与 contextmenu 事件互不冲突，e2e 验证右键 + 拖拽共存。
- [整窗 drop 与 Tauri 文件拖入冲突] → Tauri webview 默认文件拖入行为需被 `preventDefault` 拦截；在 Tauri 环境下验证遮罩路径与 `openFiles` 路径不互相干扰。
- [快照持有大量曲线数据（删除全部）] → 快照仅持有对象引用（JS 引用拷贝，无结构化克隆），删除后数据本已无其他引用，快照即唯一持有者，内存不翻倍；toast 超时后引用释放由 GC 回收。
- [持久化竞态：删除已写 IndexedDB，撤销后恢复] → 持久化为 store subscribe 的 debounce 写入，恢复后自然再次写入最终态，无需特殊处理。

## Migration Plan

纯前端行为变更，无数据迁移。工作区快照 schema 不变（快照不持久化）。部署随正常版本发布。

## Open Questions

（无——交互决策已在 grilling 阶段全部确认）
