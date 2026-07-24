## 1. 依赖安装与平台适配

- [x] 1.1 安装 `netcdfjs` npm 包（AIA/ANDI CDF 底层使用 NetCDF 3.6 格式）
- [x] 1.2 扩展 `platform.ts` 的 `OpenFileResult` 接口：`content` 类型改为 `string | Uint8Array`
- [x] 1.3 扩展 `platform.ts` 的 `openFiles`：Tauri 路径下 `.cdf` 文件用 `readFile`（`@tauri-apps/plugin-fs`）替代 `readTextFile`，返回 `Uint8Array`
- [x] 1.4 扩展 `platform.ts` 的 `openFiles`：Web 路径下 `.cdf` 文件用 `readAsArrayBuffer` 替代 `readAsText`

## 2. ASC 解析器

- [x] 2.1 创建 `src/parser/parseAsc.ts`：实现 `parseAsc(filename: string, content: string): ParsedFile`
- [x] 2.2 实现 ASC 头部解析：读取 tab 分隔的键值对，提取 `Sample ID`、`Maxchannels`、`Sampling Rate`、`X Axis Title`、`Y Axis Title`、`X Axis Multiplier`、`Y Axis Multiplier` 等字段
- [x] 2.3 实现 ASC 数据提取：读取 `Maxchannels`，按通道数拆分单列串联数据，仅提取第 1 通道（AU）
- [x] 2.4 实现 X 轴生成：`index * X_Axis_Multiplier`
- [x] 2.5 实现 Y 值缩放：`rawValue * Y_Axis_Multiplier`
- [x] 2.6 实现曲线命名：`{Sample ID} - {通道名}`
- [x] 2.7 实现异常处理：数据行数不能被通道数整除、缺少 `Maxchannels`、非数字数据行 → 抛出 `ParseError`
- [x] 2.8 创建 `src/parser/__tests__/parseAsc.test.ts`：使用 `raw_data/asc/` 下 3 个真实文件编写单元测试，覆盖头部解析、通道提取、X/Y 轴生成、异常路径

## 3. CDF 解析器

- [x] 3.1 创建 `src/parser/parseCdf.ts`：实现 `parseCdf(filename: string, buffer: ArrayBuffer): ParsedFile`
- [x] 3.2 实现 CDF 解析：使用 `netcdfjs` 解析 `ArrayBuffer`，提取 `ordinate_values` 变量作为 Y 数据
- [x] 3.3 实现 X 轴生成：`index * actual_sampling_interval`
- [x] 3.4 实现曲线命名：使用 `sample_name` 全局属性
- [x] 3.5 实现元数据提取：提取全局属性和标量变量存入 `CurveData.metadata`
- [x] 3.6 实现峰数据保留：将 `peak_retention_time`、`peak_height`、`peak_area`、`peak_name` 序列化为 JSON 字符串存入元数据
- [x] 3.7 实现异常处理：缺少 `ordinate_values`、缺少 `actual_sampling_interval`、`netcdfjs` 解析失败 → 抛出 `ParseError`
- [x] 3.8 创建 `src/parser/__tests__/parseCdf.test.ts`：使用 `raw_data/cdf/` 下 3 个真实文件编写单元测试

## 4. 解析器入口集成

- [x] 4.1 修改 `parseFileContent` 签名：`(filename: string, content: string | ArrayBuffer): ParsedFile`
- [x] 4.2 在 `parseFileContent` 中增加扩展名路由：`.asc` → `parseAsc`，`.cdf` → `parseCdf`
- [x] 4.3 更新 `src/parser/index.ts`：导出 `parseAsc`、`parseCdf`
- [x] 4.4 更新 `src/components/data/FileUpload.tsx`：`SUPPORTED_EXTENSIONS` 添加 `.asc`、`.cdf`，`accept` 属性添加对应扩展名
- [x] 4.5 更新 `FileUpload.tsx` 的 `processFiles`：根据扩展名选择 `readAsText` 或 `readAsArrayBuffer` 读取文件
- [x] 4.6 更新 `FileUpload.tsx` 的 `handleClick`（Tauri 路径）：filters 添加 `asc`、`cdf` 扩展名
- [x] 4.7 更新不支持格式错误提示文案：加入 `.asc`、`.cdf`

## 5. 验证

- [x] 5.1 运行 `npx tsc --noEmit` 确保类型检查通过
- [x] 5.2 运行 `npx vitest` 确保所有单元测试通过（1 个预存失败：empower_raw2407.arw 路径不匹配，与本变更无关）
- [x] 5.3 运行 `npm run build` 确保 Web 构建成功
- [x] 5.4 手动验证：拖入 ASC 文件，确认 AU 通道曲线正确显示
- [x] 5.5 手动验证：拖入 CDF 文件，确认色谱信号曲线正确显示