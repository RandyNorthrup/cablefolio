// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { App } from '../App.tsx';
import { ATTENTION_PAGE_ROWS } from '../constants.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { attention, baseRoutes, emptyAttention, IDS } from '../test-utils/fixtures.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = '';
});

/** An attention list of one device carrying the given unused-ports detail. */
function portRow(detail: string) {
  return {
    rows: [{ type: 'item' as const, id: IDS.switchItem, name: 'Core switch', detail, path: [] }],
    total: 1,
  };
}

describe('AttentionPage', () => {
  it('lists the nodes behind each gap, linked, with where each sits', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/attention': { status: HTTP_STATUS.OK, body: attention },
    });
    render(<App initialPath="/attention" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Needs attention' }),
    ).toBeInTheDocument();
    // One section per gap with anything in it, in the dashboard's order; none for an empty gap.
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'Network devices without an IP address5',
      'Warranties ending within 90 days, or ended2',
      'Active runs with no far end1',
      'Runs without a length1',
      'Addresses the map could not place1',
      'Active runs never tested2',
      'Devices sharing an IP address2',
      'VLAN tags not in the property’s table1',
      'Records expiring within 90 days1',
      'Records that have already expired1',
      'Runs longer than the cable allows1',
      'Devices with an open deficiency1',
    ]);
    // Each clash names the other device holding the address, and each
    // unknown tag says where on the device it sits.
    const clashes = screen.getByRole('region', { name: /^Devices sharing an IP address/u });
    expect(within(clashes).getByRole('listitem')).toHaveTextContent(
      'Core switchSwitch · 10.0.0.2 also on Lobby AP · Acme Dental › Main Clinic › Server room',
    );
    const tags = screen.getByRole('region', { name: /^VLAN tags not in/u });
    expect(within(tags).getByRole('listitem')).toHaveTextContent(
      'Switch · VLAN 30 on port 4, not in the table',
    );
    expect(tags).toHaveTextContent('Add the VLAN to the table, or correct the tag on the device.');
    const devices = screen.getByRole('region', { name: /^Network devices without an IP/u });
    const row = within(devices).getByRole('listitem');
    // The row is one link: its name, then what it is and where it sits.
    expect(within(row).getByRole('link', { name: /^Lobby AP/u })).toHaveAttribute(
      'href',
      `/items/${IDS.ap}`,
    );
    expect(row).toHaveTextContent('Access point · Acme Dental › Main Clinic › Server room');
    // Five in all, one named: the page says so.
    expect(devices).toHaveTextContent('The first 1 of 5, by name');
    // A warranty row names the date, so the list reads as a schedule: as the
    // reader's locale writes a day, not as the Worker stores it.
    const warranties = screen.getByRole('region', { name: /^Warranties ending/u });
    expect(within(warranties).getByRole('listitem')).toHaveTextContent(
      `Core switchSwitch · warranty ends ${formatDay('2026-10-01')} · Acme Dental › Main Clinic › Server room`,
    );
    expect(warranties).not.toHaveTextContent('2026-10-01');
    expect(warranties).toHaveTextContent('Quote the renewal or the replacement before it lapses');
    // No device is past its support end, so there is no such list.
    expect(screen.queryByRole('region', { name: /^Devices past end of support/u })).toBeNull();
    const unplaced = screen.getByRole('region', { name: /^Addresses the map could not place/u });
    expect(within(unplaced).getByRole('link', { name: /^Main Clinic/u })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}`,
    );
    expect(unplaced).toHaveTextContent('1 Nowhere St, Springfield, OR · Acme Dental');
    expect(unplaced).not.toHaveTextContent('The first');
  });

  it('draws each list as a table on a desktop, and pages a long one', async () => {
    stubWideViewport();
    const rows = Array.from({ length: ATTENTION_PAGE_ROWS + 3 }, (_, index) => ({
      type: 'item' as const,
      id: `${IDS.switchItem.slice(0, -2)}${String(index).padStart(2, '0')}`,
      name: `Switch ${String(index)}`,
      detail: 'Switch',
      path: [{ type: 'client' as const, id: IDS.client, name: 'Acme Dental' }],
    }));
    fakeApi({
      ...baseRoutes(),
      'GET /api/attention': {
        status: HTTP_STATUS.OK,
        body: {
          ...emptyAttention,
          devicesWithoutIp: { rows, total: rows.length },
        },
      },
    });
    render(<App initialPath="/attention" />);
    const table = await screen.findByRole('table', {
      name: 'Network devices without an IP address',
    });
    // The dense table P3 asks for: the node, what it is, and where it sits.
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Name', 'What it is', 'Where']);
    const bodyRows = () => within(table).getAllByRole('row').length - 1;
    // Only the first page is laid out; the rest wait behind a button that
    // says how many they are.
    expect(bodyRows()).toBe(ATTENTION_PAGE_ROWS);
    const more = screen.getByRole('button', { name: 'Show 3 more' });
    fireEvent.click(more);
    expect(bodyRows()).toBe(rows.length);
    expect(screen.queryByRole('button', { name: /^Show \d+ more$/u })).not.toBeInTheDocument();
    // An estate-wide list offers no tag filter of its own.
    expect(
      screen.queryByRole('searchbox', { name: 'Filter by name, tag, or person' }),
    ).not.toBeInTheDocument();
  });

  it('opens at the list the dashboard linked to', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/attention': { status: HTTP_STATUS.OK, body: attention },
    });
    window.location.hash = '#runs-without-length';
    render(<App initialPath="/attention" />);
    await screen.findByRole('heading', { level: 1, name: 'Needs attention' });
    const target = await screen.findByRole('region', { name: /^Runs without a length/u });
    expect(target.parentElement).toHaveAttribute('id', 'runs-without-length');
    expect(target.parentElement).toHaveFocus();
  });

  it('says when nothing is missing', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/attention': { status: HTTP_STATUS.OK, body: emptyAttention },
    });
    render(<App initialPath="/attention" />);
    expect(
      await screen.findByText('Every device, run, and property has its details.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
  });

  it('lists the unused-ports gaps per device', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/attention': {
        status: HTTP_STATUS.OK,
        body: {
          ...emptyAttention,
          portsFree: portRow('6 of 24 ports free'),
          portsLandedNotLinked: portRow('2 of 24 ports with a run landed, not linked'),
          portsNeverUsed: portRow('4 of 24 ports never used'),
        },
      },
    });
    render(<App initialPath="/attention" />);
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'Switches and panels with free ports1',
      'Ports with a run landed but nothing linked1',
      'Ports never used1',
    ]);
    const landed = screen.getByRole('region', { name: /run landed but nothing linked/u });
    expect(within(landed).getByRole('listitem')).toHaveTextContent(
      '2 of 24 ports with a run landed, not linked',
    );
  });

  it('draws a device row with its own type’s icon and any other row with its kind’s', async () => {
    stubWideViewport();
    fakeApi({
      ...baseRoutes(),
      'GET /api/attention': {
        status: HTTP_STATUS.OK,
        body: {
          ...emptyAttention,
          dangerFlags: {
            rows: [
              {
                type: 'item',
                id: IDS.switchItem,
                name: 'Core switch',
                detail: 'Danger · Live mains behind this panel',
                path: [],
                itemType: 'switch',
              },
              {
                type: 'item',
                id: IDS.ap,
                name: 'Lobby AP',
                detail: 'Danger · Ladder needed',
                path: [],
                itemType: 'access_point',
              },
              // A cache made before the type was sent: the device's own icon falls back to the kind's.
              {
                type: 'item',
                id: IDS.owner,
                name: 'Old row',
                detail: 'Danger · Unknown',
                path: [],
              },
              {
                type: 'rack',
                id: IDS.rack,
                name: 'Rack A',
                detail: 'Danger · Door sticks',
                path: [],
              },
            ],
            total: 4,
          },
        },
      },
    });
    render(<App initialPath="/attention" />);
    const table = await screen.findByRole('table', { name: 'Danger flags' });
    const icons = within(table)
      .getAllByRole('link')
      .map((link) => link.querySelector<SVGElement>('svg[data-icon]')?.dataset['icon']);
    expect(icons).toEqual(['switch', 'wifi', 'device', 'rack']);
  });

  it('keeps a day in a row’s text on one line in a desktop table', async () => {
    stubWideViewport();
    fakeApi({
      ...baseRoutes(),
      'GET /api/attention': { status: HTTP_STATUS.OK, body: attention },
    });
    render(<App initialPath="/attention" />);
    const table = await screen.findByRole('table', {
      name: 'Warranties ending within 90 days, or ended',
    });
    const day = within(table).getByText(formatDay('2026-10-01'));
    expect(day.tagName).toBe('TIME');
    expect(day).toHaveAttribute('dateTime', '2026-10-01');
    expect(day.className).toContain('day');
  });

  it('lists an article past its review date, opening the article itself', async () => {
    const articleId = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
    fakeApi({
      ...baseRoutes(),
      'GET /api/attention': {
        status: HTTP_STATUS.OK,
        body: {
          ...emptyAttention,
          articlesReviewOverdue: {
            rows: [
              {
                type: 'property',
                id: IDS.property,
                name: 'ISP outage steps',
                detail: 'Article · review was due 2026-01-31',
                path: [{ type: 'client', id: IDS.client, name: 'Acme Dental' }],
                href: `/articles/${articleId}`,
              },
            ],
            total: 1,
          },
        },
      },
    });
    render(<App initialPath="/attention" />);
    const list = await screen.findByRole('region', { name: /^Articles past their review date/u });
    const link = within(list).getByRole('link', { name: /^ISP outage steps/u });
    expect(link).toHaveAttribute('href', `/articles/${articleId}`);
    expect(link).not.toHaveAttribute('href', `/properties/${IDS.property}`);
    expect(within(list).getByRole('listitem')).toHaveTextContent(
      `Article · review was due ${formatDay('2026-01-31')}`,
    );
    expect(list).toHaveTextContent('mark it reviewed with the next date');
  });
});
