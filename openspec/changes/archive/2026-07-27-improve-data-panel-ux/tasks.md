# Tasks: improve-data-panel-ux

## 1. 基础设施：Toast action 与菜单原语

- [x] 1.1 扩展 `uiStore.showToast` 签名：可选第三参数 `{ label, onClick }`；action 型 toast 超时 8 秒，普通保持 3 秒；更新 `Toast.tsx` 渲染 action 按钮（点击执行回调并立即关闭）
- [x] 1.2 安装 `@radix-ui/react-context-menu` 依赖
- [x] 1.3 新建 `src/components/ui/Menu.tsx`：Radix ContextMenu + DropdownMenu 的数据驱动薄封装（`MenuItem`/`MenuSubmenu` API，复用现有 Dropdown 样式类），迁移 `buildMoveToCategorySubmenu` 纯函数到该模块

## 2. 删除可撤销（Toast 快照）

- [x] 2.1 `curveStore` 新增 `DeletionSnapshot` 类型与 `removeCurvesWithSnapshot(ids)` action（删除前捕获全量快照：curves 本体含 displayName/lineStyle、curveCategory、offsets、visibleCurves、stagingOrder、baselineId）
- [x] 2.2 `curveStore` 新增 `restoreDeletion(snapshot)` action（按快照完整恢复，stagingOrder 原位、baselineId 条件恢复）
- [x] 2.3 CurveList 三条删除路径（文件夹行 Trash2、右键菜单删除、删除全部）改为 `removeCurvesWithSnapshot` + `showToast(..., { label: '撤销', ... })`，移除全部 `window.confirm`（删除分类的 confirm 保留）
- [x] 2.4 单元测试：快照捕获与恢复（别名/颜色/分类/叠图原位/基准线身份）、连续删除顶替、删除全部恢复

## 3. ContextMenu Radix 化

- [x] 3.1 CurveList 曲线行右键菜单改用 Radix ContextMenu Trigger 包裹（设为基准线/删除/移动到分类子菜单），删除 `menu` state、`CurveMenu` 联合类型与坐标状态
- [x] 3.2 文件夹标题头右键菜单改用 Radix ContextMenu（用户分类四项/系统分类仅折叠展开）
- [x] 3.3 批量操作条"移动到分类 ▸ (N)"改用 Radix DropdownMenu
- [x] 3.4 删除 `src/components/data/ContextMenu.tsx`
- [x] 3.5 e2e 更新：右键菜单路径（Playwright 右键 + 菜单项点击 + Escape）

## 4. 内联新建分类与去 prompt

- [x] 4.1 CurveList 新增 `creatingFolder: { pendingBatch: string[] | null } | null` state 与内联输入行渲染（复用 folder rename input 样式）
- [x] 4.2 三个入口接线：标题头"新建分类"、文件夹右键"新建分类文件夹"、"移动到分类 → ➕ 新建分类…"（pendingBatch 即建即移 + clearUnstagedSelection）
- [x] 4.3 移除全部 `window.prompt` 调用点

## 5. 行图标语义与选中高亮

- [x] 5.1 叠图区行尾换 lucide `X`（常驻，tooltip 移出），文件夹行尾换 lucide `Trash2`（hover 显现 + hover danger 色，tooltip "删除曲线（可撤销）"）
- [x] 5.2 修复 `draggable={zone === 'staging' || true}` 为 `draggable`
- [x] 5.3 选中高亮改造：单选 = 左侧 2px accent 竖条 + `bg-accent-subtle/50`；批量 = `bg-accent-subtle` 实底 + `ring-1 ring-accent`；同时命中批量优先

## 6. 拖拽与搜索增强

- [x] 6.1 叠图区行 dragstart 增加出叠 payload（`application/x-staged`）；文件夹 drop 增加分支：出叠 + 目标文件夹不同则 `setCurveCategory`
- [x] 6.2 搜索匹配文件夹名：`folderFiltered` 计算增加 `cat.name` 命中分支（命中则整组展开显示全部行）；更新"无匹配结果"条件

## 7. 整窗文件拖放

- [x] 7.1 提取 `processFiles` 到可复用位置（左栏容器或 hook），FileUpload 与整窗拖放共用
- [x] 7.2 新建 `FileDropOverlay` 组件挂 App 根：window dragenter/dragover/dragleave/drop 监听，仅 `types` 含 `Files` 时激活遮罩，drop 走 `processFiles`
- [ ] 7.3 Tauri 环境验证：遮罩路径与 `openFiles` 对话框路径互不干扰

## 8. 收尾项

- [x] 8.1 空文件夹展开态显示"拖拽曲线到此处"（替换"空"）
- [x] 8.2 重命名校验：曲线别名与文件夹重命名 input 加 `maxLength={80}` + trim 逻辑统一；空白确认清别名、Escape 零变更
- [x] 8.3 文件夹树 ARIA：`role="tree"/"group"/"treeitem"`、`aria-expanded`、`aria-selected`
- [x] 8.4 性能：`allCurveIdSet` Set 化，`stagingIds` 过滤与 `selectedCount` 改 Set 查找

## 9. 验证

- [x] 9.1 `npx tsc --noEmit` 通过
- [x] 9.2 `npx vitest` 通过（含新增快照测试）
- [x] 9.3 `npx playwright test` 通过（含更新的右键菜单/删除 e2e）
- [x] 9.4 `npm run build` 通过
