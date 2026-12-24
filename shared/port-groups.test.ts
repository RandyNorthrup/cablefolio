// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  describePortGroup,
  portGroupName,
  portGroupProblem,
  portGroupRole,
  portGroupsOn,
} from './port-groups.ts';
import type { PortGroup, PortGroupInput } from './schemas/port-group.ts';

const AT = '2026-09-08T00:00:00.000Z';

function group(overrides: Partial<PortGroup>): PortGroup {
  return {
    id: 'g',
    clientId: 'c',
    itemId: 'sw',
    kind: 'lag',
    label: '',
    memberPorts: [],
    monitorPort: null,
    notes: '',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

function input(overrides: Partial<PortGroupInput>): PortGroupInput {
  return {
    itemId: 'sw',
    kind: 'lag',
    label: '',
    memberPorts: [1, 2],
    monitorPort: null,
    notes: '',
    ...overrides,
  };
}

describe('portGroupsOn and names', () => {
  it('keeps only the groups on the named device', () => {
    const groups = [group({ id: 'a' }), group({ id: 'b', itemId: 'other' })];
    expect(portGroupsOn(groups, 'sw').map((entry) => entry.id)).toEqual(['a']);
  });

  it('names a group by its label, or by its kind when unlabeled', () => {
    expect(portGroupName({ kind: 'lag', label: 'ag0' })).toBe('ag0');
    expect(portGroupName({ kind: 'lag', label: '' })).toBe('LAG');
    expect(portGroupName({ kind: 'mirror', label: '' })).toBe('Mirror');
  });
});

describe('describePortGroup', () => {
  it('states a bond as its ports and a mirror as its sources and monitor', () => {
    expect(describePortGroup(group({ kind: 'lag', label: 'ag0', memberPorts: [1, 2, 3] }))).toBe(
      'ag0 · ports 1, 2, 3',
    );
    expect(
      describePortGroup(
        group({ kind: 'mirror', label: 'Span', memberPorts: [1, 2], monitorPort: 24 }),
      ),
    ).toBe('Span · from 1, 2 → port 24');
  });
});

describe('portGroupRole', () => {
  const groups = [
    group({ id: 'lag', kind: 'lag', label: 'ag0', memberPorts: [1, 2] }),
    group({ id: 'mir', kind: 'mirror', label: 'Span', memberPorts: [3], monitorPort: 24 }),
  ];

  it('labels a port by the group it belongs to', () => {
    expect(portGroupRole(groups, 'sw', 1)).toBe('LAG ag0');
    expect(portGroupRole(groups, 'sw', 3)).toBe('Mirror source (Span)');
    expect(portGroupRole(groups, 'sw', 24)).toBe('Monitor port (Span)');
  });

  it('is blank for a port in no group, or a group on another device', () => {
    expect(portGroupRole(groups, 'sw', 9)).toBe('');
    expect(portGroupRole(groups, 'other', 1)).toBe('');
  });
});

describe('portGroupProblem', () => {
  it('refuses a device with no ports', () => {
    expect(portGroupProblem(input({}), null, [])).toBe('That device has no numbered ports');
  });

  it('refuses a bond of fewer than two ports, or one carrying a monitor', () => {
    expect(portGroupProblem(input({ memberPorts: [1] }), 24, [])).toMatch(/at least 2 ports/u);
    expect(portGroupProblem(input({ memberPorts: [1, 2], monitorPort: 3 }), 24, [])).toMatch(
      /no monitor port/u,
    );
  });

  it('refuses a mirror with no monitor or no source', () => {
    expect(
      portGroupProblem(input({ kind: 'mirror', memberPorts: [1], monitorPort: null }), 24, []),
    ).toMatch(/monitor port/u);
    expect(
      portGroupProblem(input({ kind: 'mirror', memberPorts: [], monitorPort: 3 }), 24, []),
    ).toMatch(/source port/u);
  });

  it('refuses a port named twice, a port past the device, or one already in a group', () => {
    // A mirror whose monitor is also a source names port 3 twice.
    expect(
      portGroupProblem(input({ kind: 'mirror', memberPorts: [3], monitorPort: 3 }), 24, []),
    ).toMatch(/twice/u);
    expect(portGroupProblem(input({ memberPorts: [1, 99] }), 24, [])).toMatch(/only 24 ports/u);
    const existing = [group({ id: 'x', memberPorts: [1, 2] })];
    expect(portGroupProblem(input({ memberPorts: [2, 3] }), 24, existing)).toMatch(
      /already in another group/u,
    );
  });

  it('accepts a valid bond and a valid mirror', () => {
    expect(portGroupProblem(input({ memberPorts: [1, 2] }), 24, [])).toBeNull();
    expect(
      portGroupProblem(input({ kind: 'mirror', memberPorts: [1, 2], monitorPort: 24 }), 24, []),
    ).toBeNull();
  });
});
