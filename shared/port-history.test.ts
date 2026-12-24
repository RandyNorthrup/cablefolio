// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { portHistories, portHistory } from './port-history.ts';
import type { Change } from './schemas/history.ts';

function change(at: string, fields: { label: string; before: string; after: string }[]): Change {
  return {
    id: `c-${at}`,
    at,
    userId: null,
    username: 'randy',
    displayName: '',
    action: 'updated',
    nodeType: 'item',
    nodeId: 'i',
    nodeName: 'Core switch',
    summary: '',
    fields,
    path: [],
    before: {},
  };
}

const CHANGES: Change[] = [
  change('2026-09-05T10:00:00.000Z', [
    { label: 'Port 1 connected to', before: 'Printer', after: 'AP Lobby' },
    { label: 'Port 12 label', before: '', after: 'Uplink' },
  ]),
  change('2026-09-01T09:00:00.000Z', [
    { label: 'Port 1 label', before: '', after: 'Desk 4' },
    { label: 'IP address', before: '10.0.0.1', after: '10.0.0.2' },
  ]),
];

describe('portHistory', () => {
  it('keeps only the changes to the asked-for port, newest first, dated', () => {
    expect(portHistory(CHANGES, 1)).toEqual([
      { at: '2026-09-05', text: 'connected to: Printer → AP Lobby' },
      { at: '2026-09-01', text: 'label: — → Desk 4' },
    ]);
  });

  it('does not confuse port 1 with port 12', () => {
    expect(portHistory(CHANGES, 12)).toEqual([{ at: '2026-09-05', text: 'label: — → Uplink' }]);
  });

  it('leaves a port that never changed empty', () => {
    expect(portHistory(CHANGES, 7)).toEqual([]);
  });
});

describe('portHistories', () => {
  it('collects the history of every port the changes touched', () => {
    const byPort = portHistories(CHANGES);
    expect([...byPort.keys()].toSorted((a, b) => a - b)).toEqual([1, 12]);
    expect(byPort.get(1)).toHaveLength(2);
  });
});
