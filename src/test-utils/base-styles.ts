// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { onTestFinished } from 'vitest';
import baseCss from '../styles/base.css?raw';

/** Puts the app's base rules in the page for one test, so that what they hide is hidden. */
export function applyBaseStyles(): void {
  const style = document.createElement('style');
  style.textContent = baseCss;
  document.head.append(style);
  onTestFinished(() => {
    style.remove();
  });
}
