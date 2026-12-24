// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { IDS } from '../test-utils/fixtures.ts';
import { nodeAtPath, nodePathFromScan } from './node-url.ts';

const ORIGIN = 'https://projects.example.net';

describe('nodePathFromScan', () => {
  it('opens the page a label from this app names', () => {
    expect(nodePathFromScan(`${ORIGIN}/items/${IDS.switchItem}`, ORIGIN)).toBe(
      `/items/${IDS.switchItem}`,
    );
    expect(nodePathFromScan(`${ORIGIN}/share/tag/items/${IDS.switchItem}`, ORIGIN)).toBe(
      `/items/${IDS.switchItem}`,
    );
    expect(nodePathFromScan(`${ORIGIN}/share/tag/racks/${IDS.rack}?from=qr`, ORIGIN)).toBe(
      `/racks/${IDS.rack}`,
    );
    expect(
      nodePathFromScan(`https://evil.example/share/tag/items/${IDS.switchItem}`, ORIGIN),
    ).toBeNull();
    expect(nodePathFromScan(`${ORIGIN}/rooms/${IDS.room}`, ORIGIN)).toBe(`/rooms/${IDS.room}`);
    expect(nodePathFromScan(`${ORIGIN}/drops/${IDS.drop}?from=label#top`, ORIGIN)).toBe(
      `/drops/${IDS.drop}`,
    );
  });

  it('opens nothing for a code from anywhere else, or for one that is not a node', () => {
    // Another origin, a lookalike host, a path that is not a node, an
    // unknown node kind, an id that is not one, and plain text.
    expect(nodePathFromScan(`https://evil.example/items/${IDS.switchItem}`, ORIGIN)).toBeNull();
    expect(nodePathFromScan(`${ORIGIN}.evil.example/items/${IDS.switchItem}`, ORIGIN)).toBeNull();
    expect(nodePathFromScan(`${ORIGIN}/search?q=core`, ORIGIN)).toBeNull();
    expect(nodePathFromScan(`${ORIGIN}/widgets/${IDS.switchItem}`, ORIGIN)).toBeNull();
    expect(nodePathFromScan(`${ORIGIN}/items/not-a-uuid`, ORIGIN)).toBeNull();
    expect(nodePathFromScan(`${ORIGIN}/items/${IDS.switchItem}/ports`, ORIGIN)).toBeNull();
    expect(nodePathFromScan(`/items/${IDS.switchItem}`, ORIGIN)).toBeNull();
    expect(nodePathFromScan('SN-4471', ORIGIN)).toBeNull();
  });
});

describe('nodeAtPath', () => {
  it('names the node whose page, or sub-page, the reader was opened on', () => {
    expect(nodeAtPath(`/items/${IDS.switchItem}`)).toEqual({ type: 'item', id: IDS.switchItem });
    expect(nodeAtPath(`/racks/${IDS.rack}/labels`)).toEqual({ type: 'rack', id: IDS.rack });
    expect(nodeAtPath(`/properties/${IDS.property}`)).toEqual({
      type: 'property',
      id: IDS.property,
    });
  });

  it('names nothing on a page that is not a node’s', () => {
    expect(nodeAtPath('/')).toBeNull();
    expect(nodeAtPath('/search')).toBeNull();
    expect(nodeAtPath('/items/not-a-uuid')).toBeNull();
    expect(nodeAtPath(`/checklists/${IDS.switchItem}`)).toBeNull();
  });
});
