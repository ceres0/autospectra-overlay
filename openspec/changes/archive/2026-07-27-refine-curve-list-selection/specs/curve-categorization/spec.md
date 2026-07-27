# curve-categorization Specification

## REMOVED Requirements

### Requirement: 未叠图行不显示逐行 checkbox
**Reason**: 被 (C)+(a) 选择模型取代——文件夹行恢复 checkbox 作为入叠 toggle（零键盘多选入叠），取代原"选中再动作"模型。
**Migration**: 见下方 ADDED "未叠图行 checkbox = 入叠 toggle"。

## ADDED Requirements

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

### Requirement: Zone-scoped × 语义

曲线行的 `×` 控件语义 SHALL 按所在 zone 区分：

- **叠图区行 × = 移出**：点击 SHALL 将该曲线移出叠图区（曲线回到其 `curveCategory` 对应的文件夹，数据保留），SHALL NOT 删除曲线数据，SHALL NOT 弹二次确认。叠图区 × SHALL 常驻可见（为主操作），tooltip 为 `"移出叠图区（曲线回到原文件夹，不删除）"`。
- **文件夹行 × = 删除**：点击 SHALL 永久删除该曲线数据，SHALL 弹二次确认（confirm 文案明示曲线名与不可撤销），SHALL 仅 hover 显现（为次/破坏性操作），tooltip 为 `"删除曲线（永久移除，不可撤销）"`。

叠图区行 SHALL NOT 提供单行删除入口（删除已叠图曲线的路径：× 移出 → 文件夹 × 删除，或叠图区头"删除全部"批量删——详见 `overlay-staging`）。文件夹行 SHALL NOT 提供"移出"入口（文件夹曲线本就未叠图）。

#### Scenario: 叠图区 × 移出不删数据

- **WHEN** 用户点击叠图区某曲线行的 ×
- **THEN** 该曲线移出叠图区回到其文件夹，`curves` 中该曲线数据保留，无 confirm 弹窗

#### Scenario: 文件夹 × 删除需二次确认

- **WHEN** 用户点击文件夹内某曲线行的 ×
- **THEN** 弹出 confirm（明示曲线名与不可撤销）；确认后该曲线从 `curves`/`offsets`/`curveCategory` 等永久移除；取消则不删除

#### Scenario: 叠图区 × 常驻、文件夹 × hover

- **WHEN** 渲染叠图区行与文件夹行
- **THEN** 叠图区 × 常驻可见；文件夹 × 仅在行 hover 时显现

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

`selectedCurveId` 高亮（accent/30）与 `selectedUnstagedIds` 高亮（accent/40）SHALL 视觉区分且触发条件不同：前者 plain click 触发（元数据），后者仅 Ctrl/Shift 触发（批量移动）。两套高亮 SHALL NOT 互相暗示（plain click 选中元数据曲线 SHALL NOT 使其进入 `selectedUnstagedIds`，故批量操作 SHALL NOT 作用于仅 plain-click 选中的曲线）。

#### Scenario: plain click 设元数据单选不入批量

- **WHEN** 用户 plain click 文件夹内曲线 c1
- **THEN** `selectedCurveId` = c1（元数据面板显示），`selectedUnstagedIds` 不含 c1

#### Scenario: Ctrl+点击加入批量

- **WHEN** `selectedUnstagedIds` 为 `[]`，Ctrl+点击 c1
- **THEN** `selectedUnstagedIds` = `['c1']`，`selectedCurveId` 不被此操作改变

#### Scenario: 仅 plain-click 选中的曲线不被批量操作作用

- **WHEN** 用户 plain click c1（设 `selectedCurveId`，`selectedUnstagedIds` 仍为 `[]`），随后点击批量条"移动到分类 ▸"
- **THEN** 移动操作 SHALL NOT 作用于 c1（因 c1 不在 `selectedUnstagedIds`）

#### Scenario: Shift 范围选限当前文件夹

- **WHEN** 在 `cat:SEC` 文件夹内 Shift+点击 c1 到 c3
- **THEN** 选中 c1、c2、c3（同文件夹内）；另一文件夹的曲线不在范围选中

### Requirement: 选中后批量操作

当选中集合非空时，未叠图区 SHALL 显示批量操作条，提供以下操作，操作完成后 SHALL 清空 `selectedUnstagedIds`：

1. **移动到分类 ▸ (N)** —— 弹出分类子菜单（列出所有 `categories`，末项"➕ 新建分类…"即建即移），点选分类后调用 `setCurvesCategory` 批量移动。N SHALL 仅计入未被搜索筛选隐藏的选中曲线。
2. **取消** —— 清空 `selectedUnstagedIds`。

批量条 SHALL NOT 包含"纳入叠图区"按钮——入叠由文件夹 checkbox 承担。批量拖拽（拖动任一选中行至目标文件夹标题头）SHALL 调用 `setCurvesCategory` 批量移动并清空选中。

#### Scenario: 批量移动到分类

- **WHEN** `selectedUnstagedIds` 为 `['c1','c2']`，点击"移动到分类 ▸ (2)"并选择 `cat:SEC`
- **THEN** `curveCategory.c1/c2` 变为 `cat:SEC`，`selectedUnstagedIds` 清空

#### Scenario: 批量条不含纳入叠图区

- **WHEN** `selectedUnstagedIds` 非空，批量条渲染
- **THEN** 批量条 SHALL NOT 出现"纳入叠图区"按钮，仅出现"移动到分类 ▸ (N)"与"取消"

#### Scenario: 批量拖拽到文件夹

- **WHEN** 选中 c1、c2，拖动到 `cat:user1` 文件夹标题头
- **THEN** `curveCategory.c1/c2` 变为 `cat:user1`，`selectedUnstagedIds` 清空
