// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { Change } from './schemas/history.ts';

// What one numbered port has carried over time, read off the device's own
// change history: every field change the diff recorded for that port ("Port 3
// connected to: Printer → AP Lobby"), newest first, with its date. No new table
// — the history already labels each port field change "Port <n> <field>"
// (shared/history.ts), so this only filters and reshapes it.

export interface PortHistoryEntry {
  /** The change's date (YYYY-MM-DD). */
  readonly at: string;
  /** The reshaped line, e.g. "connected to: Printer → AP Lobby". */
  readonly text: string;
}

/** An empty value shown as a dash, so a first setting reads "— → Uplink". */
function shown(value: string): string {
  return value === '' ? '—' : value;
}

/**
 * The history of one port: the field changes the device's history recorded
 * for it, in the order the changes came (newest first from the API). Empty
 * when the port has never been edited.
 */
export function portHistory(changes: readonly Change[], port: number): PortHistoryEntry[] {
  const prefix = `Port ${String(port)} `;
  const entries: PortHistoryEntry[] = [];
  for (const change of changes) {
    for (const field of change.fields) {
      if (field.label.startsWith(prefix)) {
        const name = field.label.slice(prefix.length);
        entries.push({
          at: change.at.slice(0, 'YYYY-MM-DD'.length),
          text: `${name}: ${shown(field.before)} → ${shown(field.after)}`,
        });
      }
    }
  }
  return entries;
}

/** The port history of every port a device's changes touched, keyed by port. */
export function portHistories(changes: readonly Change[]): Map<number, PortHistoryEntry[]> {
  const byPort = new Map<number, PortHistoryEntry[]>();
  const seen = new Set<number>();
  const pattern = /^Port (\d+) /u;
  for (const change of changes) {
    for (const field of change.fields) {
      const match = pattern.exec(field.label);
      if (match?.[1] !== undefined) {
        seen.add(Number(match[1]));
      }
    }
  }
  for (const port of seen) {
    byPort.set(port, portHistory(changes, port));
  }
  return byPort;
}
