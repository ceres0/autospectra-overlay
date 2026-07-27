# ui-primitives Delta

## ADDED Requirements

### Requirement: Toast 支持 action 按钮

Toast 组件 SHALL 支持可选的 action 按钮（如"撤销"）。`uiStore.showToast` SHALL 接受可选第三参数 `{ label: string; onClick: () => void }`。带 action 的 Toast 超时时间 SHALL 为 8 秒（普通 Toast 保持 3 秒）。点击 action 按钮 SHALL 执行回调并立即关闭 Toast。同一时刻仍仅显示一个 Toast，新 Toast SHALL 顶替旧 Toast。

#### Scenario: 显示带撤销按钮的 Toast

- **WHEN** 调用 `showToast('已删除曲线 "A"', 'info', { label: '撤销', onClick: restore })`
- **THEN** Toast 显示消息与"撤销"按钮，8 秒后自动消失

#### Scenario: 点击 action 执行回调并关闭

- **WHEN** 用户点击 Toast 上的"撤销"按钮
- **THEN** `restore` 回调执行，Toast 立即关闭

#### Scenario: 普通 Toast 超时不变

- **WHEN** 调用 `showToast('导出失败', 'error')`（无 action）
- **THEN** Toast 3 秒后自动消失，不显示 action 按钮

### Requirement: 菜单原语新增 Radix ContextMenu

设计系统 SHALL 新增基于 `@radix-ui/react-context-menu` 的右键菜单原语封装，API 与现有 DropdownMenu 封装（数据驱动的 `MenuItem`/`MenuSubmenu`：label、danger、disabled、onClick、子菜单）保持一致，样式复用相同 Tailwind 设计令牌。曲线列表右键菜单 SHALL 使用该原语；原自写 `ContextMenu.tsx`（fixed 定位 + click-outside 监听）SHALL 移除。

#### Scenario: ContextMenu 与 DropdownMenu 视觉一致

- **WHEN** 分别打开曲线列表右键菜单与工具栏"导出"菜单
- **THEN** 两者菜单项样式（padding、字号、danger 色、圆角、阴影）一致

#### Scenario: 自写 ContextMenu 移除

- **WHEN** 变更完成
- **THEN** `src/components/data/ContextMenu.tsx` 不再存在，代码库中无手写 click-outside/Escape 菜单监听
