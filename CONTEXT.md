# 领域术语

> 补充 PRD 中未明确定义的术语，用于开发沟通。

**交互模式 (Interaction Mode)**：改变用户与图表交互方式的状态，实现为单一 `InteractionMode` 枚举（`src/types/interaction.ts`）：`select | brush | brace | pointLabel | move | zoomGlobal | zoomCurve`，同一时刻仅一个值，全部互斥。其中 brush（框选缩放）/ brace（区间标签放置）/ pointLabel（点标签放置）/ move（手动移动）为操作类模式，zoomGlobal（全局缩放）/ zoomCurve（单曲线缩放）为缩放类模式；「无缩放」对应 `select`。
_Avoid_: 模式、工具模式

**工具栏 (Toolbar)**：顶部栏，仅容纳需在看图表时快速访问的操作：撤销/重做、交互模式、导出、工作区管理。
_Avoid_: 顶栏、菜单栏

**工具箱 (Toolbox)**：右侧面板，容纳配置型功能面板。用户操作时通常不需同时观看图表。
_Avoid_: 右栏、侧栏

**Accordion 面板**：工具箱中可折叠的功能区，一次展开 1-2 个高频面板，折叠其余。
_Avoid_: 折叠面板、手风琴项

**工作区 (Workspace)**：包含所有曲线数据、偏置参数、大括号标注、对齐状态、缩放值的完整快照，可导出为 `.json` 文件跨设备迁移，也可通过 IndexedDB 持久化在浏览器中。
_Avoid_: 项目、工程、Session

**基准线 (Baseline)**：对齐操作的目标参照曲线。对齐时所有其他曲线平移靠拢至基准线对应位置。默认第一条成功解析的曲线为基准线，可右键切换。UI 中以 ★ 标识。
_Avoid_: 参考线、参照线

**归一化 (Normalization)**：将选定曲线的 Y 轴峰值缩放到与基准线峰值一致的操作。实现方式为写入 `curveScales[id]`（两乘数缩放模型），还原归一化 = 清空所有 `curveScales`。
_Avoid_: 标准化、正则化

**曲线缩放 (Curve Scale)**：作用于单条曲线 Y 轴的缩放倍率，存储于 `curveScales[id]`。最终倍率 = `globalScale * curveScales[id]`。缩放的交互入口见「交互模式」中的 zoomGlobal / zoomCurve。
_Avoid_: 单曲线缩放因子、曲线倍率

**区间标签 (Brace)**：在 X 轴方向标注保留时间范围的大括号图形，渲染在 SVG 覆盖层上，随 dataZoom 事件物理粘随。数据结构含 `{ id, type, startX, endX, label, y }`，其中 `y` 为大括号基线的绝对数据 Y 值，与点标签同一参照系。
_Avoid_: 大括号、范围标注、Brace 标注

**点标签 (Point Label)**：在曲线特定 X 位置标注的文本标签，悬浮于最高曲线上方，去除外框仅保留文字。
_Avoid_: 数据点标注、Point 标注

**偏置 (Offset)**：人为施加在曲线上的 X/Y 平移量，用于可视化分离重叠曲线，不改变原始数据。渲染时 `useMemo` + `map` 动态计算偏置后坐标。
_Avoid_: 位移、偏移量

**对齐 (Alignment)**：将非基准曲线平移至与基准线对齐的操作。支持 ROI 最大峰对齐（以最高峰为锚点）和互相关波形对齐（取最大相关系数处偏移量）。对齐计算在 Web Worker 中异步执行。
_Avoid_: 配准、匹配