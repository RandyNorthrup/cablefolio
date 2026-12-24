// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type KeyboardEvent, useEffect, useRef } from 'react';
import { useMayWrite } from '../auth/session.ts';
import { useDismiss } from '../hooks/use-dismiss.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { useCanDelete } from './ConfirmDelete.tsx';
import { DuplicateButton } from './DuplicateButton.tsx';
import { Icon } from './Icon.tsx';
import styles from './TreeNodeMenu.module.css';
import type { CountableType, DuplicableType } from '../api/hooks.ts';
import type { FlatNode } from './TreeView.tsx';

// A small "⋯" menu on each tree row for the actions worth doing without
// leaving the tree: duplicate a room, rack, or device, and delete any node
// the user may delete. Editing, adding, moving (also drag), and swapping stay
// on the node's own page, where their slide-out forms live. The tree owns
// which row's menu is open, so the row's keyboard shortcut (Shift+F10 or the
// menu key) opens it as well as the button; inside, the arrow keys walk the
// items and Escape hands focus back to the row.

type DeletableType = CountableType | 'drops';

const DELETABLE: Readonly<Record<FlatNode['nodeType'], DeletableType>> = {
  client: 'clients',
  property: 'properties',
  room: 'rooms',
  rack: 'racks',
  item: 'items',
  drop: 'drops',
};

const DUPLICABLE: Partial<Readonly<Record<FlatNode['nodeType'], DuplicableType>>> = {
  room: 'rooms',
  rack: 'racks',
  item: 'items',
};

const MENU_ITEM = '[role="menuitem"]';

/** Whether a key pressed on a tree row asks for its actions menu. */
export function opensRowMenu(event: { key: string; shiftKey: boolean }): boolean {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

interface TreeNodeMenuProps {
  readonly node: FlatNode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Ask the tree to open the delete confirm for this node. */
  readonly onDelete: (node: FlatNode) => void;
}

export function TreeNodeMenu({ node, open, onOpenChange, onDelete }: TreeNodeMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const canDelete = useCanDelete(DELETABLE[node.nodeType]);
  const duplicable = DUPLICABLE[node.nodeType];
  // A field seat copies nothing, so its rows carry no menu.
  const mayWrite = useMayWrite();
  const duplicates =
    duplicable !== undefined &&
    mayWrite({ method: 'POST', path: `/api/${duplicable}/${node.id}/duplicate` });
  useDismiss(open, ref, () => {
    onOpenChange(false);
  });

  // The first item takes focus when the menu opens, however it was opened.
  useEffect(() => {
    if (open) {
      menuRef.current?.querySelector<HTMLElement>(MENU_ITEM)?.focus();
    }
  }, [open]);

  if (!canDelete && !duplicates) {
    return null;
  }

  const closeToRow = () => {
    onOpenChange(false);
    ref.current?.closest<HTMLElement>('[role="treeitem"]')?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The tree's own arrow handling must not also move between rows.
    event.stopPropagation();
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])];
    const active = document.activeElement;
    const at = active instanceof HTMLElement ? items.indexOf(active) : -1;
    switch (event.key) {
      case 'ArrowDown': {
        items[(at + 1) % items.length]?.focus();
        break;
      }
      case 'ArrowUp': {
        items.at(at <= 0 ? -1 : at - 1)?.focus();
        break;
      }
      case 'Home': {
        items[0]?.focus();
        break;
      }
      case 'End': {
        items.at(-1)?.focus();
        break;
      }
      case 'Escape': {
        closeToRow();
        break;
      }
      case 'Tab': {
        onOpenChange(false);
        return;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
  };

  return (
    <div ref={ref} className={styles['menu']}>
      <button
        type="button"
        className={styles['trigger']}
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${node.label}`}
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
        onClick={() => {
          onOpenChange(!open);
        }}
      >
        <Icon name="more" size="1rem" />
      </button>
      {open ? (
        <div
          ref={menuRef}
          className={styles['popover']}
          role="menu"
          aria-label={`Actions for ${node.label}`}
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
        >
          {duplicable === undefined || !duplicates ? null : (
            <DuplicateButton type={duplicable} id={node.id} name={node.label} menuItem />
          )}
          {canDelete ? (
            <button
              type="button"
              role="menuitem"
              className={buttons['danger']}
              onClick={() => {
                onOpenChange(false);
                onDelete(node);
              }}
            >
              <Icon name="trash" />
              <span>{t('confirm_delete.delete')}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
