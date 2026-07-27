# curve-categorization Specification

## Purpose
按"检项"（CE、CE-SDS、CEX、SEC、icIEF、Glycan）对未叠图曲线自动分类与手动整理。提供自动分类器（纯函数）、分类数据模型、文件夹生命周期、统一选中与批量操作，并与叠图区保持正交关系。

## ADDED Requirements

### Requirement: 检项词表

系统 SHALL 维护固定的 6 项检项词表：`CE`、`CE-SDS`、`CEX`、`SEC`、`icIEF`、`Glycan`。每项检项 SHALL 对应一个系统保留分类，拥有稳定 id（形如 `cat:CE-SDS`）。系统 SHALL 另保留一个 `未分类` 系统分类（id `cat:uncategorized`）。7 个系统分类的 id 与名称 SHALL 不可被用户重命名或删除。

#### Scenario: 系统分类稳定 id
- **WHEN** 多次导入不同文件产生同一检项的曲线
- **THEN** 这些曲线归入同一个系统分类实例（同一 `categoryId`），而非每次生成新分类

#### Scenario: 系统分类不可重命名/删除
- **WHEN** 用户对 6 检项或未分类系统分类右键
- **THEN** 右键菜单不出现"重命名""删除分类"项，仅出现折叠/展开

### Requirement: 自动分类器（纯函数）

系统 SHALL 在 `src/parser/classifyCurve.ts` 提供纯函数 `classifyCurve(filename, metadata)`，返回目标 `categoryId`。该函数 SHALL NOT 引入 React 或 DOM API。匹配规则如下：

1. 若文件扩展名为 `.asc`（大小写不敏感），SHALL 直接返回 `cat:CE-SDS`，无视 metadata。
2. 否则 SHALL 将该曲线所有 metadata *值*（不含 key 名）拼接为一个 blob，按以下**特异性优先顺序**逐项尝试大小写敏感子串匹配，命中即停并返回对应 `categoryId`：`CE-SDS` → `icIEF` → `CEX` → `SEC` → `Glycan` → `CE`。
3. 每项检项的匹配字面量 SHALL 恰为三种：原始写法、全大写、全小写。即 `CE-SDS`→`{"CE-SDS","ce-sds"}`（原与大写同形）；`icIEF`→`{"icIEF","ICIEF","icief"}`；`CEX`→`{"CEX","cex"}`；`SEC`→`{"SEC","sec"}`；`Glycan`→`{"Glycan","GLYCAN","glycan"}`；`CE`→`{"CE","ce"}`。SHALL NOT 维护额外别名。
4. `CE` 在末位判定，确保已被 `CE-SDS`/`CEX` 截走的曲线不落入 `CE`。
5. 全部不命中时 SHALL 返回 `cat:uncategorized`。

#### Scenario: ASC 格式直接归 CE-SDS
- **WHEN** 调用 `classifyCurve('sample.asc', {})`（metadata 为空）
- **THEN** 返回 `cat:CE-SDS`

#### Scenario: CDF 命中 detectorMethodName
- **WHEN** 调用 `classifyCurve('a.cdf', { detectorMethodName: 'SEC' })`
- **THEN** 返回 `cat:SEC`

#### Scenario: 特异性优先——CE-SDS 优先于 CE
- **WHEN** metadata blob 含子串 `"CE-SDS"`
- **THEN** 返回 `cat:CE-SDS`，而非 `cat:CE`

#### Scenario: 特异性优先——CEX 优先于 CE
- **WHEN** metadata blob 含子串 `"CEX"` 但不含 `CE-SDS`
- **THEN** 返回 `cat:CEX`，而非 `cat:CE`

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

curveStore 初始状态 SHALL 预置 7 个系统分类（6 检项 + 未分类），按词表顺序排列。`curveCategory` 初始为空对象。

#### Scenario: 初始预置系统分类
- **WHEN** 应用首次加载
- **THEN** `categories` 包含 7 条系统分类，`curveCategory` 为空对象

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

uiStore SHALL 新增 `selectedUnstagedIds: string[]` 字段，初始为空数组，SHALL NOT 入 zundo 历史（uiStore 不挂 zundo）。该集合 SHALL 仅记录未叠图区被选中的曲线 id；叠图区曲线 SHALL NOT 进入此集合。

选中交互规则：

- 单击未叠图曲线行空白处 SHALL 选中该曲线并清空其余选中。
- Ctrl/Cmd+点击 SHALL 切换该曲线的选中态（加入或移出集合）。
- Shift+点击 SHALL 范围选中，范围 SHALL 限定在当前文件夹内（跨文件夹范围选 SHALL 无效）。
- 点击文件夹内空白处 SHALL 清空选中。
- 搜索筛选隐藏某选中曲线时，选中 SHALL 保留（按 id 选中，与视图无关），但该不可见曲线 SHALL 不计入批量操作计数。

曲线从 `curves` 删除时 SHALL 同步从 `selectedUnstagedIds` 移除其 id。

