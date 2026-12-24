// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { formatDay } from '../../shared/date-format.ts';
import { BLANK_LINK_DETAILS } from '../../shared/schemas/connection.ts';
import {
  FIXTURE_AT as AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from '../../shared/test-fixtures.ts';
import { signedInWrapper } from '../test-utils/field-seat.tsx';
import { PanelSchedule } from './PanelSchedule.tsx';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';

const PANEL = 'i-panel';
const CORE = 'i-core';

function landing(id: string, port: number, tested: boolean): CableDrop {
  return {
    identifier: '',
    id,
    roomId: 'r',
    cableId: id,
    label: id,
    lengthValue: 40,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: 'Desk',
    fromNode: { type: 'item', id: PANEL, port },
    toNode: null,
    color: null,
    status: 'active',
    testedOn: tested ? '2026-09-01' : null,
    testResult: tested ? 'pass' : '',
    measuredLength: null,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

const panelItem = itemFixture(PANEL, 'patch_panel', { name: 'Panel A', details: { portCount: 4 } });

const tree: ClientTree = {
  client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
  properties: [
    propertyFixture('p', 'Site', [
      roomFixture('r', {
        racks: [
          rackFixture('k', 'r', 'Rack 1', [
            panelItem,
            itemFixture(CORE, 'switch', { name: 'Core', details: { portCount: 8 } }),
          ]),
        ],
        drops: [landing('D-01', 1, true), landing('D-02', 2, false)],
      }),
    ]),
  ],
};

const frontPatch: Connection = {
  id: 'l-front',
  clientId: 'c',
  a: { itemId: PANEL, port: 1 },
  b: { itemId: CORE, port: 1 },
  medium: 'cable',
  fiberMode: null,
  termination: 'keystone',
  dropId: null,
  ...BLANK_LINK_DETAILS,
  notes: '',
  createdAt: AT,
  updatedAt: AT,
};

function panel(): Item {
  return panelItem;
}

describe('PanelSchedule', () => {
  it('lists each position, its state, cable, and the tested count', () => {
    render(<PanelSchedule panel={panel()} tree={tree} connections={[frontPatch]} />, {
      wrapper: signedInWrapper(),
    });
    const table = screen.getByRole('table', { name: 'Patch schedule for Panel A' });
    // Position 1 is patched through; position 2 is landed, not patched.
    expect(within(table).getByText('Patched through')).toBeInTheDocument();
    expect(within(table).getByText('Landed, not patched')).toBeInTheDocument();
    expect(within(table).getByText('Core port 1')).toBeInTheDocument();
    expect(screen.getByText('1 tested, 1 untested')).toBeInTheDocument();
    // The verdict's day reads as the locale writes one, kept whole, as the
    // run's own page has it.
    const day = within(table).getByText(formatDay('2026-09-01'));
    expect(day).toHaveAttribute('datetime', '2026-09-01');
    expect(day.closest('td')).toHaveTextContent(`Tested ${formatDay('2026-09-01')} · Pass`);
    expect(table).not.toHaveTextContent('2026-09-01');
  });

  it('filters to tested or untested runs', () => {
    render(<PanelSchedule panel={panel()} tree={tree} connections={[frontPatch]} />, {
      wrapper: signedInWrapper(),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Untested', pressed: false }));
    const table = screen.getByRole('table', { name: 'Patch schedule for Panel A' });
    // Only the untested position (2) remains; the patched-through one is gone.
    expect(within(table).queryByText('Patched through')).not.toBeInTheDocument();
    expect(within(table).getByText('Landed, not patched')).toBeInTheDocument();
    // Switching to Tested shows the other one instead.
    fireEvent.click(screen.getByRole('button', { name: 'Tested', pressed: false }));
    expect(within(table).getByText('Patched through')).toBeInTheDocument();
    expect(within(table).queryByText('Landed, not patched')).not.toBeInTheDocument();
  });

  it('shows a breakout leg with its cassette and numbering (I2/I3/I4)', () => {
    const breakoutPanel = itemFixture(PANEL, 'patch_panel', {
      name: 'MPO panel',
      details: {
        numberStart: 101,
        cassettes: [{ id: 'a', name: 'Voice', portCount: 2 }],
        ports: [{ number: 1, label: '', vlan: '', connectedTo: '', poe: false, positions: 4 }],
      },
    });
    const legTree: ClientTree = {
      client: { identifier: '', id: 'c', name: 'Acme', createdAt: AT, updatedAt: AT },
      properties: [
        propertyFixture('p', 'Site', [
          roomFixture('r', {
            racks: [
              rackFixture('k', 'r', 'Rack 1', [
                breakoutPanel,
                itemFixture(CORE, 'switch', { name: 'Core', details: { portCount: 8 } }),
              ]),
            ],
            drops: [],
          }),
        ]),
      ],
    };
    const legPatch: Connection = {
      ...frontPatch,
      id: 'l-leg',
      a: { itemId: PANEL, port: 1, position: 3 },
    };
    render(<PanelSchedule panel={breakoutPanel} tree={legTree} connections={[legPatch]} />, {
      wrapper: signedInWrapper(),
    });
    const table = screen.getByRole('table', { name: 'Patch schedule for MPO panel' });
    // The position cell carries the cassette and the numbered leg.
    expect(within(table).getByText('Voice · 101 leg 3')).toBeInTheDocument();
  });
});
