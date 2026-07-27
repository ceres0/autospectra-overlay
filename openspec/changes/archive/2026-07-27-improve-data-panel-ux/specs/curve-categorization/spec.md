# curve-categorization Delta

## MODIFIED Requirements

### Requirement: 未叠图统一选中集合

uiStore SHALL 维护 `selectedUnstagedIds: string[]`（不入 zundo）。该集合 SHALL 仅服务于"移动到分类"批量与批量拖拽，SHALL NOT 参与入叠（入叠由文件夹 checkbox 独立承担）。

选中交互规则：

- 文件夹行 plain click（无修饰键）SHALL 设 `selectedCurveId`（元数据面板单选），SHALL NOT 改变 `selectedUnstagedIds`。
- Ctrl/Cmd+点击 SHALL 切换该曲线在 `selectedUnstagedIds` 中的 membership（加入或移出）。
- Shift+点击 SHALL 范围选中，范围 SHALL 限定在当前文件夹内。
- 点击文件夹内空白处 SHALL 清空 `selectedUnstagedIds`。
- 搜索筛选隐藏某选中曲线时，选中 SHALL 保留但不可见曲线 SHALL 不计入批量操作计数。
- 曲线从 `curves` 删除时 SHALL 同步从 `selectedUnstagedIds` 移除其 id。

`selectedCurveId` 高亮与 `selectedUnstagedIds` 高亮 SHALL 采用不同形状语言、一眼可辨：

- **单选（元数据）**：行左侧 2px accent 竖条 + 浅底（`bg-accent-subtle/50`），无 ring。
- **批量选中**：`bg-accent-subtle` 实底 + `ring-1 ring-accent`。
- 同行同时命中两种状态时 SHALL 以批量样式优先。

两套高亮 SHALL NOT 互相暗示（plain click 选中元数据曲线 SHALL NOT 使其进入 `selectedUnstagedIds`，故批量操作 SHALL NOT 作用于仅 plain-click 选中的曲线）。

#### Scenario: plain click 设元数据单选不入批量

- **WHEN** 用户 plain click 文件夹内曲线 c1
- **THEN** `selectedCurveId` = c1（元数据面板显示），`selectedUnstagedIds` 不含 c1，行显示左侧竖条 + 浅底

#### Scenario: Ctrl+点击加入批量

- **WHEN** `selectedUnstagedIds` 为 `[]`，Ctrl+点击 c1
- **THEN** `selectedUnstagedIds` = `['c1']`，`selectedCurveId` 不被此操作改变，行显示实底 + ring

#### Scenario: 两种高亮视觉可辨

- **WHEN** c1 为 plain-click 单选、c2 为 Ctrl 批量选中
- **THEN** c1 显示竖条样式、c2 显示实底块样式，两者形状语言不同

#### Scenario: 同时命中时批量样式优先

- **WHEN** 曲线 c1 既是 `selectedCurveId` 又在 `selectedUnstagedIds` 中
- **THEN** 行渲染批量选中样式（实底 + ring）

#### Scenario: 仅 plain-click 选中的曲线不被批量操作作用

- **WHEN** 用户 plain click c1（设 `selectedCurveId`，`selectedUnstagedIds` 仍为 `[]`），随后点击批量条"移动到分类 ▸"
- **THEN** 移动操作 SHALL NOT 作用于 c1（因 c1 不在 `selectedUnstagedIds`）

#### Scenario: Shift 范围选限当前文件夹

- **WHEN** 在 `cat:SEC` 文件夹内 Shift+点击 c1 到 c3
- **THEN** 选中 c1、c2、c3（同文件夹内）；另一文件夹的曲线不在范围选中

### Requirement: 选中后批量操作

当选中集合非空时，未叠图区 SHALL 显示批量操作条，提供以下操作，操作完成后 SHALL 清空 `selectedUnstagedIds`：

1. **移动到分类 ▸ (N)** —— 弹出基于 `@radix-ui/react-dropdown-menu` 的分类子菜单（列出所有 `categories`，末项"➕ 新建分类…"点击后触发树内内联输入，即建即移），点选分类后调用 `setCurvesCategory` 批量移动。N SHALL 仅计入未被搜索筛选隐藏的选中曲线。
2. **取消** —— 清空 `selectedUnstagedIds`。

批量条 SHALL NOT 包含"纳入叠图区"按钮——入叠由文件夹 checkbox 承担。批量拖拽（拖动任一选中行至目标文件夹标题头）SHALL 调用 `setCurvesCategory` 批量移动并清空选中。

#### Scenario: 批量移动到分类

- **WHEN** `selectedUnstagedIds` 为 `['c1','c2']`，点击"移动到分类 ▸ (2)"并选择 `cat:SEC`
- **THEN** `curveCategory.c1/c2` 变为 `cat:SEC`，`selectedUnstagedIds` 清空

#### Scenario: 批量条菜单基于 Radix DropdownMenu

- **WHEN** 用户点击批量条"移动到分类 ▸ (N)"
- **THEN** 弹出 Radix DropdownMenu，支持键盘导航与边界翻转

#### Scenario: 批量条不含纳入叠图区

- **WHEN** `selectedUnstagedIds` 非空，批量条渲染
- **THEN** 批量条 SHALL NOT 出现"纳入叠图区"按钮，仅出现"移动到分类 ▸ (N)"与"取消"

#### Scenario: 批量拖拽到文件夹

