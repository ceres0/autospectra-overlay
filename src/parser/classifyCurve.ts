/**
 * 检项自动分类器（纯函数，禁引 React/DOM）。
 *
 * 在曲线 metadata 全字段值中做大小写敏感子串检索，命中 5 检项词表之一即归入；
 * ASC 格式无视 metadata 直接 CE\CE-SDS；命中不到落"未分类"。
 * CE 与 CE-SDS 已合并为一个分类（id `cat:CE-SDS`，名称 `CE\CE-SDS`）。
 * 详见 openspec/specs/curve-categorization/spec.md。
 */

export interface CategoryEntry {
  id: string;
  name: string;
}

/** 系统分类稳定 id（多次导入/多文件落到同一文件夹实例）。 */
export const CATEGORY_IDS = {
  CE_SDS: 'cat:CE-SDS',
  ICIEF: 'cat:icIEF',
  CEX: 'cat:CEX',
  SEC: 'cat:SEC',
  GLYCAN: 'cat:Glycan',
  UNCATEGORIZED: 'cat:uncategorized',
} as const;

/**
 * 系统分类预置列表，按词表顺序。
 * CE 与 CE-SDS 已合并为 `CE\CE-SDS`（id `cat:CE-SDS`）。
 */
export const SYSTEM_CATEGORIES: readonly CategoryEntry[] = [
  { id: CATEGORY_IDS.CE_SDS, name: 'CE\\CE-SDS' },
  { id: CATEGORY_IDS.ICIEF, name: 'icIEF' },
  { id: CATEGORY_IDS.CEX, name: 'CEX' },
  { id: CATEGORY_IDS.SEC, name: 'SEC' },
  { id: CATEGORY_IDS.GLYCAN, name: 'Glycan' },
  { id: CATEGORY_IDS.UNCATEGORIZED, name: '未分类' },
];

/** 系统分类 id 集合，用于判定是否可重命名/删除。 */
export const SYSTEM_CATEGORY_IDS: ReadonlySet<string> = new Set(
  SYSTEM_CATEGORIES.map((c) => c.id),
);

/** 判断某 categoryId 是否为系统保留分类。 */
export function isSystemCategory(id: string): boolean {
  return SYSTEM_CATEGORY_IDS.has(id);
}

/**
 * 特异性优先匹配顺序：icIEF → CEX → SEC → Glycan → CE\CE-SDS（最后判）。
 * CEX 在合并条目之前，确保 CE 子串不误吞 CEX。
 * 合并条目同时包含 CE-SDS 和 CE 的字面量（各三种写法）。
 */
const MATCH_ORDER: ReadonlyArray<{ id: string; literals: string[] }> = [
  { id: CATEGORY_IDS.ICIEF, literals: ['icIEF', 'ICIEF', 'icief'] },
  { id: CATEGORY_IDS.CEX, literals: ['CEX', 'cex'] },
  { id: CATEGORY_IDS.SEC, literals: ['SEC', 'sec'] },
  { id: CATEGORY_IDS.GLYCAN, literals: ['Glycan', 'GLYCAN', 'glycan'] },
  // CE 与 CE-SDS 合并：CEX 已在前面截走，剩下的 CE/CE-SDS 都归入同一分类。
  { id: CATEGORY_IDS.CE_SDS, literals: ['CE-SDS', 'CE', 'ce-sds', 'ce'] },
];

/**
 * 为某条曲线计算其归属的 categoryId。
 *
 * @param filename 原始文件名（用于 ASC 扩展名 fast-path）
 * @param metadata 曲线 metadata（来自 parser）；undefined/空时按无命中处理
 * @returns 系统分类 id（稳定常量，非用户分类）
 */
export function classifyCurve(
  filename: string,
  metadata?: Record<string, string>,
): string {
  // ASC 格式 fast-path：直接归 CE\CE-SDS，无视 metadata。
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (ext === 'asc') {
    return CATEGORY_IDS.CE_SDS;
  }

  // 拼接所有 metadata value（不含 key 名）为 blob。
  const blob =
    metadata != null
      ? Object.values(metadata).filter((v) => typeof v === 'string').join('\u0000')
      : '';

  if (blob.length === 0) {
    return CATEGORY_IDS.UNCATEGORIZED;
  }

  // 按特异性优先逐项大小写敏感子串匹配，命中即停。
  for (const { id, literals } of MATCH_ORDER) {
    for (const lit of literals) {
      if (blob.includes(lit)) {
        return id;
      }
    }
  }

  return CATEGORY_IDS.UNCATEGORIZED;
}
