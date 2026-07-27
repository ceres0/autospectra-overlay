# curve-categorization Specification

## Purpose
TBD - created by archiving change add-curve-categorization. Update Purpose after archive.
## Requirements
### Requirement: 检项词表

系统 SHALL 维护固定的 5 项检项词表：`CE\CE-SDS`（CE 与 CE-SDS 合并）、`icIEF`、`CEX`、`SEC`、`Glycan`。每项检项 SHALL 对应一个系统保留分类，拥有稳定 id（形如 `cat:CE-SDS`）。系统 SHALL 另保留一个 `未分类` 系统分类（id `cat:uncategorized`）。6 个系统分类的 id 与名称 SHALL 不可被用户重命名或删除。

#### Scenario: 系统分类稳定 id
- **WHEN** 多次导入不同文件产生同一检项的曲线
- **THEN** 这些曲线归入同一个系统分类实例（同一 `categoryId`），而非每次生成新分类

#### Scenario: 系统分类不可重命名/删除
- **WHEN** 用户对 5 检项或未分类系统分类右键
- **THEN** 右键菜单不出现"重命名""删除分类"项，仅出现折叠/展开

### Requirement: 自动分类器（纯函数）

系统 SHALL 在 `src/parser/classifyCurve.ts` 提供纯函数 `classifyCurve(filename, metadata)`，返回目标 `categoryId`。该函数 SHALL NOT 引入 React 或 DOM API。匹配规则如下：

1. 若文件扩展名为 `.asc`（大小写不敏感），SHALL 直接返回 `cat:CE-SDS`，无视 metadata。
2. 否则 SHALL 将该曲线所有 metadata *值*（不含 key 名）拼接为一个 blob，按以下**特异性优先顺序**逐项尝试大小写敏感子串匹配，命中即停并返回对应 `categoryId`：`icIEF` → `CEX` → `SEC` → `Glycan` → `CE\CE-SDS`（合并条目，同时包含 CE-SDS 和 CE 的字面量）。
3. 每项检项的匹配字面量 SHALL 恰为三种：原始写法、全大写、全小写。`CE\CE-SDS` 合并条目 SHALL 同时包含 `CE-SDS` 和 `CE` 各自的三种写法（去重）。
4. `CE\CE-SDS` 在末位判定，确保已被 `CEX` 截走的曲线不落入 CE 子串匹配。
5. 全部不命中时 SHALL 返回 `cat:uncategorized`。

#### Scenario: ASC 格式直接归 CE\CE-SDS
- **WHEN** 调用 `classifyCurve('sample.asc', {})`（metadata 为空）
- **THEN** 返回 `cat:CE-SDS`

#### Scenario: CDF 命中 detectorMethodName
- **WHEN** 调用 `classifyCurve('a.cdf', { detectorMethodName: 'SEC' })`
- **THEN** 返回 `cat:SEC`

#### Scenario: CE 字面量归入合并分类
- **WHEN** metadata blob 含子串 `"CE"` 但不含 `CE-SDS` 或其他检项
- **THEN** 返回 `cat:CE-SDS`（CE 与 CE-SDS 共享同一分类）

#### Scenario: CE-SDS 字面量归入合并分类
- **WHEN** metadata blob 含子串 `"CE-SDS"`
- **THEN** 返回 `cat:CE-SDS`

#### Scenario: CEX 优先于 CE 子串
- **WHEN** metadata blob 含子串 `"CEX"` 且同时含 `"CE"`
- **THEN** 返回 `cat:CEX`，而非 `cat:CE-SDS`（CEX 在匹配顺序中先于合并条目）

#### Scenario: 大小写敏感三态匹配
- **WHEN** metadata blob 含 `"icief"`（全小写）但不含 `"icIEF"`/`"ICIEF"`
- **THEN** 经小写字面量命中，返回 `cat:icIEF`

#### Scenario: 无命中落未分类
- **WHEN** metadata blob 不含任何检项字面量
- **THEN** 返回 `cat:uncategorized`

### Requirement: 分类数据模型

curveStore SHALL 新增以下状态字段：

- `categories: Array<{ id: string; name: string }>` —— 有序分类列表，顺序即未叠图区文件夹显示顺序。
- `curveCategory: Record<string, string>` —— `curveId → categoryId` 映射。不在映射中的曲线 SHALL 隐式归 `cat:uncategorized`。

curveStore 初始状态 SHALL 预置 6 个系统分类（5 检项 + 未分类），按词表顺序排列：`CE\CE-SDS`、`icIEF`、`CEX`、`SEC`、`Glycan`、`未分类`。`curveCategory` 初始为空对象。

#### Scenario: 初始预置系统分类
- **WHEN** 应用首次加载
- **THEN** `categories` 包含 6 条系统分类，`curveCategory` 为空对象

#### Scenario: 不在映射中的曲线归未分类
- **WHEN** 某曲线 id 不在 `curveCategory` 中
- **THEN** 该曲线在未叠图区归入"未分类"文件夹

