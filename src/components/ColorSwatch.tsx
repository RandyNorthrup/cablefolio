// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DROP_COLOR_HEX, DROP_COLOR_LABELS, type DropColor } from '../../shared/cable.ts';
import styles from './ColorSwatch.module.css';

// A small square in a link's or a run's chosen color. It reuses the one shared
// color key (shared/cable.ts) rather than a second copy. The swatch is
// graphical — a 3:1 mark, not text — so it carries the color's name as its
// accessible label and is never the only signal: the text beside it names the
// link in full and the color name rides along as a tooltip.

export function ColorSwatch({ color }: { readonly color: DropColor }) {
  return (
    <span
      className={styles['swatch']}
      style={{ backgroundColor: DROP_COLOR_HEX[color] }}
      role="img"
      aria-label={`${DROP_COLOR_LABELS[color]} link`}
      data-tooltip={DROP_COLOR_LABELS[color]}
    />
  );
}
