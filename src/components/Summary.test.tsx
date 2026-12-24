// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Summary } from './Summary.tsx';
import type { TreeSummary } from '../../shared/summary.ts';

function summary(overrides: Partial<TreeSummary> = {}): TreeSummary {
  return {
    rooms: 3,
    racks: 1,
    items: 4,
    drops: 2,
    byType: new Map([
      ['switch', 2],
      ['access_point', 2],
    ]),
    cableFeet: 75,
    cableMeters: 0,
    rackUnits: 0,
    rackUnitsUsed: 0,
    dropsWithoutLength: 0,
    ...overrides,
  };
}

describe('Summary', () => {
  it('shows the headline counts, the cable total, and every device type present', () => {
    render(<Summary summary={summary()} />);
    const card = screen.getByRole('region', { name: 'At a glance' });
    expect(within(card).getByText('Rooms').previousElementSibling).toHaveTextContent('3');
    expect(within(card).getByText('Racks').previousElementSibling).toHaveTextContent('1');
    expect(within(card).getByText('Devices').previousElementSibling).toHaveTextContent('4');
    expect(within(card).getByText('Cable runs').previousElementSibling).toHaveTextContent('2');
    // The total in the unit most cable was entered in, and the other unit beside the label.
    expect(within(card).getByText('Cable used (22.9 m)').previousElementSibling).toHaveTextContent(
      '75 ft',
    );
    const types = within(card).getByRole('list', { name: 'Devices by type' });
    expect(
      within(types)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Access point2', 'Switch2']);
  });

  it('can relabel the room figure and says when no devices exist', () => {
    render(
      <Summary
        summary={summary({ items: 0, byType: new Map(), drops: 0, cableFeet: 0 })}
        roomsLabel="Sub-rooms"
        roomsValue={2}
      />,
    );
    expect(screen.getByText('Sub-rooms').previousElementSibling).toHaveTextContent('2');
    expect(screen.getByText('No devices recorded yet.')).toBeInTheDocument();
    expect(screen.getByText('Cable used').previousElementSibling).toHaveTextContent(
      'None recorded',
    );
  });

  it('keeps its place with every tile while the figures are on their way', () => {
    render(<Summary summary={undefined} pending roomsLabel="Sub-rooms" />);
    const card = screen.getByRole('region', { name: 'At a glance' });
    expect(card).toHaveAttribute('aria-busy', 'true');
    expect(
      within(card)
        .getAllByRole('listitem')
        .map((tile) => tile.textContent),
    ).toEqual(['…Sub-rooms', '…Racks', '…Rack space', '…Devices', '…Cable runs', '…Cable used']);
    expect(within(card).queryByText('No devices recorded yet.')).not.toBeInTheDocument();
  });

  it('is left out when the figures could not be read', () => {
    render(<Summary summary={undefined} />);
    expect(screen.queryByRole('region', { name: 'At a glance' })).not.toBeInTheDocument();
  });

  it('shows rack space once a rack height is known', () => {
    render(<Summary summary={{ ...summary(), rackUnits: 12, rackUnitsUsed: 5 }} />);
    expect(screen.getByText('Rack space').previousElementSibling).toHaveTextContent('5 of 12U');
  });
});