### Requirement: 分类器调用时机

自动分类器 SHALL 仅在两处被调用：

1. `addCurves` action 中，对每条新曲线调用 `classifyCurve` 并写入 `curveCategory[id]`。
2. 工作区快照 v5→v6 迁移时（详见 `workspace-persistence` 的 v6 迁移要求），对每条无 `curveCategory` 赋值的旧曲线调用 `classifyCurve` 填充。

系统 SHALL NOT 在其他时机（如渲染、import 之外的 store 变更）全局重跑分类器。手动改过分类的曲线 SHALL NOT 被后续 `addCurves` 覆盖（`addCurves` 仅处理新曲线 id）。

#### Scenario: 新导入曲线自动分类
- **WHEN** 用户导入一条 `.cdf` 文件，其 metadata 命中 `SEC`
- **THEN** `addCurves` 后该曲线 id 在 `curveCategory` 中映射到 `cat:SEC`

#### Scenario: 手动改分类不被后续导入覆盖
- **WHEN** 用户将曲线 A 手动从 `cat:CEX` 移到自建分类 `cat:user1`，随后导入曲线 B
- **THEN** 曲线 A 的 `curveCategory` 仍为 `cat:user1`，不被重新分类

### Requirement: 文件夹生命周期 action

curveStore SHALL 提供以下 action：

- `createCategory(name: string): string` —— 创建用户分类，返回新 id；新分类 SHALL 插入到 `categories` 末尾（系统分类之后）。
- `renameCategory(id: string, name: string)` —— 重命名用户分类；对系统分类 id 调用 SHALL 为 no-op。
- `deleteCategory(id: string)` —— 删除用户分类；对系统分类 id 调用 SHALL 为 no-op。删除时 SHALL NOT 级联删除曲线，而 SHALL 将该分类下所有曲线的 `curveCategory` 映射清空（隐式落回 `未分类`）。
- `setCurveCategory(curveId: string, categoryId: string)` —— 设置单条曲线的分类；目标 `categoryId` 必须存在于 `categories`，否则 SHALL 为 no-op。
- `setCurvesCategory(curveIds: string[], categoryId: string)` —— 批量设置多条曲线的分类。
- `reorderCategories(order: string[])` —— 重排 `categories` 数组顺序；系统分类相对顺序 SHALL 保持不变。

所有上述 action 的状态变更 SHALL 经 curveStore 的 `set`，由 zundo 自动入历史栈。

#### Scenario: 创建用户分类
- **WHEN** 调用 `createCategory('自定义A')`
- **THEN** `categories` 末尾新增 `{ id, name: '自定义A' }`，返回新 id

#### Scenario: 重命名用户分类
- **WHEN** 调用 `renameCategory(userCatId, '新名')`
- **THEN** 该分类 `name` 更新为 `新名`

#### Scenario: 重命名系统分类为 no-op
- **WHEN** 调用 `renameCategory('cat:SEC', 'X')`
- **THEN** `categories` 不变，`cat:SEC` 仍名为 `SEC`

#### Scenario: 删除用户分类不删曲线
- **WHEN** `cat:user1` 下有 3 条曲线，调用 `deleteCategory('cat:user1')`
- **THEN** `categories` 移除 `cat:user1`，3 条曲线的 `curveCategory` 映射被清空（隐式归未分类），曲线数据仍存在于 `curves`

#### Scenario: 批量移动曲线到分类
- **WHEN** 选中 3 条曲线，调用 `setCurvesCategory(['c1','c2','c3'], 'cat:SEC')`
- **THEN** `curveCategory.c1/c2/c3` 均为 `cat:SEC`

### Requirement: 分类与叠图区正交

曲线 SHALL 正交持有两个独立属性：`categoryId`（经 `curveCategory` 映射，归属未叠图区某文件夹）与 `staged`（经 `visibleCurves`/`stagingOrder`，是否在叠图区）。勾选曲线进入叠图区 SHALL NOT 改变其 `curveCategory`；移动曲线到另一分类 SHALL NOT 改变其 `staged` 状态。

#### Scenario: 入叠不改分类
- **WHEN** 将 `cat:SEC` 文件夹中曲线 A 纳入叠图区
- **THEN** `curveCategory[A]` 仍为 `cat:SEC`，仅 `visibleCurves[A]`/`stagingOrder` 变化

#### Scenario: 移动分类不改叠图状态
- **WHEN** 将已叠图曲线 B 从 `cat:CEX` 移到 `cat:user1`
- **THEN** `visibleCurves[B]` 与 `stagingOrder` 中 B 的位置不变，仅 `curveCategory[B]` 变化

### Requirement: 已叠图曲线在文件夹内隐藏

未叠图区某文件夹内 SHALL NOT 显示已进入叠图区（`staged` 为真）的曲线。取消叠图（`staged` 为假）后，曲线 SHALL 回到其 `curveCategory` 对应的文件夹内显示。

