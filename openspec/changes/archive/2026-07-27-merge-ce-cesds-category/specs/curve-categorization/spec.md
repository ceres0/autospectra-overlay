# curve-categorization Delta

## MODIFIED Requirements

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