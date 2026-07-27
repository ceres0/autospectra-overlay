# context-menu Specification

## Purpose
曲线列表右键上下文菜单。支持设为基准线和删除曲线操作，点击外部或按 Escape 关闭。
## Requirements
### Requirement: 右键菜单触发

系统 SHALL 在曲线列表项上支持右键点击（contextmenu 事件），弹出上下文菜单。菜单 SHALL 基于 `@radix-ui/react-context-menu` 实现，具备键盘导航（方向键、Enter、Escape）、边界碰撞翻转与 ARIA menu 语义。菜单 SHALL 包含以下选项：

- 设为对齐基准线
- 删除曲线（SHALL NOT 弹确认对话框，删除后按 `curve-deletion` 的 Toast 撤销要求处理）
- 移动到分类 ▸（子菜单，列出所有分类，末项为"➕ 新建分类…"，点击触发树内内联输入而非 `window.prompt`）

#### Scenario: 右键弹出菜单

- **WHEN** 用户在曲线列表项上点击鼠标右键
- **THEN** 系统在鼠标位置弹出上下文菜单，显示"设为对齐基准线"、"删除曲线"和"移动到分类 ▸"选项

#### Scenario: 键盘操作菜单

- **WHEN** 菜单打开后用户按方向键移动并按 Enter 选择
- **THEN** 焦点在菜单项间正确移动，选中项回调执行，菜单关闭

#### Scenario: 菜单边界翻转

- **WHEN** 用户在接近窗口右缘或底缘的曲线行上右键
- **THEN** 菜单/子菜单自动翻转方向，完整显示在视口内

#### Scenario: 设为基准线

- **WHEN** 用户在上下文菜单中点击"设为对齐基准线"
- **THEN** 该曲线被设为当前基准线，store 中 `baselineId` 更新为该曲线 ID，菜单关闭

#### Scenario: 删除曲线无确认

- **WHEN** 用户在上下文菜单中点击"删除曲线"
- **THEN** 该曲线立即从 `curves`、`offsets`、`visibleCurves`、`stagingOrder` 与 `curveCategory` 中移除（无 confirm），弹出含"撤销"按钮的 Toast，菜单关闭

#### Scenario: 移动到分类

- **WHEN** 用户在"移动到分类 ▸"子菜单中点选某分类
- **THEN** 调用 `setCurveCategory`（单选时）或 `setCurvesCategory`（多选时）将选中曲线移入该分类，`selectedUnstagedIds` 清空，菜单关闭

#### Scenario: 移动到分类子菜单末项新建分类即建即移

- **WHEN** 用户在"移动到分类 ▸"子菜单点击末项"➕ 新建分类…"
- **THEN** 未叠图区出现内联命名输入框（非 `window.prompt`），用户输入名称确认后调用 `createCategory` 建立新分类，并立即将选中曲线 `setCurvesCategory` 移入该新分类，`selectedUnstagedIds` 清空

#### Scenario: 点击其他区域关闭菜单

- **WHEN** 上下文菜单打开后，用户点击菜单外的任何区域
- **THEN** 上下文菜单关闭

#### Scenario: 当前已是基准线的曲线

- **WHEN** 用户在已是基准线的曲线项上右键
- **THEN** "设为对齐基准线"选项显示为禁用状态或带有 ★ 标识

### Requirement: 文件夹标题头右键菜单

系统 SHALL 在未叠图区文件夹标题头上支持右键，弹出文件夹上下文菜单，实现基于 `@radix-ui/react-context-menu`。对用户分类 SHALL 提供以下选项：新建分类文件夹、重命名、删除分类、折叠/展开。对系统分类（6 检项 + 未分类）SHALL 仅提供折叠/展开选项，SHALL NOT 提供重命名/删除。新建分类 SHALL 触发树内内联输入框，SHALL NOT 使用 `window.prompt`。

#### Scenario: 用户分类文件夹标题右键

- **WHEN** 用户在用户分类文件夹标题头右键
- **THEN** 弹出菜单含"新建分类文件夹""重命名""删除分类""折叠/展开"

#### Scenario: 系统分类文件夹标题右键

- **WHEN** 用户在系统分类文件夹标题头右键
- **THEN** 弹出菜单仅含"折叠/展开"，不含重命名/删除

#### Scenario: 新建分类走内联输入

- **WHEN** 用户在文件夹右键菜单点击"新建分类文件夹"
- **THEN** 分类列表中出现内联命名输入框（非 `window.prompt`），输入名称确认后调用 `createCategory`

#### Scenario: 重命名文件夹

- **WHEN** 用户在文件夹标题头右键选"重命名"，输入新名确认
- **THEN** 调用 `renameCategory` 更新该分类名称（系统分类此操作为 no-op）

#### Scenario: 删除文件夹带二次确认

- **WHEN** 用户在用户文件夹标题头右键选"删除分类"
- **THEN** 弹出 confirm 对话框，文案明示"该分类下的 N 条曲线将移至'未分类'，不会被删除"；确认后调用 `deleteCategory`，曲线落回未分类，曲线数据保留

