// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useState } from 'react';
import { EDITOR_PANELS_SHORTCUT_KEY, EDITOR_PANELS_STORAGE_KEY } from '../constants.ts';
import { isEditableTarget, modalOpen } from '../keyboard.ts';
import { safeStorage } from '../theme/theme.ts';

// Whether an editor page shows its side panels (the palette and the inspector)
// beside the canvas. Ctrl/Cmd+H hides them so the drawing has the whole width,
// and the choice is remembered per device exactly as the tree sidebar's is —
// one key, one value, shown unless hidden before.

const PANELS_HIDDEN = 'hidden';

function readPanelsShown(): boolean {
  return safeStorage()?.getItem(EDITOR_PANELS_STORAGE_KEY) !== PANELS_HIDDEN;
}

function storePanelsShown(shown: boolean): void {
  const storage = safeStorage();
  if (shown) {
    storage?.removeItem(EDITOR_PANELS_STORAGE_KEY);
  } else {
    storage?.setItem(EDITOR_PANELS_STORAGE_KEY, PANELS_HIDDEN);
  }
}

/**
 * The remembered "show the side panels" choice and the way to flip it. The
 * Ctrl/Cmd+H binding is only wired when `bind` is true: a page with no side
 * panel must not swallow the chord and appear to do nothing.
 */
export function useEditorPanels(bind: boolean): readonly [boolean, () => void] {
  const [shown, setShown] = useState(readPanelsShown);
  const toggle = useCallback(() => {
    setShown((previous) => {
      storePanelsShown(!previous);
      return !previous;
    });
  }, []);
  useEffect(() => {
    if (!bind) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const withCommand = (event.ctrlKey || event.metaKey) && !event.altKey;
      if (
        withCommand &&
        event.key.toLowerCase() === EDITOR_PANELS_SHORTCUT_KEY &&
        !isEditableTarget(event.target) &&
        !modalOpen()
      ) {
        event.preventDefault();
        toggle();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [bind, toggle]);
  return [shown, toggle];
}