#### Scenario: 单击选中并清余
- **WHEN** 已选中 c1，单击 c2 行
- **THEN** `selectedUnstagedIds` 变为 `['c2']`

#### Scenario: Ctrl+点击切换
- **WHEN** `selectedUnstagedIds` 为 `['c1']`，Ctrl+点击 c2
- **THEN** `selectedUnstagedIds` 变为 `['c1','c2']`；再次 Ctrl+点击 c2 则移出 c2

#### Scenario: Shift 范围选限当前文件夹
- **WHEN** 在 `cat:SEC` 文件夹内 Shift+点击 c1 到 c3
- **THEN** 选中 c1、c2、c3（同文件夹内）；若 c4 在另一文件夹则不在范围选中

#### Scenario: 删除曲线同步清选中
- **WHEN** `selectedUnstagedIds` 含 c1，调用 `removeCurve('c1')`
- **THEN** `selectedUnstagedIds` 不再含 c1

#### Scenario: 筛选隐藏时选中保留但不计入批量计数
- **WHEN** `selectedUnstagedIds` 含 c1，搜索筛选隐藏了 c1
- **THEN** c1 仍在 `selectedUnstagedIds`，但"纳入叠图区"按钮显示的 N 不含 c1

### Requirement: 选中后批量操作

当选中集合非空时，未叠图区 SHALL 显示批量操作工具条，提供以下操作，操作完成后 SHALL 清空 `selectedUnstagedIds`：

1. **纳入叠图区 (N)** —— 将选中曲线全部置 `staged`（加入 `visibleCurves`/`stagingOrder` 末尾），随后曲线从其文件夹消失（按"已叠图曲线在文件夹内隐藏"要求）。
2. **右键→移动到分类 ▸** —— 详见 `context-menu` 的"移动到分类子菜单"要求。
3. **整批拖拽** —— 拖动任一选中行 SHALL 携带整批选中曲线，落到目标文件夹标题头时调用 `setCurvesCategory` 批量移动。

#### Scenario: 批量纳入叠图区
- **WHEN** `selectedUnstagedIds` 为 `['c1','c2']`，点击"纳入叠图区 (2)"
- **THEN** c1、c2 进入 `visibleCurves`/`stagingOrder`，`selectedUnstagedIds` 清空，c1/c2 从各自文件夹消失

#### Scenario: 批量拖拽到文件夹
- **WHEN** 选中 c1、c2，拖动到 `cat:user1` 文件夹标题头
- **THEN** `curveCategory.c1/c2` 变为 `cat:user1`，`selectedUnstagedIds` 清空

#### Scenario: 操作完成后清空选中
- **WHEN** 执行任一批量操作（纳入叠图/移动分类/批量拖拽）完成
- **THEN** `selectedUnstagedIds` 变为空数组

### Requirement: 文件夹"纳入全部"按钮

每个文件夹标题头 SHALL 显示"纳入全部 (N)"按钮，N 为该文件夹内未叠图曲线数。点击 SHALL 将该文件夹内所有未叠图曲线（含折叠时隐藏的）置 `staged`。系统保留分类与用户分类 SHALL 一致支持此按钮。

#### Scenario: 点击纳入整个文件夹
- **WHEN** `cat:SEC` 文件夹有 5 条未叠图曲线，点击"纳入全部 (5)"
- **THEN** 5 条曲线全部进入 `visibleCurves`/`stagingOrder`，文件夹内曲线列表清空（均已隐藏）

#### Scenario: 折叠状态下纳入全部
- **WHEN** `cat:SEC` 文件夹处于折叠态，有 3 条隐藏曲线，点击"纳入全部 (3)"
- **THEN** 3 条隐藏曲线同样被纳入叠图区

### Requirement: 未叠图行不显示逐行 checkbox

未叠图区曲线行 SHALL NOT 显示 `visibleCurves` 切换 checkbox（叠图入叠改走统一选中 + "纳入叠图区"）。叠图区曲线行 SHALL 保留逐行 checkbox，用于取消单条叠图。

#### Scenario: 未叠图行无 checkbox
- **WHEN** 渲染未叠图区某文件夹内曲线行
- **THEN** 该行不渲染 checkbox 控件，行点击/选中由统一选中集合处理

#### Scenario: 叠图区行保留 checkbox
- **WHEN** 渲染叠图区曲线行
- **THEN** 该行保留 checkbox，取消勾选即从叠图区移除该曲线

### Requirement: 空文件夹显示

无曲线的文件夹（含系统分类空检项文件夹）SHALL 以折叠态显示并带 `(0)` 计数，SHALL NOT 自动隐藏。用户需通过显式"删除分类"操作移除用户空文件夹；系统分类 SHALL NOT 可删。

#### Scenario: 空检项文件夹显示
- **WHEN** 未导入任何 SEC 文件
- **THEN** `cat:SEC` 文件夹以折叠态显示 `SEC (0)`，不隐藏

#### Scenario: 用户空文件夹显示
- **WHEN** 用户创建 `cat:user1` 但未移入任何曲线
- **THEN** `cat:user1` 显示 `(0)`，需用户右键删除才移除
