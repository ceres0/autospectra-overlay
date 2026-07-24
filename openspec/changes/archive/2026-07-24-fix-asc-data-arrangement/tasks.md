## 1. 修复数据索引

- [x] 1.1 修改 `src/parser/parseAsc.ts` 第 97 行：`lineIdx = i * header.maxChannels` → `lineIdx = i`（块串联布局，ch0 数据在 lines 0..pointsPerChannel-1）

## 2. 修复 X 轴公式

- [x] 2.1 在 `AscHeader` 接口和 `parseAscHeader` 中解析 `Sampling Rate` 头部字段：取第一个 tab 分隔值 `parseFloat()`，缺省 1.0
- [x] 2.2 修改 `parseAsc.ts` X 轴公式：`x = i * header.xAxisMultiplier` → `x = (i / header.samplingRate) * header.xAxisMultiplier`
- [x] 2.3 将采样率数值存入 `metadata.samplingRate`（保持原始字符串）

## 3. 更新单元测试

- [x] 3.1 更新 `parseAsc.test.ts` 中 X 轴断言：第 1 点 X 应为 0.008333（非 0.016667），最后点 X 应为 ~35.0（非 70.0）
- [x] 3.2 新增数据连续性测试：验证 AU 通道 4201 点 Y 值连续无跳变（无跨通道值跳变）
- [x] 3.3 更新 Y 值断言确认第一个值为 48e-6（不变，仅验证连续性）

## 4. 验证

- [x] 4.1 运行 `npx tsc --noEmit` 确保类型检查通过
- [x] 4.2 运行 `npx vitest run src/parser/__tests__/parseAsc.test.ts` 确保 ASC 测试通过
- [x] 4.3 运行 `npx vitest run` 确保所有单元测试无回归（1 个预存失败：empower_raw2407.arw 路径，与本变更无关）
- [x] 4.4 运行 `npm run build` 确保构建成功