- **WHEN** 选中 c1、c2，拖动到 `cat:user1` 文件夹标题头
- **THEN** `curveCategory.c1/c2` 变为 `cat:user1`，`selectedUnstagedIds` 清空

### Requirement: 空文件夹显示

无曲线的文件夹（含系统分类空检项文件夹）SHALL 以折叠态显示并带 `(0)` 计数，SHALL NOT 自动隐藏。用户需通过显式"删除分类"操作移除用户空文件夹；系统分类 SHALL NOT 可删。展开状态下的空文件夹 SHALL 显示引导文案"拖拽曲线到此处"，SHALL NOT 仅显示"空"。

#### Scenario: 空检项文件夹显示

- **WHEN** 未导入任何 SEC 文件
- **THEN** `cat:SEC` 文件夹以折叠态显示 `SEC (0)`，不隐藏

#### Scenario: 展开空文件夹显示引导文案

- **WHEN** 用户展开一个无曲线的文件夹
- **THEN** 文件夹内容区显示"拖拽曲线到此处"引导文案

#### Scenario: 用户空文件夹显示

- **WHEN** 用户创建 `cat:user1` 但未移入任何曲线
- **THEN** `cat:user1` 显示 `(0)`，需用户右键删除才移除

### Requirement: Zone-scoped 行尾操作图标语义

曲线行的行尾操作控件语义与图标 SHALL 按所在 zone 区分，两 zone SHALL 使用不同图标，SHALL NOT 共用同一 glyph：

- **叠图区行尾 = 移出**：使用 lucide `X` 图标。点击 SHALL 将该曲线移出叠图区（曲线回到其 `curveCategory` 对应的文件夹，数据保留），SHALL NOT 删除曲线数据，SHALL NOT 弹二次确认。该图标 SHALL 常驻可见（为主操作），tooltip 为 `"移出叠图区（曲线回到原文件夹，不删除）"`。
- **文件夹行尾 = 删除**：使用 lucide `Trash2` 图标，hover 时呈现 danger 色。点击 SHALL 删除该曲线（无 confirm，删除后按 `curve-deletion` 的 Toast 撤销要求处理），SHALL 仅 hover 显现（为次/破坏性操作），tooltip 为 `"删除曲线（可撤销）"`。

叠图区行 SHALL NOT 提供单行删除入口（删除已叠图曲线的路径：X 移出 → 文件夹 Trash2 删除，或经 Toast 可撤销的批量删除）。文件夹行 SHALL NOT 提供"移出"入口（文件夹曲线本就未叠图）。

#### Scenario: 叠图区 X 移出不删数据

- **WHEN** 用户点击叠图区某曲线行的 X 图标
- **THEN** 该曲线移出叠图区回到其文件夹，`curves` 中该曲线数据保留，无 confirm 弹窗

#### Scenario: 文件夹 Trash2 删除可撤销

- **WHEN** 用户点击文件夹内某曲线行的 Trash2 图标
- **THEN** 该曲线立即删除（无 confirm），弹出含"撤销"按钮的 Toast；点击撤销后曲线完整恢复

#### Scenario: 两 zone 图标不同

- **WHEN** 渲染叠图区行与文件夹行
- **THEN** 叠图区行尾为 `X` 图标（常驻可见），文件夹行尾为 `Trash2` 图标（仅 hover 显现，hover 呈 danger 色）

## ADDED Requirements

### Requirement: 内联新建分类

所有新建分类入口（未叠图区标题头"新建分类"按钮、文件夹右键菜单"新建分类文件夹"、"移动到分类 ▸"子菜单末项"➕ 新建分类…"）SHALL 触发树内内联命名输入框，SHALL NOT 使用 `window.prompt`。内联输入框 SHALL 复用文件夹重命名输入框的样式与交互（Enter/Blur 确认、Escape 取消、自动聚焦）。经"移动到分类"入口新建时，确认后 SHALL 立即将待移动曲线批量移入新分类并清空 `selectedUnstagedIds`。

#### Scenario: 标题头按钮新建分类

- **WHEN** 用户点击未叠图区标题头"新建分类"
- **THEN** 分类列表末尾出现内联命名输入框，输入名称确认后 `createCategory` 创建分类

#### Scenario: 移动到分类入口新建即建即移

- **WHEN** 用户在"移动到分类 ▸"子菜单点击"➕ 新建分类…"，在内联输入框输入"批次A"并确认
- **THEN** 创建分类"批次A"，待移动曲线批量移入该分类，`selectedUnstagedIds` 清空

#### Scenario: Escape 取消新建

- **WHEN** 内联命名输入框显示时用户按 Escape
- **THEN** 输入框消失，不创建分类，待移动批量（若有）保持原状且 `selectedUnstagedIds` 不变

## ADDED Requirements

### Requirement: 文件夹树基础 ARIA

未叠图区文件夹树 SHALL 提供基础 ARIA 语义：文件夹容器 `role="tree"`，各文件夹分组 `role="group"`，文件夹标题头与曲线行 `role="treeitem"`，标题头携带 `aria-expanded`，曲线行携带 `aria-selected`（反映 `selectedCurveId` 单选状态）。完整键盘导航（方向键遍历等）SHALL NOT 包含在本需求内。

#### Scenario: 文件夹树 ARIA 结构

- **WHEN** 渲染未叠图区
- **THEN** 容器具有 `role="tree"`，文件夹标题头具有 `role="treeitem"` 与正确的 `aria-expanded`，曲线行具有 `aria-selected`
