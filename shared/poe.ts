// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { Item } from './schemas/item.ts';

// Power over Ethernet on a switch: what its ports draw, added up from the
// per-port watts, against the budget the switch declares. The device page,
// the report, and the dashboard's gauge all read these.

/** A port's draw is recorded to the tenth of a watt (15.4 W for 802.3af). */
const WATT_TENTHS = 10;

/**
 * A sum of watts to the tenth a port records: added as binary floats,
 * 13.5 + 6.5 + 4.8 + … printed as "56.099999999999994 of 2220 W".
 * Every total of draws goes through here before anything shows it.
 */
export function roundWatts(watts: number): number {
  return Math.round(watts * WATT_TENTHS) / WATT_TENTHS;
}

/** The watts a switch declares it can supply, or 0 when none is recorded. */
export function poeBudgetWatts(details: Readonly<Record<string, unknown>>): number {
  const budget = details['poeBudgetWatts'];
  return typeof budget === 'number' ? budget : 0;
}

/** The watts its ports draw between them; a port without a figure draws none. */
export function poeWattsUsed(details: Readonly<Record<string, unknown>>): number {
  const ports = details['ports'];
  if (!Array.isArray(ports)) {
    return 0;
  }
  let sum = 0;
  for (const port of ports as unknown[]) {
    const watts =
      typeof port === 'object' && port !== null && 'poeWatts' in port ? port.poeWatts : 0;
    sum += typeof watts === 'number' ? watts : 0;
  }
  return roundWatts(sum);
}

/**
 * "45 of 370 W" for a switch (or "45 W drawn" with no budget declared), or
 * null when it has no budget and nothing draws, so the line stays away.
 */
export function poeFigure(item: Pick<Item, 'type' | 'details'>): string | null {
  if (item.type !== 'switch') {
    return null;
  }
  const used = poeWattsUsed(item.details);
  const budget = poeBudgetWatts(item.details);
  if (used === 0 && budget === 0) {
    return null;
  }
  return budget === 0 ? `${String(used)} W drawn` : `${String(used)} of ${String(budget)} W`;
}
