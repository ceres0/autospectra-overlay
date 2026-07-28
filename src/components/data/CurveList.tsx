import { useState, useCallback, useMemo, useRef } from 'react';
import { ChevronDownIcon, ChevronRightIcon, PlusIcon, XIcon, Trash2Icon } from 'lucide-react';
import { useCurveStore, useUiStore } from '@/store';
import { isSystemCategory, CATEGORY_IDS } from '@/parser/classifyCurve';
import {
  MenuContext,
  MenuDropdown,
  buildMoveToCategorySubmenu,
  type MenuItem,
  type MenuSubmenu,
} from '@/components/ui/Menu';
import ColorPanel from './ColorPanel';

interface CurveListProps {
  visibleCurves: Record<string, boolean>;
  errors: { name: string; error: string }[];
  onToggleVisibility: (id: string) => void;
  onUnstageAll: () => void;
  onClearErrors: () => void;
}

export default function CurveList({
  visibleCurves,
  errors,
  onToggleVisibility,
  onUnstageAll,
  onClearErrors,
}: CurveListProps) {
  const stagingOrder = useCurveStore((s) => s.stagingOrder);
  const setStagingOrder = useCurveStore((s) => s.setStagingOrder);
  const setDisplayName = useCurveStore((s) => s.setDisplayName);
  const setBaseline = useCurveStore((s) => s.setBaseline);
  const baselineId = useCurveStore((s) => s.baselineId);
  const setCurveLineStyle = useCurveStore((s) => s.setCurveLineStyle);
  const curves = useCurveStore((s) => s.curves);
  const categories = useCurveStore((s) => s.categories);
  const curveCategory = useCurveStore((s) => s.curveCategory);
  const createCategory = useCurveStore((s) => s.createCategory);
  const renameCategory = useCurveStore((s) => s.renameCategory);
  const deleteCategory = useCurveStore((s) => s.deleteCategory);
  const setCurveCategory = useCurveStore((s) => s.setCurveCategory);
  const setCurvesCategory = useCurveStore((s) => s.setCurvesCategory);
  const toggleCurveVisibility = useCurveStore((s) => s.toggleCurveVisibility);
  const removeCurves = useCurveStore((s) => s.removeCurves);

  const selectedCurveId = useUiStore((s) => s.selectedCurveId);
  const setSelectedCurveId = useUiStore((s) => s.setSelectedCurveId);
  const lineStyle = useUiStore((s) => s.lineStyle);
  const colorHistory = useUiStore((s) => s.colorHistory);
  const addColorToHistory = useUiStore((s) => s.addColorToHistory);
  const showToast = useUiStore((s) => s.showToast);
  const selectedUnstagedIds = useUiStore((s) => s.selectedUnstagedIds);
  const setSelectedUnstagedIds = useUiStore((s) => s.setSelectedUnstagedIds);
  const toggleUnstagedSelection = useUiStore((s) => s.toggleUnstagedSelection);
  const clearUnstagedSelection = useUiStore((s) => s.clearUnstagedSelection);
  const collapsedCategories = useUiStore((s) => s.collapsedCategories);
  const toggleCategoryCollapse = useUiStore((s) => s.toggleCategoryCollapse);
  const setAllCategoriesCollapse = useUiStore((s) => s.setAllCategoriesCollapse);
  const searchPreCollapse = useUiStore((s) => s.searchPreCollapse);
  const setSearchPreCollapse = useUiStore((s) => s.setSearchPreCollapse);

  const [filterText, setFilterText] = useState('');
  const [panelCurveId, setPanelCurveId] = useState<string | null>(null);
  const [panelTriggerRect, setPanelTriggerRect] = useState<DOMRect | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [folderEditValue, setFolderEditValue] = useState('');
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  // Inline new-category input. pendingBatch: curves to move into the new
  // category right after creation (from "移动到分类 → 新建分类…").
  const [creatingFolder, setCreatingFolder] = useState<{
    pendingBatch: string[] | null;
  } | null>(null);
  const [createValue, setCreateValue] = useState('');

  // Anchor for Shift range-select within a folder (id + ordered list).
  const rangeAnchorRef = useRef<{ folderId: string; index: number } | null>(null);

  const filterLower = filterText.toLowerCase();
  const searching = filterLower.length > 0;

  const matchesFilter = useCallback(
    (id: string) => {
      if (!searching) return true;
      const c = curves[id];
      const name = (c?.displayName || c?.name || '').toLowerCase();
      return name.includes(filterLower);
    },
    [curves, filterLower, searching],
  );

  const folderNameMatches = useCallback(
    (name: string) => searching && name.toLowerCase().includes(filterLower),
    [searching, filterLower],
  );

  const allCurveIds = useMemo(() => Object.keys(curves), [curves]);
  const allCurveIdSet = useMemo(() => new Set(allCurveIds), [allCurveIds]);

  // Staging zone: order from stagingOrder, filtered by search.
  const stagingIds = useMemo(
    () => stagingOrder.filter((id) => allCurveIdSet.has(id) && matchesFilter(id)),
    [stagingOrder, allCurveIdSet, matchesFilter],
  );

  // Group unstaged curves (not in visibleCurves) by categoryId.
  const unstagedByFolder = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const cat of categories) map[cat.id] = [];
    for (const id of allCurveIds) {
      if (visibleCurves[id]) continue; // staged curves hidden from folders
      const catId = curveCategory[id] ?? CATEGORY_IDS.UNCATEGORIZED;
      if (!map[catId]) map[catId] = []; // user category may have been deleted but mapping stale
      map[catId].push(id);
    }
    return map;
  }, [allCurveIds, categories, curveCategory, visibleCurves]);

  // Apply search filter to each folder's rows; folder-name match shows all rows.
  const folderFiltered: Record<string, { ids: string[]; hasMatch: boolean }> = useMemo(() => {
    const out: Record<string, { ids: string[]; hasMatch: boolean }> = {};
    for (const cat of categories) {
      const all = unstagedByFolder[cat.id] ?? [];
      if (folderNameMatches(cat.name)) {
        out[cat.id] = { ids: all, hasMatch: true };
      } else {
        const ids = all.filter(matchesFilter);
        out[cat.id] = { ids, hasMatch: ids.length > 0 };
      }
    }
    return out;
  }, [categories, unstagedByFolder, matchesFilter, folderNameMatches]);

  // Snapshot collapse state when entering search; restore on exit.
  const handleFilterChange = useCallback(
    (val: string) => {
      const wasSearching = filterText.trim().length > 0;
      const willSearch = val.trim().length > 0;
      setFilterText(val);
      if (!wasSearching && willSearch) {
        // entering search: snapshot current collapse, expand folders with matches
        setSearchPreCollapse({ ...collapsedCategories });
        const lower = val.trim().toLowerCase();
        const next: Record<string, boolean> = {};
        for (const cat of categories) {
          const nameHit = cat.name.toLowerCase().includes(lower);
          const ids = (unstagedByFolder[cat.id] ?? []).filter((id) => {
            const c = curves[id];
            return (c?.displayName || c?.name || '').toLowerCase().includes(lower);
          });
          next[cat.id] = !(nameHit || ids.length > 0); // collapse folders with no match
        }
        setAllCategoriesCollapse(next);
      } else if (wasSearching && !willSearch) {
        // leaving search: restore snapshot
        if (searchPreCollapse) setAllCategoriesCollapse(searchPreCollapse);
        setSearchPreCollapse(null);
      }
    },
    [
      filterText, categories, unstagedByFolder, curves,
      collapsedCategories, searchPreCollapse,
      setSearchPreCollapse, setAllCategoriesCollapse,
    ],
  );

  const isFolderCollapsed = useCallback(
    (catId: string) => {
      if (searching) {
        // search overrides: collapsed when no match
        return !folderFiltered[catId]?.hasMatch;
      }
      return !!collapsedCategories[catId];
    },
    [searching, folderFiltered, collapsedCategories],
  );

  // --- Delete with Toast undo (no confirm anywhere) ---
  // Undo unifies on zundo: the Toast "撤销" button calls temporal.undo(),
  // the same channel as Ctrl+Z. Deletion is recorded in zundo history via
  // the tracked set in removeCurves, so undo replays the pre-delete state.
  const deleteWithUndo = useCallback(
    (ids: string[], message: string) => {
      removeCurves(ids);
      // Spec: deleted curves must leave the batch-selection set (lives in
      // uiStore, so curveStore can't reach it — clean up here).
      const removed = new Set(ids);
      setSelectedUnstagedIds(selectedUnstagedIds.filter((id) => !removed.has(id)));
      showToast(message, 'info', {
        label: '撤销',
        onClick: () => useCurveStore.temporal.getState().undo(),
      });
    },
    [removeCurves, showToast, selectedUnstagedIds, setSelectedUnstagedIds],
  );

  // --- Staging drag-reorder (within staging zone) + staged drag-out payload ---
  const handleStagingDragStart = useCallback((e: React.DragEvent, id: string) => {
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.setData('application/x-staging', '1');
    e.dataTransfer.setData('application/x-staged', id);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleStagingDrop = useCallback(
    (e: React.DragEvent, targetId: string) => {
      e.preventDefault();
      setDragOverId(null);
      if (!e.dataTransfer.getData('application/x-staging')) return;
      const draggedId = e.dataTransfer.getData('text/plain');
      if (!draggedId || draggedId === targetId) return;
      if (!stagingOrder.includes(draggedId) || !stagingOrder.includes(targetId)) return;
      const newOrder = [...stagingOrder];
      const fromIdx = newOrder.indexOf(draggedId);
      const toIdx = newOrder.indexOf(targetId);
      newOrder.splice(fromIdx, 1);
      newOrder.splice(toIdx, 0, draggedId);
      setStagingOrder(newOrder);
    },
    [stagingOrder, setStagingOrder],
  );

  // --- Unstaged row click: plain = metadata single-select; Ctrl/Shift =
  // batch select (only for "移动到分类" + batch drag). Staging is handled by
  // the row's checkbox, NOT by this click handler, so selection and staging
  // never cross. ---
  const handleUnstagedRowClick = useCallback(
    (e: React.MouseEvent, id: string, folderId: string, folderIds: string[]) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'BUTTON') return;
      const idx = folderIds.indexOf(id);
      if (e.shiftKey && rangeAnchorRef.current && rangeAnchorRef.current.folderId === folderId) {
        const anchorIdx = rangeAnchorRef.current.index;
        const [from, to] = anchorIdx < idx ? [anchorIdx, idx] : [idx, anchorIdx];
        const range = folderIds.slice(from, to + 1);
        setSelectedUnstagedIds(range);
      } else if (e.ctrlKey || e.metaKey) {
        toggleUnstagedSelection(id);
        rangeAnchorRef.current = { folderId, index: idx };
      } else {
        // plain click: metadata single-select (original intuition). Does NOT
        // populate selectedUnstagedIds, so batch ops won't act on it.
        if (selectedCurveId === id) setSelectedCurveId(null);
        else setSelectedCurveId(id);
      }
    },
    [setSelectedUnstagedIds, toggleUnstagedSelection, selectedCurveId, setSelectedCurveId],
  );

  // --- Unstaged batch drag: carry the dragged row's id; on drop decide batch ---
  const handleUnstagedDragStart = useCallback(
    (e: React.DragEvent, id: string) => {
      // If the dragged row is part of the current selection, carry the batch;
      // otherwise select just this row.
      const batch = selectedUnstagedIds.includes(id)
        ? selectedUnstagedIds
        : [id];
      e.dataTransfer.setData('application/x-unstaged-batch', JSON.stringify(batch));
      e.dataTransfer.setData('text/plain', id);
      e.dataTransfer.effectAllowed = 'move';
    },
    [selectedUnstagedIds],
  );

  const handleFolderDragOver = useCallback((e: React.DragEvent, folderId: string) => {
    const types = e.dataTransfer.types;
    if (!types.includes('application/x-unstaged-batch') && !types.includes('application/x-staged'))
      return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverFolderId(folderId);
  }, []);

  const handleFolderDrop = useCallback(
    (e: React.DragEvent, folderId: string) => {
      e.preventDefault();
      setDragOverFolderId(null);
      // Staged curve dragged back to a folder: unstage, and move category if
      // the target folder differs from the curve's current category.
      const stagedId = e.dataTransfer.getData('application/x-staged');
      if (stagedId) {
        toggleCurveVisibility(stagedId);
        const currentCat = curveCategory[stagedId] ?? CATEGORY_IDS.UNCATEGORIZED;
        if (currentCat !== folderId) setCurveCategory(stagedId, folderId);
        return;
      }
      const raw = e.dataTransfer.getData('application/x-unstaged-batch');
      if (!raw) return;
      let batch: string[];
      try {
        batch = JSON.parse(raw);
      } catch {
        return;
      }
      if (batch.length === 0) return;
      setCurvesCategory(batch, folderId);
      clearUnstagedSelection();
    },
    [toggleCurveVisibility, curveCategory, setCurveCategory, setCurvesCategory, clearUnstagedSelection],
  );

  // --- Alias editing (double-click row) ---
  const handleRowDoubleClick = useCallback((id: string) => {
    const curve = curves[id];
    setEditingId(id);
    setEditValue(curve.displayName || curve.name);
  }, [curves]);

  const handleAliasConfirm = useCallback(
    (id: string) => {
      if (!editingId) return;
      const trimmed = editValue.trim();
      setEditingId(null);
      if (trimmed && trimmed !== curves[id].name) {
        setDisplayName(id, trimmed);
      } else if (!trimmed) {
        setDisplayName(id, '');
      }
    },
    [editValue, curves, setDisplayName, editingId],
  );

  // --- Folder rename (double-click header, user categories only) ---
  const handleFolderHeaderDoubleClick = useCallback(
    (categoryId: string) => {
      if (isSystemCategory(categoryId)) return;
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      setEditingFolderId(categoryId);
      setFolderEditValue(cat.name);
    },
    [categories],
  );

  const handleFolderRenameConfirm = useCallback(() => {
    if (!editingFolderId) return;
    const trimmed = folderEditValue.trim();
    if (trimmed) renameCategory(editingFolderId, trimmed);
    setEditingFolderId(null);
  }, [editingFolderId, folderEditValue, renameCategory]);

  // Guard against Enter-confirm + unmount-blur double-firing (createCategory
  // is not idempotent — a second fire would create a duplicate category).
  const createConfirmedRef = useRef(false);

  // --- Inline category creation ---
  const startCreateFolder = useCallback((pendingBatch: string[] | null) => {
    createConfirmedRef.current = false;
    setCreateValue('');
    setCreatingFolder({ pendingBatch });
  }, []);

  const handleCreateConfirm = useCallback(() => {
    if (!creatingFolder) return;
    if (createConfirmedRef.current) return;
    createConfirmedRef.current = true;
    const trimmed = createValue.trim();
    const batch = creatingFolder.pendingBatch;
    setCreatingFolder(null);
    if (!trimmed) return; // empty name = cancel creation
    const newId = createCategory(trimmed);
    if (batch && batch.length > 0) {
      setCurvesCategory(batch, newId);
      clearUnstagedSelection();
    }
  }, [creatingFolder, createValue, createCategory, setCurvesCategory, clearUnstagedSelection]);

  // --- Stage whole folder ---
  const stageFolder = useCallback(
    (folderId: string) => {
      const ids = (unstagedByFolder[folderId] ?? []).filter((id) => !visibleCurves[id]);
      for (const id of ids) toggleCurveVisibility(id);
    },
    [unstagedByFolder, visibleCurves, toggleCurveVisibility],
  );

  const getDisplayName = (id: string): string => {
    const c = curves[id];
    return c?.displayName || c?.name || c?.metadata?.fileName || '';
  };

  // --- Context menu content builders (Radix, computed per row/folder) ---
  const curveMenuFor = useCallback(
    (curveId: string): { items: MenuItem[]; submenus: MenuSubmenu[] } => {
      const isBaseline = curveId === baselineId;
      const batch = selectedUnstagedIds.includes(curveId) ? selectedUnstagedIds : [curveId];
      const items: MenuItem[] = [
        {
          key: 'baseline',
          label: isBaseline ? '★ 已是基准线' : '设为对齐基准线',
          disabled: isBaseline || !visibleCurves[curveId],
          onClick: () => setBaseline(curveId),
        },
        {
          key: 'delete',
          label: '删除曲线',
          danger: true,
          onClick: () => deleteWithUndo([curveId], `已删除曲线"${getDisplayName(curveId)}"`),
        },
      ];
      const submenus: MenuSubmenu[] = [
        buildMoveToCategorySubmenu(
          categories,
          (catId) => {
            if (batch.length > 1 && batch.every((id) => selectedUnstagedIds.includes(id))) {
              setCurvesCategory(batch, catId);
              clearUnstagedSelection();
            } else {
              setCurveCategory(curveId, catId);
            }
          },
          () => startCreateFolder(batch),
        ),
      ];
      return { items, submenus };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [
      baselineId, visibleCurves, selectedUnstagedIds, categories,
      setBaseline, setCurvesCategory, setCurveCategory, clearUnstagedSelection,
      deleteWithUndo, startCreateFolder, curves,
    ],
  );

  const folderMenuFor = useCallback(
    (categoryId: string): { items: MenuItem[]; submenus: MenuSubmenu[] } => {
      const cat = categories.find((c) => c.id === categoryId);
      const isSys = isSystemCategory(categoryId);
      const items: MenuItem[] = [];
      if (!isSys) {
        items.push(
          {
            key: 'new',
            label: '新建分类文件夹',
            onClick: () => startCreateFolder(null),
          },
          {
            key: 'rename',
            label: '重命名',
            onClick: () => handleFolderHeaderDoubleClick(categoryId),
          },
          {
            key: 'delete',
            label: '删除分类',
            danger: true,
            onClick: () => {
              const count = (unstagedByFolder[categoryId] ?? []).length;
              const msg = `该分类下的 ${count} 条曲线将移至"未分类"，不会被删除。确认删除分类"${cat?.name ?? ''}"？`;
              if (window.confirm(msg)) deleteCategory(categoryId);
            },
          },
        );
      }
      items.push({
        key: 'toggle',
        label: isFolderCollapsed(categoryId) ? '展开' : '折叠',
        onClick: () => toggleCategoryCollapse(categoryId),
      });
      return { items, submenus: [] };
    },
    [
      categories, unstagedByFolder, deleteCategory, isFolderCollapsed,
      toggleCategoryCollapse, startCreateFolder, handleFolderHeaderDoubleClick,
    ],
  );

  // --- Render a single curve row (used by staging + folder) ---
  const renderCurveRow = (
    id: string,
    zone: 'staging' | 'folder',
    folderId: string,
    folderIds: string[],
  ) => {
    const curve = curves[id];
    if (!curve) return null;
    const isVisible = !!visibleCurves[id];
    const isBatchSel = zone === 'folder' && selectedUnstagedIds.includes(id);
    const isSel = id === selectedCurveId;
    // Selection visuals: batch = solid block + ring; single (metadata) =
    // left accent bar + faint background. Batch wins when both apply.
    const highlightClass = isBatchSel
      ? 'bg-accent-subtle ring-1 ring-accent'
      : isSel
        ? 'bg-accent-subtle/50'
        : '';
    const highlightStyle =
      !isBatchSel && isSel ? { boxShadow: 'inset 2px 0 0 var(--color-accent)' } : undefined;

    const menu = curveMenuFor(id);

    return (
      <MenuContext key={id} items={menu.items} submenus={menu.submenus}>
        <div
          role="treeitem"
          aria-selected={isSel}
          className={`flex items-center gap-2 px-2 py-1.5 hover:bg-surface-hover rounded-md text-sm group cursor-pointer ${highlightClass} ${
            dragOverId === id ? 'border-t-2 border-accent' : ''
          }`}
          style={highlightStyle}
          draggable
          onDragStart={
            zone === 'staging'
              ? (e) => handleStagingDragStart(e, id)
              : (e) => handleUnstagedDragStart(e, id)
          }
          onDragOver={zone === 'staging' ? (e) => { e.preventDefault(); setDragOverId(id); } : undefined}
          onDragLeave={zone === 'staging' ? () => setDragOverId(null) : undefined}
          onDrop={zone === 'staging' ? (e) => handleStagingDrop(e, id) : undefined}
          onClick={
            zone === 'staging'
              ? (e) => {
                  const target = e.target as HTMLElement;
                  if (target.tagName === 'INPUT' || target.tagName === 'BUTTON') return;
                  if (selectedCurveId === id) setSelectedCurveId(null);
                  else setSelectedCurveId(id);
                }
              : (e) => handleUnstagedRowClick(e, id, folderId, folderIds)
          }
        >
          {zone === 'staging' && (
            <span className="text-line-strong text-xs cursor-grab flex-shrink-0">⋮⋮</span>
          )}
          {zone === 'folder' && (
            <input
              type="checkbox"
              checked={isVisible}
              onChange={(e) => {
                e.stopPropagation();
                onToggleVisibility(id);
              }}
              onClick={(e) => e.stopPropagation()}
              className="w-3.5 h-3.5 rounded-md border-line-strong text-accent focus:ring-accent flex-shrink-0"
              title={isVisible ? '已在叠图区' : '勾选纳入叠图区'}
            />
          )}
          {(() => {
            const color = curve.lineStyle?.color ?? lineStyle.color;
            return (
              <span
                className="relative w-3 h-3 rounded-full flex-shrink-0 cursor-pointer border border-line-strong"
                style={{ backgroundColor: color }}
                onClick={(e) => {
                  e.stopPropagation();
                  setPanelTriggerRect((e.target as HTMLElement).getBoundingClientRect());
                  setPanelCurveId(id);
                }}
                title="点击修改颜色（覆盖全局）"
              />
            );
          })()}
          {editingId === id ? (
            <input
              type="text"
              value={editValue}
              maxLength={80}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAliasConfirm(id);
                if (e.key === 'Escape') setEditingId(null);
              }}
              onBlur={() => handleAliasConfirm(id)}
              className="flex-1 text-xs px-1 py-0 border border-accent rounded-md outline-none"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span
              className="text-ink truncate flex-1"
              onDoubleClick={() => handleRowDoubleClick(id)}
              title="双击编辑显示名称"
            >
              {getDisplayName(id)}
            </span>
          )}
          {zone === 'staging' ? (
            // Staging X = 移出 (unstage): curve returns to its folder, data
            // preserved. Always-visible primary unstage affordance.
            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleVisibility(id);
              }}
              className="text-ink-faint hover:text-ink flex-shrink-0 transition-colors"
              title="移出叠图区（曲线回到原文件夹，不删除）"
            >
              <XIcon className="w-3.5 h-3.5" />
            </button>
          ) : (
            // Folder Trash2 = 删除. No confirm — deletion is undoable via the
            // Toast action. Hover-only (secondary, destructive).
            <button
              onClick={(e) => {
                e.stopPropagation();
                deleteWithUndo([id], `已删除曲线"${getDisplayName(id)}"`);
              }}
              className="text-line-strong hover:text-danger flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity"
              title="删除曲线（可撤销）"
            >
              <Trash2Icon className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </MenuContext>
    );
  };

  // --- Render a folder header + its rows ---
  const renderFolder = (cat: { id: string; name: string }) => {
    const data = folderFiltered[cat.id] ?? { ids: [], hasMatch: false };
    const allIds = unstagedByFolder[cat.id] ?? [];
    const collapsed = isFolderCollapsed(cat.id);
    const greyed = searching && !data.hasMatch;
    const total = allIds.length;
    const menu = folderMenuFor(cat.id);

    return (
      <div
        key={cat.id}
        className={`px-2 ${greyed ? 'opacity-40' : ''} ${dragOverFolderId === cat.id ? 'ring-1 ring-accent rounded-md' : ''}`}
        onDragOver={(e) => handleFolderDragOver(e, cat.id)}
        onDragLeave={() => setDragOverFolderId(null)}
        onDrop={(e) => handleFolderDrop(e, cat.id)}
      >
        <MenuContext items={menu.items} submenus={menu.submenus}>
          <div
            role="treeitem"
            aria-expanded={!collapsed}
            className="flex items-center gap-1 mb-0.5 mt-1 group/header select-none"
            onDoubleClick={() => handleFolderHeaderDoubleClick(cat.id)}
          >
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggleCategoryCollapse(cat.id);
              }}
              className="text-line-strong hover:text-ink flex-shrink-0"
              title={collapsed ? '展开' : '折叠'}
            >
              {collapsed ? (
                <ChevronRightIcon className="w-3.5 h-3.5" />
              ) : (
                <ChevronDownIcon className="w-3.5 h-3.5" />
              )}
            </button>
            {editingFolderId === cat.id ? (
              <input
                type="text"
                value={folderEditValue}
                maxLength={80}
                onChange={(e) => setFolderEditValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleFolderRenameConfirm();
                  if (e.key === 'Escape') setEditingFolderId(null);
                }}
                onBlur={handleFolderRenameConfirm}
                className="flex-1 text-xs px-1 py-0 border border-accent rounded-md outline-none"
                autoFocus
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span className="text-xs font-medium text-ink-muted flex-1 truncate">
                {cat.name} ({total})
              </span>
            )}
            {total > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  stageFolder(cat.id);
                }}
                className="text-xs text-accent hover:text-accent-ink px-1 py-0.5 opacity-0 group-hover/header:opacity-100 transition-opacity"
                title="将该文件夹全部曲线纳入叠图区"
              >
                纳入全部 ({total})
              </button>
            )}
          </div>
        </MenuContext>
        {!collapsed && (
          <div
            role="group"
            onClick={(e) => {
              // click on folder empty area clears selection
              if (e.target === e.currentTarget) clearUnstagedSelection();
            }}
          >
            {data.ids.length === 0 && !searching ? (
              <div className="text-xs text-line-strong py-1 text-center">拖拽曲线到此处</div>
            ) : (
              data.ids.map((id) => renderCurveRow(id, 'folder', cat.id, data.ids))
            )}
          </div>
        )}
      </div>
    );
  };

  const hasCurves = allCurveIds.length > 0;
  // Single source for the "visible, existing, filter-matching" batch subset.
  const filteredBatch = useMemo(
    () =>
      selectedUnstagedIds.filter(
        (id) => !visibleCurves[id] && allCurveIdSet.has(id) && matchesFilter(id),
      ),
    [selectedUnstagedIds, visibleCurves, allCurveIdSet, matchesFilter],
  );
  const selectedCount = filteredBatch.length;
  const unstagedCount = useMemo(
    () => allCurveIds.reduce((n, id) => (visibleCurves[id] ? n : n + 1), 0),
    [allCurveIds, visibleCurves],
  );

  // Batch bar "移动到分类 ▸" submenu (Radix DropdownMenu).
  const batchMoveSubmenu = buildMoveToCategorySubmenu(
    categories,
    (catId) => {
      setCurvesCategory(filteredBatch, catId);
      clearUnstagedSelection();
    },
    () => startCreateFolder(filteredBatch),
  );

  return (
    <div className="flex-1 overflow-y-auto flex flex-col">
      {errors.length > 0 && (
        <div className="p-2">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-danger">解析错误</span>
            <button onClick={onClearErrors} className="text-xs text-ink-faint hover:text-danger">
              清除
            </button>
          </div>
          {errors.map((err, i) => (
            <div key={i} className="text-xs text-danger bg-danger-subtle rounded-md px-2 py-1 mb-1">
              {err.name}: {err.error}
            </div>
          ))}
        </div>
      )}

      {!hasCurves && errors.length === 0 ? (
        <div className="p-4 text-center text-sm text-ink-faint">尚未加载曲线数据</div>
      ) : null}

      {hasCurves && (
        <>
          {/* Search filter */}
          <div className="px-2 pt-2">
            <input
              type="text"
              placeholder="搜索曲线或分类..."
              value={filterText}
              onChange={(e) => handleFilterChange(e.target.value)}
              className="w-full px-2 py-1 text-xs border border-line-strong rounded-md focus:outline-none focus:border-accent"
            />
          </div>

          {/* Staging zone */}
          <div className="px-2 pt-2">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-ink-muted">
                叠图区 ({stagingIds.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => {
                    if (stagingIds.length === 0) return;
                    onUnstageAll();
                  }}
                  disabled={stagingIds.length === 0}
                  className="text-xs text-accent hover:text-accent-ink px-1 py-0.5 disabled:text-line-strong disabled:cursor-not-allowed"
                  title="将所有叠图曲线移出叠图区（回到各自文件夹，不删除）"
                >
                  全部移出
                </button>
              </div>
            </div>
            {stagingIds.length === 0 ? (
              <div className="text-xs text-line-strong py-2 text-center">
                勾选下方曲线添加到叠图区
              </div>
            ) : (
              stagingIds.map((id) => renderCurveRow(id, 'staging', '', []))
            )}
          </div>

          {/* Divider */}
          {stagingIds.length > 0 && (
            <div className="border-t border-line mx-2 my-1" />
          )}

          {/* Unstaged zone: folder grouping */}
          <div className="px-2 pb-2 flex-1">
            <div className="flex items-center justify-between mb-1 mt-1">
              <span className="text-xs font-medium text-ink-faint">
                未叠图数据区 ({unstagedCount})
              </span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => startCreateFolder(null)}
                  className="text-xs text-accent hover:text-accent-ink px-1 py-0.5 flex items-center gap-0.5"
                  title="新建分类文件夹"
                >
                  <PlusIcon className="w-3 h-3" /> 新建分类
                </button>
                <span className="text-xs text-line-strong">|</span>
                <button
                  onClick={() => {
                    if (unstagedCount === 0) return;
                    const ids = allCurveIds.filter((id) => !visibleCurves[id]);
                    deleteWithUndo(ids, `已删除 ${ids.length} 条未叠图曲线`);
                  }}
                  disabled={unstagedCount === 0}
                  className="text-xs text-danger hover:text-danger-ink px-1 py-0.5 disabled:text-line-strong disabled:cursor-not-allowed"
                  title="删除所有未叠图曲线（可通过撤销恢复；叠图区曲线不受影响）"
                >
                  删除全部
                </button>
              </div>
            </div>

            {/* Batch action bar — move-to-category only (staging is via
                folder checkboxes, so no "纳入叠图区" here) */}
            {selectedCount > 0 && (
              <div className="flex items-center gap-1 mb-1 p-1 bg-accent-subtle rounded-md">
                <span className="text-xs text-ink-muted">已选 {selectedCount} 条</span>
                <div className="flex-1" />
                <MenuDropdown
                  items={[]}
                  submenus={[batchMoveSubmenu]}
                  trigger={
                    <button
                      className="text-xs text-accent hover:text-accent-ink px-1 py-0.5"
                      title="将选中曲线移动到分类"
                    >
                      移动到分类 ▸ ({selectedCount})
                    </button>
                  }
                />
                <button
                  onClick={() => clearUnstagedSelection()}
                  className="text-xs text-ink-faint hover:text-ink px-1 py-0.5"
                  title="取消选择"
                >
                  取消
                </button>
              </div>
            )}

            <div role="tree">
              {categories.map((cat) => renderFolder(cat))}

              {/* Inline new-category input */}
              {creatingFolder && (
                <div className="px-2">
                  <input
                    type="text"
                    value={createValue}
                    maxLength={80}
                    placeholder="新分类名称"
                    onChange={(e) => setCreateValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateConfirm();
                      if (e.key === 'Escape') setCreatingFolder(null);
                    }}
                    onBlur={handleCreateConfirm}
                    className="w-full text-xs px-1 py-0.5 border border-accent rounded-md outline-none mt-1"
                    autoFocus
                  />
                </div>
              )}
            </div>
          </div>

          {/* No search results */}
          {searching &&
            stagingIds.length === 0 &&
            categories.every((c) => !(folderFiltered[c.id]?.hasMatch)) && (
              <div className="px-4 py-2 text-center text-xs text-ink-faint">无匹配结果</div>
            )}
        </>
      )}

      {panelCurveId && panelTriggerRect && (
        <ColorPanel
          color={curves[panelCurveId]?.lineStyle?.color ?? lineStyle.color}
          colorHistory={colorHistory}
          triggerRect={panelTriggerRect}
          onChange={(c) => setCurveLineStyle(panelCurveId, { color: c })}
          onConfirm={(c) => {
            setCurveLineStyle(panelCurveId, { color: c });
            addColorToHistory(c);
          }}
          onClose={() => setPanelCurveId(null)}
        />
      )}
    </div>
  );
}
