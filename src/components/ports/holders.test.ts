// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { indexClient } from '../../../shared/connections.ts';
import { connection, IDS, panel, switchItem, tree } from '../../test-utils/fixtures.ts';
import { portHolders } from './holders.ts';
import type { Connection } from '../../../shared/schemas/connection.ts';

// What holds each numbered port of a device: a panel port can carry a front
// patch and a rear run at once, while a plain device port carries one link.
// This exercises both, including a run that lands with no port at its far end.

const index = indexClient(tree);

// The switch's port 1 patched to Panel A port 12 (front side; no drop).
const front: Connection = connection;
// Panel A port 12's rear side: a run (drop D-01) out to the AP, which has no port.
const rear: Connection = {
  ...connection,
  id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
  a: { itemId: IDS.panel, port: 12 },
  b: { itemId: IDS.ap, port: null },
  dropId: IDS.drop,
};

describe('portHolders', () => {
  it('names both sides of a patch panel port and links each side', () => {
    const holders = portHolders(panel, index, [front, rear]);
    const port12 = holders.get(12);
    expect(port12).toBeDefined();
    // A run to a far end with no port reads by name, over its drop.
    expect(port12?.text).toBe('Front: Core switch port 1 · Rear: AP Lobby via D-01');
    // Both sides carry a link, so nothing more can be added and both ends show.
    expect(port12?.links).toHaveLength(2);
    expect(port12?.open).toBe(false);
    expect(port12?.ends).toHaveLength(2);
  });

  it('names a plain device port with its single far end', () => {
    const holders = portHolders(switchItem, index, [front, rear]);
    const port1 = holders.get(1);
    expect(port1?.text).toBe('Panel A port 12');
    // A non-panel port is never left open for a second link.
    expect(port1?.open).toBe(false);
    expect(port1?.links).toEqual([{ id: front.id, side: '' }]);
  });
});
