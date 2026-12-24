// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { indexClient } from '../../../shared/connections.ts';
import {
  client,
  connection,
  IDS,
  panel,
  property,
  rack,
  room,
  switchItem,
} from '../../test-utils/fixtures.ts';
import {
  parsePatchPortId,
  patchConnectionInput,
  patchPortId,
  patchTargetDevices,
} from './drag-patch.ts';
import type { ClientTree } from '../../../shared/schemas/responses.ts';

const index = indexClient({
  client,
  properties: [
    {
      property,
      rooms: [
        { room, rooms: [], racks: [{ rack, items: [switchItem, panel] }], items: [], drops: [] },
      ],
    },
  ],
});

// A switch in Room A and a panel in Room B, joined only by a Cat6 run between
// the two rooms, so the two are reachable only over a cable run (never a patch
// cord). Used to prove a run-only pair is deferred to the Link sheet.
const ROOM_A = '10101010-1010-4010-8010-101010101010';
const ROOM_B = '20202020-2020-4020-8020-202020202020';
const RACK_A = '30303030-3030-4030-8030-303030303030';
const SWITCH_A = '40404040-4040-4040-8040-404040404040';
const PANEL_B = '50505050-5050-4050-8050-505050505050';
const DROP_AB = '60606060-6060-4060-8060-606060606060';

const runTree: ClientTree = {
  client,
  properties: [
    {
      property,
      rooms: [
        {
          room: { ...room, id: ROOM_A, name: 'Room A' },
          rooms: [],
          racks: [
            {
              rack: { ...rack, id: RACK_A, roomId: ROOM_A },
              items: [{ ...switchItem, id: SWITCH_A, rackId: RACK_A }],
            },
          ],
          items: [],
          drops: [
            {
              identifier: '',
              id: DROP_AB,
              roomId: ROOM_A,
              cableId: 'CBL-A',
              label: 'D-A',
              lengthValue: 50,
              lengthUnit: 'ft',
              cableType: 'cat6',
              terminationType: 'rj45_keystone',
              fromLocationText: '',
              fromNode: null,
              toNode: { type: 'room', id: ROOM_B, port: null },
              color: null,
              status: 'active',
              testedOn: null,
              testResult: '',
              measuredLength: null,
              sortOrder: 0,
              createdAt: room.createdAt,
              updatedAt: room.updatedAt,
            },
          ],
        },
        {
          room: { ...room, id: ROOM_B, name: 'Room B' },
          rooms: [],
          racks: [],
          items: [{ ...panel, id: PANEL_B, rackId: null, roomId: ROOM_B }],
          drops: [],
        },
      ],
    },
  ],
};
const runIndex = indexClient(runTree);

describe('patchPortId / parsePatchPortId', () => {
  it('round-trips a device id and a port, and rejects anything else', () => {
    expect(parsePatchPortId(patchPortId(IDS.switchItem, 3))).toEqual({
      itemId: IDS.switchItem,
      port: 3,
    });
    expect(parsePatchPortId('no-colon')).toBeNull();
    expect(parsePatchPortId(':3')).toBeNull();
    expect(parsePatchPortId(`${IDS.switchItem}:0`)).toBeNull();
    expect(parsePatchPortId(`${IDS.switchItem}:nope`)).toBeNull();
  });
});

describe('patchConnectionInput', () => {
  it('makes a direct cable link between two ported devices in the same rack', () => {
    const result = patchConnectionInput(
      index,
      [connection],
      { itemId: IDS.switchItem, port: 2 },
      { itemId: IDS.panel, port: 1 },
    );
    expect(result).toMatchObject({
      input: {
        a: { itemId: IDS.switchItem, port: 2 },
        b: { itemId: IDS.panel, port: 1 },
        medium: 'cable',
        termination: 'rj45',
        dropId: null,
        fiberMode: null,
      },
    });
  });

  it('refuses a device dragged onto itself', () => {
    const result = patchConnectionInput(
      index,
      [connection],
      { itemId: IDS.switchItem, port: 2 },
      { itemId: IDS.switchItem, port: 3 },
    );
    expect(result).toEqual({ reason: expect.stringContaining('itself') });
  });

  it('refuses a port already in use, speaking the connection rule’s reason', () => {
    // Panel port 12 is patched on its front by the fixture connection.
    const result = patchConnectionInput(
      index,
      [connection],
      { itemId: IDS.switchItem, port: 2 },
      { itemId: IDS.panel, port: 12 },
    );
    expect(result).toEqual({ reason: expect.stringContaining('already in use') });
  });

  it('refuses a target that is not within a patch cord’s reach', () => {
    const result = patchConnectionInput(
      index,
      [connection],
      { itemId: IDS.switchItem, port: 2 },
      { itemId: '99999999-9999-4999-8999-999999999999', port: 1 },
    );
    expect(result).toEqual({ reason: expect.stringContaining('within reach') });
  });

  it('defers a pair reachable only over a cable run to the Link sheet', () => {
    const result = patchConnectionInput(
      runIndex,
      [],
      { itemId: SWITCH_A, port: 2 },
      { itemId: PANEL_B, port: 1 },
    );
    expect(result).toEqual({ reason: expect.stringContaining('cable run') });
  });
});

describe('patchTargetDevices', () => {
  it('lists the ported devices within a patch cord’s reach, each once', () => {
    const targets = patchTargetDevices(index, [connection], IDS.switchItem);
    expect(targets.map((target) => target.id)).toEqual([IDS.panel]);
    // From the panel, the switch is the reachable target.
    expect(patchTargetDevices(index, [connection], IDS.panel).map((target) => target.id)).toContain(
      IDS.switchItem,
    );
  });

  it('leaves out a device only a cable run away', () => {
    expect(patchTargetDevices(runIndex, [], SWITCH_A)).toEqual([]);
  });
});
