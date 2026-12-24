// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createContext, useContext } from 'react';

function nothingToOpen(): void {
  // Outside the shell there is no overlay to open.
}

/**
 * Opens the keyboard-shortcut overlay, which the shell owns (it also opens on
 * "?"). The Settings page's Help group offers it. Outside the shell it does
 * nothing.
 */
export const ShortcutsContext = createContext<() => void>(nothingToOpen);

export function useOpenShortcuts(): () => void {
  return useContext(ShortcutsContext);
}
