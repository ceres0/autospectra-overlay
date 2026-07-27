import type { ReactNode } from 'react';
import * as RadixContextMenu from '@radix-ui/react-context-menu';
import * as RadixDropdownMenu from '@radix-ui/react-dropdown-menu';
import type { CategoryEntry } from '@/parser/classifyCurve';

export interface MenuItem {
  key: string;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}

export interface MenuSubmenu {
  key: string;
  label: string;
  items: MenuItem[];
}

const itemClass = (item: MenuItem) =>
  `w-full text-left px-3 py-1.5 text-xs outline-none cursor-pointer select-none ${
    item.danger
      ? 'text-danger data-[highlighted]:bg-danger-subtle'
      : 'text-ink data-[highlighted]:bg-surface-hover'
  } data-[disabled]:text-line-strong data-[disabled]:cursor-not-allowed`;

const contentClass =
  'bg-surface-raised border border-line rounded-lg shadow-overlay z-50 min-w-[140px] py-1';
const subContentClass = `${contentClass} min-w-[150px] max-h-[280px] overflow-y-auto`;

function renderItem(item: MenuItem, Item: typeof RadixContextMenu.Item) {
  return (
    <Item
      key={item.key}
      disabled={item.disabled}
      onSelect={() => {
        if (item.disabled) return;
        item.onClick();
      }}
      className={itemClass(item)}
    >
      {item.label}
    </Item>
  );
}

function renderSubmenu(
  sub: MenuSubmenu,
  Sub: typeof RadixContextMenu.Sub,
  SubTrigger: typeof RadixContextMenu.SubTrigger,
  Portal: typeof RadixContextMenu.Portal,
  SubContent: typeof RadixContextMenu.SubContent,
  Item: typeof RadixContextMenu.Item,
) {
  return (
    <Sub key={sub.key}>
      <SubTrigger className="w-full text-left px-3 py-1.5 text-xs text-ink outline-none cursor-pointer select-none data-[highlighted]:bg-surface-hover data-[state=open]:bg-surface-hover flex items-center justify-between">
        <span>{sub.label}</span>
        <span className="text-line-strong">▸</span>
      </SubTrigger>
      <Portal>
        <SubContent className={subContentClass} sideOffset={2}>
          {sub.items.map((item) => renderItem(item, Item))}
        </SubContent>
      </Portal>
    </Sub>
  );
}

interface MenuListProps {
  items: MenuItem[];
  submenus?: MenuSubmenu[];
}

/**
 * Context menu primitive backed by Radix ContextMenu: keyboard navigation,
 * collision flip, ARIA menu semantics and focus management out of the box.
 * Data-driven API (MenuItem/MenuSubmenu) is shared with MenuDropdown.
 */
export function MenuContext({ items, submenus, children }: MenuListProps & { children: ReactNode }) {
  return (
    <RadixContextMenu.Root>
      <RadixContextMenu.Trigger asChild>{children}</RadixContextMenu.Trigger>
      <RadixContextMenu.Portal>
        <RadixContextMenu.Content className={contentClass}>
          {items.map((item) => renderItem(item, RadixContextMenu.Item))}
          {submenus?.map((sub) =>
            renderSubmenu(
              sub,
              RadixContextMenu.Sub,
              RadixContextMenu.SubTrigger,
              RadixContextMenu.Portal,
              RadixContextMenu.SubContent,
              RadixContextMenu.Item,
            ),
          )}
        </RadixContextMenu.Content>
      </RadixContextMenu.Portal>
    </RadixContextMenu.Root>
  );
}

/**
 * Dropdown variant of the same data-driven menu, for non-right-click
 * triggers (e.g. the batch action bar). `trigger` is the anchor element.
 */
export function MenuDropdown({
  items,
  submenus,
  trigger,
  open,
  onOpenChange,
}: MenuListProps & {
  trigger: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <RadixDropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <RadixDropdownMenu.Trigger asChild>{trigger}</RadixDropdownMenu.Trigger>
      <RadixDropdownMenu.Portal>
        <RadixDropdownMenu.Content className={contentClass} align="start" sideOffset={4}>
          {items.map((item) => renderItem(item, RadixDropdownMenu.Item))}
          {submenus?.map((sub) =>
            renderSubmenu(
              sub,
              RadixDropdownMenu.Sub,
              RadixDropdownMenu.SubTrigger,
              RadixDropdownMenu.Portal,
              RadixDropdownMenu.SubContent,
              RadixDropdownMenu.Item,
            ),
          )}
        </RadixDropdownMenu.Content>
      </RadixDropdownMenu.Portal>
    </RadixDropdownMenu.Root>
  );
}

/**
 * Build the "移动到分类" submenu from current categories. The trailing
 * "➕ 新建分类…" entry invokes onCreate, which opens the inline folder-name
 * input in the curve list (no window.prompt).
 */
export function buildMoveToCategorySubmenu(
  categories: CategoryEntry[],
  onMove: (categoryId: string) => void,
  onCreate: () => void,
): MenuSubmenu {
  const items: MenuItem[] = categories.map((c) => ({
    key: c.id,
    label: c.name,
    onClick: () => onMove(c.id),
  }));
  items.push({
    key: '__new__',
    label: '➕ 新建分类…',
    onClick: onCreate,
  });
  return { key: '__move_to_category__', label: '移动到分类 ▸', items };
}
