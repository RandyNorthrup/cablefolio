// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { indexClient } from '../../shared/connections.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  connection,
  IDS,
  panel,
  switchItem,
  tree,
  ups,
} from '../test-utils/fixtures.ts';
import { renderAt } from '../test-utils/render-at.tsx';
import { expectCardPerRowOnPhone } from '../test-utils/stacked-table.ts';
import { RackConnections } from './RackConnections.tsx';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { Item } from '../../shared/schemas/item.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderConnections(items: readonly Item[], connections: readonly Connection[]): void {
  fakeApi(baseRoutes());
  renderAt(
    `/racks/${IDS.rack}/connections`,
    <RackConnections items={items} index={indexClient(tree)} connections={connections} />,
  );
}

/** The cells of each row, as the table reads. */
function rows(): string[][] {
  const [, ...body] = within(screen.getByRole('table', { name: 'Connections' })).getAllByRole(
    'row',
  );
  return body.map((row) =>
    within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  );
}

/** The link of the fixtures: the switch's port to the panel's. */
const SWITCH_PORT = connection.a.port;
const PANEL_PORT = connection.b.port;

describe('RackConnections', () => {
  it('lists a link between two of the devices once, from the first of them', () => {
    renderConnections([switchItem, panel], [connection]);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.slice(0, 3)).toEqual([
      'Core switch',
      String(SWITCH_PORT),
      `Panel A port ${String(PANEL_PORT)}`,
    ]);
    const table = screen.getByRole('table', { name: 'Connections' });
    expect(within(table).getByRole('link', { name: 'Core switch' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    expect(within(table).getByRole('link', { name: 'Panel A' })).toHaveAttribute(
      'href',
      `/items/${IDS.panel}`,
    );
    expectCardPerRowOnPhone(table);
  });

  it('keeps a test’s date with the cable it is of', () => {
    renderConnections(
      [switchItem, panel],
      [{ ...connection, cableType: 'cat6', testResult: 'pass', testedOn: '2026-11-23' }],
    );
    expect(rows()[0]?.[4]).toContain('Nov 23, 2026');
    expectCardPerRowOnPhone(screen.getByRole('table', { name: 'Connections' }));
  });

  it('reads a link that comes in from outside from the rack’s own end', () => {
    const inbound: Connection = {
      ...connection,
      a: { itemId: IDS.ap, port: null },
      b: { itemId: IDS.panel, port: 1 },
    };
    renderConnections([switchItem, panel], [inbound]);
    expect(rows()[0]?.slice(0, 2)).toEqual(['Panel A', '1']);
  });

  it('puts a device’s links in port order', () => {
    const on = (id: string, port: number): Connection => ({
      ...connection,
      id,
      a: { itemId: IDS.switchItem, port },
      b: { itemId: IDS.ap, port: null },
    });
    renderConnections([switchItem], [on(IDS.drop, 11), on(IDS.room, 2)]);
    expect(rows().map((cells) => cells[1])).toEqual(['2', '11']);
  });

  it('narrows to one device, which is then the end each link is read from', () => {
    renderConnections([switchItem, panel, ups], [connection]);
    const device = screen.getByRole('combobox', { name: 'Device' });
    fireEvent.change(device, { target: { value: IDS.panel } });
    expect(rows()[0]?.slice(0, 3)).toEqual([
      'Panel A',
      String(PANEL_PORT),
      `Core switch port ${String(SWITCH_PORT)}`,
    ]);
    fireEvent.change(device, { target: { value: IDS.ups } });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText('No connections to or from this rack.')).toBeInTheDocument();
    // The way back stays: the box that narrowed the list to nothing.
    fireEvent.change(device, { target: { value: '' } });
    expect(rows()).toHaveLength(1);
  });

  it('offers nothing to narrow when nothing is linked', () => {
    renderConnections([switchItem], []);
    expect(screen.getByText('No connections to or from this rack.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});
