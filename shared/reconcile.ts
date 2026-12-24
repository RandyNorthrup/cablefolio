// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ipFamily, ipToNumber, macHexDigits, serialKey } from './network.ts';
import type { ImportRow } from './schemas/import.ts';
import type { Item } from './schemas/item.ts';

// Export reconciliation: single source of truth shared between the Worker's
// room device importer (worker/routes/import.ts) and the browser mapping
// preview (src/pages/ImportPage.tsx) so added, changed, unchanged, and missing
// counts mean one thing everywhere.

/** Prefix written on import_rows.detail for installed devices absent from a reconciled export. */
export const MISSING_DETAIL_PREFIX = 'Missing from ';

/** Maximum missing device names shown inline in the ImportPage reconcile preview. */
export const RECONCILE_PREVIEW_NAMES = 5;

/** The device facts an export compares against what is recorded. */
export const RECONCILE_ITEM_FACTS = [
  'name',
  'make',
  'model',
  'serial',
  'ipAddress',
  'macAddress',
  'firmware',
] as const;
export type ReconcileItemFact = (typeof RECONCILE_ITEM_FACTS)[number];

const BY_NAME = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Format the queue-row detail text for a device absent from a reconciled export. */
export function missingRowDetail(sourceLabel: string, asOf: string): string {
  return `${MISSING_DETAIL_PREFIX}${sourceLabel} export (as of ${asOf})`;
}

/** True when a proposed-change row represents a device absent from a reconciled export. */
export function isMissingRowDetail(detail: string): boolean {
  return detail.startsWith(MISSING_DETAIL_PREFIX);
}

/**
 * Compare one device fact from an export against the stored value: MACs by hex
 * digits, serials trimmed and case-folded, IPs by canonical family and value
 * when readable, and all other fields trimmed.
 */
export function sameItemFact(key: ReconcileItemFact, stored: string, given: string): boolean {
  if (key === 'macAddress') {
    return macHexDigits(stored) === macHexDigits(given);
  }
  if (key === 'serial') {
    return serialKey(stored) === serialKey(given);
  }
  if (key === 'ipAddress') {
    const storedFamily = ipFamily(stored);
    const givenFamily = ipFamily(given);
    if (storedFamily !== null && givenFamily !== null) {
      return storedFamily === givenFamily && ipToNumber(stored) === ipToNumber(given);
    }
  }
  return stored.trim() === given.trim();
}

/** True when a device carries a MAC or serial that an export can match reliably. */
export function hasDeviceIdentity(
  item: Pick<Item, 'macAddress' | 'extraMacs' | 'serial'>,
): boolean {
  if (macHexDigits(item.macAddress) !== '' || serialKey(item.serial) !== '') {
    return true;
  }
  return item.extraMacs.some((entry) => macHexDigits(entry.mac) !== '');
}

/**
 * Installed devices at the property carrying a MAC or serial that did not match
 * any row in the export. Passive or unidentified items (no MAC and no serial)
 * are excluded so reconciliation never flags gear an export cannot identify.
 */
export function missingFromExport(
  existingItems: readonly Item[],
  matchedIds: ReadonlySet<string>,
): Item[] {
  return existingItems
    .filter(
      (item) => item.status === 'installed' && hasDeviceIdentity(item) && !matchedIds.has(item.id),
    )
    .toSorted((a, b) => BY_NAME.compare(a.name, b.name));
}

export interface ReconcileSummary {
  readonly added: number;
  readonly changed: number;
  readonly unchanged: number;
  readonly missing: number;
  readonly withoutIdentity: number;
  readonly missingNames: readonly string[];
}

/** Preview added, changed, unchanged, and missing counts before posting a reconcile batch. */
export function summarizeReconcile(
  rows: readonly Pick<ImportRow, ReconcileItemFact | 'extraMacs'>[],
  existingItems: readonly Item[],
): ReconcileSummary {
  const byMac = new Map<string, Item>();
  const bySerial = new Map<string, Item>();
  for (const item of existingItems) {
    for (const raw of [item.macAddress, ...item.extraMacs.map((entry) => entry.mac)]) {
      const mac = macHexDigits(raw);
      if (mac !== '' && !byMac.has(mac)) {
        byMac.set(mac, item);
      }
    }
    const serial = serialKey(item.serial);
    if (serial !== '' && !bySerial.has(serial)) {
      bySerial.set(serial, item);
    }
  }

  const seenNewMacs = new Set<string>();
  const seenNewSerials = new Set<string>();
  const matchedIds = new Set<string>();
  let added = 0;
  let changed = 0;
  let unchanged = 0;

  for (const row of rows) {
    const rowMacs = [row.macAddress, ...(row.extraMacs ?? []).map((entry) => entry.mac)]
      .map((raw) => macHexDigits(raw))
      .filter((mac) => mac !== '');
    const rowSerial = serialKey(row.serial);

    let match: Item | undefined;
    for (const mac of rowMacs) {
      match = byMac.get(mac);
      if (match !== undefined) {
        break;
      }
    }
    if (match === undefined && rowSerial !== '') {
      match = bySerial.get(rowSerial);
    }

    if (match !== undefined) {
      matchedIds.add(match.id);
      const differs = RECONCILE_ITEM_FACTS.some((key) => {
        const given = row[key].trim();
        return given !== '' && !sameItemFact(key, match[key], given);
      });
      if (differs) {
        changed += 1;
      } else {
        unchanged += 1;
      }
      continue;
    }

    // Intra-file duplicates repeat an added row rather than adding a second device.
    const repeatsNew =
      rowMacs.some((mac) => seenNewMacs.has(mac)) ||
      (rowSerial !== '' && seenNewSerials.has(rowSerial));
    if (repeatsNew) {
      unchanged += 1;
      continue;
    }
    for (const mac of rowMacs) {
      seenNewMacs.add(mac);
    }
    if (rowSerial !== '') {
      seenNewSerials.add(rowSerial);
    }
    added += 1;
  }

  const missingItems = missingFromExport(existingItems, matchedIds);
  const withoutIdentity = existingItems.filter(
    (item) => item.status === 'installed' && !hasDeviceIdentity(item),
  ).length;

  return {
    added,
    changed,
    unchanged,
    missing: missingItems.length,
    withoutIdentity,
    missingNames: missingItems.map((item) => item.name),
  };
}
