// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import { Sheet } from './Sheet.tsx';
import styles from './ShortcutsOverlay.module.css';

// The keyboard shortcut overlay: the "?" key or the keyboard button in the
// header opens it, listing the shortcuts that work across the app. Each is a
// real binding wired in AppShell (the command palette, the search box, the
// sidebar toggle), in the editor frame (the side panels), or in the Sheet
// (Escape to close), so the list never promises a key that does nothing.

export interface Shortcut {
  /** The keys to press, shown as separate <kbd> chips. */
  readonly keys: readonly string[];
  readonly label: string;
}

const SHORTCUTS: readonly Shortcut[] = [
  { keys: ['Ctrl / ⌘', 'K'], label: 'Open the command palette' },
  { keys: ['/'], label: 'Jump to the search box' },
  { keys: ['Ctrl / ⌘', 'B'], label: 'Show or hide the sidebar' },
  { keys: ['Ctrl / ⌘', 'H'], label: 'Show or hide the side panels (floor plan and ports)' },
  { keys: ['Ctrl / ⌘', 'Z'], label: 'Undo a reorder in the rack editor' },
  { keys: ['Ctrl / ⌘', 'Shift', 'Z'], label: 'Redo a reorder in the rack editor' },
  { keys: ['Ctrl / ⌘', 'D'], label: 'Duplicate the rack (rack editor)' },
  { keys: ['Ctrl / ⌘', 'C'], label: 'Copy the selected device (rack editor)' },
  { keys: ['Ctrl / ⌘', 'V'], label: 'Paste a copy of the device (rack editor)' },
  { keys: ['Delete'], label: 'Delete the selected device (rack editor)' },
  { keys: ['?'], label: 'Show this list of shortcuts' },
  { keys: ['Esc'], label: 'Close a panel, dialog, or this list' },
];

/** Keys on the left, what they do on the right. */
export function ShortcutList({ shortcuts }: { readonly shortcuts: readonly Shortcut[] }) {
  return (
    <dl className={styles['list']}>
      {shortcuts.map((shortcut) => (
        <div key={shortcut.label} className={styles['row']}>
          <dt className={styles['keys']}>
            {shortcut.keys.map((key, index) => (
              <span key={key} className={styles['key-group']}>
                {index > 0 ? <span className={styles['plus']}>+</span> : null}
                <kbd className={styles['kbd']}>{key}</kbd>
              </span>
            ))}
          </dt>
          <dd className={styles['label']}>{shortcut.label}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ShortcutsOverlay({
  open,
  onClose,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  if (!open) {
    return null;
  }
  return (
    <Sheet title={t('shortcuts_overlay.keyboard_shortcuts')} onClose={onClose}>
      <ShortcutList shortcuts={SHORTCUTS} />
    </Sheet>
  );
}