#### Scenario: 勾选后曲线从文件夹消失
- **WHEN** 文件夹 `cat:SEC` 中曲线 A 被纳入叠图区
- **THEN** `cat:SEC` 文件夹列表中不再显示 A，A 仅出现在顶部叠图区

#### Scenario: 取消叠图后曲线回文件夹
- **WHEN** 叠图区曲线 A 被取消叠图
- **THEN** A 从叠图区消失，并出现在其 `curveCategory` 对应的文件夹内

### Requirement: 未叠图统一选中集合

uiStore SHALL 维护 `selectedUnstagedIds: string[]`（不入 zundo）。该集合 SHALL 仅服务于"移动到分类"批量与批量拖拽，SHALL NOT 参与入叠。

曲线从 `curves` 删除时 SHALL 同步从 `selectedUnstagedIds` 移除其 id。删除操作通过 `deleteWithUndo`（CurveList 组件内部）SHALL 在调用 `removeCurvesWithSnapshot` 后立即过滤被删 id 并更新 `selectedUnstagedIds`。

#### Scenario: 删除曲线同步清理选中集合

- **WHEN** 用户 Ctrl+点击选中 c1、c2，随后删除 c1
- **THEN** `selectedUnstagedIds` 变为 `['c2']`，批量操作计数仅反映 c2

#### Scenario: 删除全部后选中集合清空

- **WHEN** 用户选中 3 条曲线后点击"删除全部"（删除所有未叠图曲线）
- **THEN** `selectedUnstagedIds` 清空，批量操作条消失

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

### Requirement: 文件夹"纳入全部"按钮

每个文件夹标题头 SHALL 显示"纳入全部 (N)"按钮，N 为该文件夹内未叠图曲线数。点击 SHALL 将该文件夹内所有未叠图曲线（含折叠时隐藏的）置 `staged`。系统保留分类与用户分类 SHALL 一致支持此按钮。

#### Scenario: 点击纳入整个文件夹
- **WHEN** `cat:SEC` 文件夹有 5 条未叠图曲线，点击"纳入全部 (5)"
- **THEN** 5 条曲线全部进入 `visibleCurves`/`stagingOrder`，文件夹内曲线列表清空（均已隐藏）

#### Scenario: 折叠状态下纳入全部
- **WHEN** `cat:SEC` 文件夹处于折叠态，有 3 条隐藏曲线，点击"纳入全部 (3)"
- **THEN** 3 条隐藏曲线同样被纳入叠图区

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

### Requirement: 未叠图行 checkbox = 入叠 toggle

未叠图区（文件夹内）曲线行 SHALL 在左槽位显示 checkbox = 入叠 toggle（常驻可见）。勾选 checkbox SHALL 将该曲线置 `staged`（加入 `visibleCurves`/`stagingOrder` 末尾）；取消勾选 SHALL 将其移出叠图区。多选入叠 SHALL 通过连勾多个 checkbox 完成，SHALL NOT 要求键盘修饰键。勾选后曲线按"已叠图曲线在文件夹内隐藏"要求从文件夹消失。

checkbox 与右侧 ×（删除）SHALL 语义分离：checkbox = 叠图成员资格（数据保留），× = 数据销毁（永久移除，二次确认）。checkbox SHALL NOT 触发批量选中集合；点击 checkbox SHALL `stopPropagation`，不触发行 body 的点击逻辑。

#### Scenario: 勾选 checkbox 入叠

- **WHEN** 用户在文件夹内某曲线行勾选 checkbox
- **THEN** 该曲线置 `staged`，从其文件夹消失，出现在顶部叠图区末尾

#### Scenario: 连勾多个 checkbox 零键盘入叠

- **WHEN** 用户依次勾选 3 条曲线的 checkbox（无键盘修饰键）
- **THEN** 3 条曲线均置 `staged`，各自从文件夹消失，叠图区出现 3 条

#### Scenario: checkbox 与行 body 点击分离

- **WHEN** 用户点击某曲线行的 checkbox
- **THEN** 仅触发入叠 toggle，行 body 的 plain-click（设 `selectedCurveId`）/ Ctrl+Shift 批量选中逻辑 SHALL NOT 触发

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

### Requirement: 文件夹树基础 ARIA

未叠图区文件夹树 SHALL 提供基础 ARIA 语义：文件夹容器 `role="tree"`，各文件夹分组 `role="group"`，文件夹标题头与曲线行 `role="treeitem"`，标题头携带 `aria-expanded`，曲线行携带 `aria-selected`（反映 `selectedCurveId` 单选状态）。完整键盘导航（方向键遍历等）SHALL NOT 包含在本需求内。

#### Scenario: 文件夹树 ARIA 结构

- **WHEN** 渲染未叠图区
- **THEN** 容器具有 `role="tree"`，文件夹标题头具有 `role="treeitem"` 与正确的 `aria-expanded`，曲线行具有 `aria-selected`