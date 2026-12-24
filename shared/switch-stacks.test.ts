// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { indexClient } from './connections.ts';
import {
  describeStack,
  isStackable,
  stackBadge,
  stackCandidates,
  stackMaster,
  stackMembers,
  stackOf,
  stackRefusal,
} from './switch-stacks.ts';
import {
  FIXTURE_AT as AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import type { ClientTree } from './schemas/responses.ts';
import type { SwitchStack } from './schemas/switch-stack.ts';

// Switch stacks: one client, two properties. The clinic's rack holds three
// switches and a patch panel; the annex has a switch of its own. SW1 and SW2
// are already a stack; SW3 is free.

const TREE: ClientTree = {
  client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
  properties: [
    propertyFixture('p-clinic', 'Clinic', [
      roomFixture('r-closet', {
        racks: [
          rackFixture('k', 'r-closet', 'Rack A', [
            itemFixture('sw1', 'switch', { name: 'SW1' }),
            itemFixture('sw2', 'switch', { name: 'SW2' }),
            itemFixture('sw3', 'switch', { name: 'SW3' }),
            itemFixture('pp', 'patch_panel', { name: 'Panel' }),
          ]),
        ],
      }),
    ]),
    propertyFixture('p-annex', 'Annex', [
      roomFixture('r-annex', { items: [itemFixture('far', 'switch', { name: 'Annex SW' })] }),
    ]),
  ],
};

const index = indexClient(TREE);

const CORE: SwitchStack = {
  id: 'st-core',
  clientId: 'c',
  name: 'Core stack',
  members: [
    { itemId: 'sw2', position: 2, master: false },
    { itemId: 'sw1', position: 1, master: true },
  ],
  createdAt: AT,
  updatedAt: AT,
};

const member = (itemId: string, position: number, master = false) => ({
  itemId,
  position,
  master,
});

/** Why a new stack of these members is refused, or undefined when it is not. */
function refused(members: ReturnType<typeof member>[]): string | undefined {
  return stackRefusal(index, [], { name: 'S', members }, null)?.reason;
}

describe('switch stacks', () => {
  it('finds a switch’s stack, its members in order, and its master', () => {
    expect(stackOf([CORE], 'sw2')?.id).toBe('st-core');
    expect(stackOf([CORE], 'sw3')).toBeUndefined();
    expect(stackMembers(CORE).map((entry) => entry.itemId)).toEqual(['sw1', 'sw2']);
    expect(stackMaster(CORE)?.itemId).toBe('sw1');
    expect(isStackable('switch')).toBe(true);
    expect(isStackable('patch_panel')).toBe(false);
  });

  it('badges a member with its stack and place, the master saying so', () => {
    expect(stackBadge([CORE], 'sw1')).toBe('Core stack 1/2 · master');
    expect(stackBadge([CORE], 'sw2')).toBe('Core stack 2/2');
    expect(stackBadge([CORE], 'sw3')).toBe('');
    expect(describeStack(index, CORE)).toBe('Core stack: SW1 (master), SW2');
  });

  it('accepts switches at one property, each once, positions once, one master', () => {
    const input = { name: 'Edge', members: [member('sw3', 1, true), member('sw1', 2)] };
    // SW1 is in the core stack: a clash, unless it is the core stack being edited.
    expect(stackRefusal(index, [CORE], input, null)).toEqual({
      reason: 'SW1 is already in Core stack',
      kind: 'clash',
    });
    expect(stackRefusal(index, [CORE], input, 'st-core')).toBeNull();
    expect(
      stackRefusal(
        index,
        [CORE],
        { name: 'Edge', members: [member('sw3', 1, true), member('sw2', 2)] },
        'st-core',
      ),
    ).toBeNull();
  });

  it('refuses what is not a stack, with the rule that said no', () => {
    expect(refused([member('sw1', 1, true), member('pp', 2)])).toBe('Panel is not a switch');
    expect(refused([member('sw1', 1, true), member('gone', 2)])).toBe(
      'One of the switches does not exist at this client',
    );
    expect(refused([member('sw1', 1, true), member('sw1', 2)])).toBe('A switch is in a stack once');
    expect(refused([member('sw1', 1, true), member('sw2', 1)])).toBe(
      'Each member of a stack has its own position',
    );
    expect(refused([member('sw1', 1), member('sw2', 2)])).toBe('A stack has one master');
    expect(refused([member('sw1', 1, true), member('sw2', 2, true)])).toBe(
      'A stack has one master',
    );
    expect(refused([member('sw1', 1, true), member('far', 2)])).toBe(
      'The switches of a stack are at one property',
    );
    expect(refused([member('sw1', 1, true), member('sw3', 2)])).toBeUndefined();
  });

  it('offers the switches at the property in no other stack, this one first', () => {
    expect(stackCandidates(index, [CORE], 'sw3', null).map((item) => item.id)).toEqual(['sw3']);
    expect(stackCandidates(index, [CORE], 'sw2', 'st-core').map((item) => item.id)).toEqual([
      'sw2',
      'sw1',
      'sw3',
    ]);
    expect(stackCandidates(index, [], 'far', null).map((item) => item.id)).toEqual(['far']);
  });
});
