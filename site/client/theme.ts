// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  applyTheme,
  readStoredTheme,
  safeStorage,
  storeTheme,
  type Theme,
  THEMES,
} from '../../src/theme/theme.ts';

// The site's theme button: system → light → dark → system, through the app's
// own theme module (src/theme/theme.ts), so the choice is stored and applied
// exactly as the app stores and applies it — the theme and nothing else.
// The inline boot script (site/theme-boot.ts) applies a stored choice before
// the first paint; this keeps the button and the page in step afterwards.

const LABELS: Readonly<Record<Theme, string>> = {
  system: 'Theme: follow the system. Switch to light',
  light: 'Theme: light. Switch to dark',
  dark: 'Theme: dark. Switch to follow the system',
};

function show(button: HTMLButtonElement, theme: Theme): void {
  button.dataset['state'] = theme;
  button.setAttribute('aria-label', LABELS[theme]);
}

export function startThemeToggle(root: Document = document): void {
  const button = root.querySelector<HTMLButtonElement>('[data-theme-toggle]');
  if (button === null) {
    return;
  }
  let theme = readStoredTheme(safeStorage());
  show(button, theme);
  button.hidden = false;
  button.addEventListener('click', () => {
    theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] ?? 'system';
    storeTheme(safeStorage(), theme);
    applyTheme(root.documentElement, theme);
    show(button, theme);
  });
}
