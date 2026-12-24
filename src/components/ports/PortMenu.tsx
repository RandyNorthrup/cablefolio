// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type KeyboardEvent, useEffect, useRef } from 'react';
import { useDismiss } from '../../hooks/use-dismiss.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import { Icon } from '../Icon.tsx';
import styles from '../TreeNodeMenu.module.css';

// A port's context menu on the ports page: Connect opens the Link sheet for the
// port, Edit link the link's details, and Disconnect the Unlink
// confirm for what holds it. It opens where the pointer was (or beside the port
// for the keyboard) and behaves as the tree row's menu does: the first item
// takes focus, the arrow keys walk the items, Escape hands focus back to the
// port.

export interface MenuPoint {
  readonly x: number;
  readonly y: number;
}

interface PortMenuProps {
  readonly port: number;
  readonly at: MenuPoint;
  /** Whether the port (or a side of it) can take a link. */
  readonly canConnect: boolean;
  /** Whether one link holds the port, whose details can be edited here. */
  readonly canEdit: boolean;
  /** Whether something holds the port that can be unlinked. */
  readonly canDisconnect: boolean;
  readonly onConnect: () => void;
  readonly onEdit: () => void;
  readonly onDisconnect: () => void;
  readonly onClose: () => void;
}

const MENU_ITEM = '[role="menuitem"]';

export function PortMenu({
  port,
  at,
  canConnect,
  canEdit,
  canDisconnect,
  onConnect,
  onEdit,
  onDisconnect,
  onClose,
}: PortMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, ref, onClose);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(MENU_ITEM)?.focus();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])];
    const active = document.activeElement;
    const current = active instanceof HTMLElement ? items.indexOf(active) : -1;
    switch (event.key) {
      case 'ArrowDown': {
        items[(current + 1) % items.length]?.focus();
        break;
      }
      case 'ArrowUp': {
        items.at(current <= 0 ? -1 : current - 1)?.focus();
        break;
      }
      case 'Escape': {
        onClose();
        break;
      }
      case 'Tab': {
        onClose();
        return;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
  };
  return (
    <div
      ref={ref}
      className={styles['popover']}
      style={{ position: 'fixed', left: at.x, top: at.y }}
      role="menu"
      aria-label={`Port ${String(port)} actions`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {canConnect ? (
        <button type="button" role="menuitem" className={buttons['secondary']} onClick={onConnect}>
          <Icon name="link" />
          <span>{t('port_menu.connect')}</span>
        </button>
      ) : null}
      {canEdit ? (
        <button type="button" role="menuitem" className={buttons['secondary']} onClick={onEdit}>
          <Icon name="pencil" />
          <span>{t('port_menu.edit_link')}</span>
        </button>
      ) : null}
      {canDisconnect ? (
        <button type="button" role="menuitem" className={buttons['danger']} onClick={onDisconnect}>
          <Icon name="x" />
          <span>{t('item_power.disconnect')}</span>
        </button>
      ) : null}
      {canConnect || canDisconnect ? null : (
        <button type="button" role="menuitem" className={buttons['secondary']} disabled>
          {t('port_menu.nothing_to_connect_or_disconnect')}
        </button>
      )}
    </div>
  );
}
