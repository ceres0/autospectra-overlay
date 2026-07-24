## Context

当前解析器架构为函数式单入口 `parseFileContent(filename, content)`，通过 `isEmpowerV2` 分支路由到 ARW V2 解析器，其余走通用文本检测管道 (`detectFormat` → `parseDataRows`)。没有注册表模式，仅支持 ARW/TXT/CSV 文本格式。

ASC 是 Beckman 32 Karat 软件导出的纯文本格式，包含 tab 分隔的头部元数据和单列串联的多通道数据。CDF 是 NASA Common Data Format 二进制格式（AIA/ANDI 色谱标准），需要二进制解析库。

约束：项目纯前端离线运行，`parser/` 模块禁引 React/DOM，所有新依赖必须兼容浏览器环境。

## Goals / Non-Goals

**Goals:**
- 支持 `.asc` 和 `.cdf` 扩展名文件的拖拽上传和 Tauri 文件选择
- 解析 ASC 文件头部元数据，仅提取 AU 通道色谱数据
- 解析 CDF 文件，提取 `ordinate_values` 色谱信号和元数据
- 扩展 `parseFileContent` 签名以支持 `ArrayBuffer` 参数
- 保持现有 ARW/TXT/CSV 解析逻辑完全不变

**Non-Goals:**
- 不提取 ASC 的非 AU 通道（KV、μA、PSI）
- 不解析 CDF 峰数据（peak_retention_time/height/area）为结构化数据——仅作为元数据保留
- 不重构解析器为注册表模式
- 不支持 ASC 的 V2/V3 之外的版本变体

## Decisions

### 1. 解析器架构：混合方案（入口路由 + 独立文件）

**选择**: 保持 `parseFileContent` 为单一入口，根据扩展名路由到 `parseAsc()` / `parseCdf()`，解析逻辑各自独立文件。

**备选**:
- 注册表模式：改动大，当前仅 5 种格式，过度设计
- 全部内联到 `parseFile.ts`：文件已 291 行，继续膨胀不可维护

**理由**: 最小改动，独立文件便于测试，符合项目 `parser/` 模块的纯函数风格。

### 2. `parseFileContent` 签名扩展

**选择**: `parseFileContent(filename: string, content: string | ArrayBuffer): ParsedFile`

**备选**:
- 重载函数 `parseFileContent(filename, content: string)` + `parseFileContent(filename, content: ArrayBuffer)`
- 新建 `parseBinaryFile` 独立入口

**理由**: 联合类型最简洁，调用侧无需类型断言。二进制文件仅 CDF 一种，但签名预留了扩展性。

### 3. CDF 解析库选择

**选择**: `cdflib` npm 包

**备选**:
- `spacepy`：Python 包，需要后端，违反零服务器原则
- NASA C CDF Library 编译为 WASM：性能好但集成复杂，12KB 文件不需要
- 手写 CDF 解析器：CDF 格式复杂（支持压缩、稀疏数组、多变量类型），手写不可靠

**理由**: `cdflib` 是唯一成熟的纯 JS CDF 解析库，完全在浏览器中运行，无原生依赖。

### 4. ASC 数据读取策略

**选择**: 在 `FileUpload` 调用侧按扩展名选择 `readAsText` 或 `readAsArrayBuffer`

**理由**: ASC 是文本格式，`readAsText` 即可。CDF 是二进制格式，需要 `readAsArrayBuffer`。在调用侧分支比在 `parseFileContent` 内部做第二次读取更高效。

### 5. Tauri 二进制文件读取

**选择**: `OpenFileResult.content` 类型改为 `string | Uint8Array`，Tauri 路径下 `.cdf` 文件用 `readFile`（`@tauri-apps/plugin-fs`）替代 `readTextFile`

**备选**: 保持 `string` 类型，用 `readTextFile` 读二进制文件再转 ArrayBuffer——不可靠，二进制文件编码转换会损坏数据。

## Risks / Trade-offs

- **[Risk] `cdflib` 兼容性**: 某些 CDF 变体（如压缩/稀疏存储）可能不被 `cdflib` 支持 → **Mitigation**: 当前 LabChip 导出的 CDF 文件小（~12KB），变量简单，已验证兼容
- **[Risk] 包体积增加**: `cdflib` 约 200KB → **Mitigation**: 项目中 CDF 解析为低频路径，可按需动态 import（`import('cdflib')`），不阻塞首屏
- **[Risk] ASC 通道数变化**: 不同批次 ASC 文件通道数可能不是 4 → **Mitigation**: 解析时读取 `Maxchannels` 头部字段，动态提取 AU 通道（第 1 通道），不硬编码为 4
- **[Trade-off] 仅保留 AU 通道**: 丢弃 KV/μA/PSI 数据 → 用户明确要求仅 AU 通道参与叠图，其他通道无分析需求