# Delta: scale-slider

## MODIFIED Requirements

### Requirement: 两个独立缩放按钮

工具栏 SHALL 提供两个按钮：「全局缩放」和「单曲线缩放」。二者 SHALL 互斥：系统通过单一 `InteractionMode` 枚举管理交互模式，点击「全局缩放」将 `interactionMode` 设为 `'zoomGlobal'`，点击「单曲线缩放」设为 `'zoomCurve'`，激活其中一个 SHALL 替换另一个及其他所有交互模式。再次点击已激活的按钮 SHALL 退出回 `'select'`。按 Esc 键 SHALL 取消选中曲线（`selectedCurveId` 设为 null）但不退出缩放模式。

#### Scenario: 激活全局缩放

- **WHEN** 用户点击「全局缩放」按钮
- **THEN** `interactionMode` 设为 `'zoomGlobal'`，滚轮调节 `globalScale`

#### Scenario: 切换互斥

- **WHEN** 用户已激活「全局缩放」，再点击「单曲线缩放」
- **THEN** `interactionMode` 从 `'zoomGlobal'` 替换为 `'zoomCurve'`，两种缩放模式 SHALL NOT 同时激活

#### Scenario: Esc 取消选中

- **WHEN** 用户在任一缩放模式下按下 Esc 键
- **THEN** `selectedCurveId` 设为 null，但缩放模式保持激活
