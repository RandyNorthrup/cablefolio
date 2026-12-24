// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  fireEvent,
  getDefaultNormalizer,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatClock, formatDay } from '../../shared/date-format.ts';
import { PATHWAY_KIND_LABELS } from '../../shared/schemas/pathway.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import {
  baseRoutes,
  connection,
  drop,
  IDS,
  subRoomPath,
  signedInSession,
} from '../test-utils/fixtures.ts';
import { openMoreActions } from '../test-utils/more-actions.ts';
import { emptyAttachmentRoutes, emptyNotesRoutes, emptyPhotoRoutes } from '../test-utils/notes.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

// The page as Testing Library reads it: every run of spaces one plain space.
// A time of day is held whole with a no-break space (formatWhen, formatClock),
// so an expected stamp is read the same way before it is looked for.
const asRead = getDefaultNormalizer();

const dropPath = [...subRoomPath, { type: 'drop' as const, id: IDS.drop, name: drop.label }];

/** A typed-in reading that passed, on the fixture run. */
const reading = {
  id: '11111111-1111-4111-8111-111111111111',
  dropId: IDS.drop,
  testedOn: '2026-09-01',
  result: 'pass' as const,
  wiremap: '' as const,
  lengthValue: null,
  lengthUnit: 'ft' as const,
  nextDb: null,
  attenuationDb: null,
  tester: '',
  notes: '',
  createdAt: '2026-09-01T00:00:00.000Z',
};

describe('DropPage', () => {
  it('shows the drop facts including where it comes from', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: { drop, fromNodeName: 'Panel A', toNodeName: null, path: dropPath },
      },
    });
    render(<App initialPath={`/drops/${IDS.drop}`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'D-01' })).toBeInTheDocument();
    expect(screen.getByText('75 ft')).toBeInTheDocument();
    expect(screen.getByText('Cat6')).toBeInTheDocument();
    expect(screen.getByText('Keystone')).toBeInTheDocument();
    expect(screen.getByText('Comes from').nextElementSibling).toHaveTextContent('Panel A');
    // Nothing travels over it yet; the fact says how a link would come to.
    expect(screen.getByText('Carries').nextElementSibling).toHaveTextContent('No link yet');
    // An untested run states no test.
    expect(screen.queryByText('Test')).not.toBeInTheDocument();
    // Its photos and files have a part of the page of their own, where the
    // facts are not said again.
    const parts = screen.getByRole('navigation', { name: 'Parts of this page' });
    fireEvent.click(within(parts).getByRole('link', { name: 'Photos & files' }));
    expect(await screen.findByText('No photos yet.')).toBeInTheDocument();
    expect(await screen.findByText('No files yet.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Photos' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Files' })).toBeInTheDocument();
    expect(screen.queryByText('Keystone')).not.toBeInTheDocument();
  });

  it('states the tester’s verdict on a tested run', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: {
          drop: { ...drop, testedOn: '2026-09-01', testResult: 'pass', measuredLength: 42 },
          fromNodeName: 'Panel A',
          toNodeName: null,
          path: dropPath,
        },
      },
    });
    render(<App initialPath={`/drops/${IDS.drop}`} />);
    await screen.findByRole('heading', { level: 1, name: 'D-01' });
    expect(screen.getByText('Test').nextElementSibling).toHaveTextContent(
      `Tested ${formatDay('2026-09-01')} · Pass · measured 42 ft`,
    );
  });

  it('says what the run carries once a link travels over it', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.OK,
        body: {
          connections: [{ ...connection, dropId: IDS.drop }],
        },
      },
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: { drop, fromNodeName: 'Panel A', toNodeName: null, path: dropPath },
      },
    });
    render(<App initialPath={`/drops/${IDS.drop}`} />);
    await screen.findByRole('heading', { level: 1, name: 'D-01' });
    await waitFor(() => {
      expect(screen.getByText('Carries').nextElementSibling).toHaveTextContent(
        'Core switch port 1 ↔ Panel A port 12',
      );
    });
  });

  it('shows a colored, un-measured run with ports at both ends', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: {
          drop: {
            ...drop,
            lengthValue: null,
            color: 'red',
            fromNode: { type: 'item', id: IDS.panel, port: 3 },
            toNode: { type: 'item', id: IDS.ap, port: 5 },
          },
          fromNodeName: 'Panel A',
          toNodeName: 'AP Lobby',
          path: dropPath,
        },
      },
    });
    render(<App initialPath={`/drops/${IDS.drop}`} />);
    await screen.findByRole('heading', { level: 1, name: 'D-01' });
    // A set color reads by name, not the default.
    expect(screen.getByText('Color on the map').nextElementSibling).toHaveTextContent('Red');
    // Each end names its port.
    expect(screen.getByText('Comes from').nextElementSibling).toHaveTextContent('Panel A port 3');
    expect(screen.getByText('Goes to').nextElementSibling).toHaveTextContent('AP Lobby port 5');
  });

  it('omits the ends when neither is known', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: {
          drop: { ...drop, fromNode: null, toNode: null, status: 'spare' },
          fromNodeName: null,
          toNodeName: null,
          path: dropPath,
        },
      },
    });
    render(<App initialPath={`/drops/${IDS.drop}`} />);
    await screen.findByRole('heading', { level: 1, name: 'D-01' });
    // With no known end, those facts are left off entirely.
    expect(screen.queryByText('Comes from')).not.toBeInTheDocument();
    expect(screen.queryByText('Goes to')).not.toBeInTheDocument();
  });

  it('shows the cable ID, its readings, and the pathways it threads', async () => {
    const reading = {
      id: '11111111-1111-4111-8111-111111111111',
      dropId: IDS.drop,
      testedOn: '2026-09-01',
      result: 'fail' as const,
      wiremap: 'fail' as const,
      lengthValue: 42,
      lengthUnit: 'ft' as const,
      nextDb: null,
      attenuationDb: null,
      tester: 'Fluke DSX',
      notes: '',
      createdAt: '2026-09-01T00:00:00.000Z',
    };
    const pathway = {
      id: '22222222-2222-4222-8222-222222222222',
      propertyId: IDS.property,
      name: 'Riser A',
      kind: 'conduit' as const,
      capacity: 4,
      tradeSize: '',
      notes: '',
      sortOrder: 0,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
    };
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: {
          drop: { ...drop, cableId: 'CBL-0042' },
          fromNodeName: 'Panel A',
          toNodeName: null,
          path: dropPath,
          // The second came from a tester's file, so it carries the tester's
          // clock time.
          readings: [
            reading,
            {
              ...reading,
              id: '33333333-3333-4333-8333-333333333333',
              testedOn: '2026-10-01',
              testedAt: '2026-10-01T14:03:15',
              result: 'pass' as const,
            },
          ],
          pathways: [pathway],
        },
      },
    });
    render(<App initialPath={`/drops/${IDS.drop}`} />);
    await screen.findByRole('heading', { level: 1, name: 'D-01' });
    expect(screen.getByText('Cable ID').nextElementSibling).toHaveTextContent('CBL-0042');
    // The reading shows its verdict and figures; the pathway shows its name.
    expect(screen.getByRole('region', { name: /Test readings/u })).toBeInTheDocument();
    // The verdict wears the shared status mark now: the date, then the mark's
    // own word beside its swatch.
    const readings = screen.getByRole('region', { name: /Test readings/u });
    // A typed-in reading gives its day; a tester's file its own clock's time,
    // as the tester showed it, and not the day alone.
    expect(within(readings).getByText(formatDay('2026-09-01'))).toBeInTheDocument();
    expect(
      within(readings).getByText(asRead(formatClock('2026-10-01T14:03:15'))),
    ).toBeInTheDocument();
    expect(within(readings).queryByText(formatDay('2026-10-01'))).toBeNull();
    expect(within(readings).queryByText(/2026-10-01/u)).toBeNull();
    expect(within(readings).getAllByText('Fail').length).toBeGreaterThan(0);
    // The pathways are the app's rows, each naming its kind, and the property's
    // pathways page is a link in the heading row.
    const threads = screen.getByRole('list', { name: 'Pathways this run threads' });
    // One row, which getByRole insists on.
    const row = within(threads).getByRole('listitem');
    expect(within(row).getByText('Riser A')).toBeInTheDocument();
    expect(within(row).getByText(PATHWAY_KIND_LABELS[pathway.kind])).toBeVisible();
    expect(screen.getByRole('link', { name: 'Pathways page' })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}/pathways`,
    );
  });

  it('records a reading through the form and removes an existing one', async () => {
    const reading = {
      id: '11111111-1111-4111-8111-111111111111',
      dropId: IDS.drop,
      testedOn: '2026-09-01',
      result: 'pass' as const,
      wiremap: '' as const,
      lengthValue: null,
      lengthUnit: 'ft' as const,
      nextDb: null,
      attenuationDb: null,
      tester: 'Fluke DSX',
      calibratedOn: '2026-06-01',
      notes: '',
      createdAt: '2026-09-01T00:00:00.000Z',
    };
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: {
          drop: { ...drop, cableId: 'CBL-0042' },
          fromNodeName: null,
          toNodeName: null,
          path: dropPath,
          readings: [reading],
          pathways: [],
        },
      },
      [`POST /api/drops/${IDS.drop}/readings`]: {
        status: HTTP_STATUS.CREATED,
        body: { readings: [reading], drop },
      },
      [`DELETE /api/drops/${IDS.drop}/readings/${reading.id}`]: {
        status: HTTP_STATUS.OK,
        body: { readings: [], drop },
      },
    });
    render(<App initialPath={`/drops/${IDS.drop}`} />);
    await screen.findByRole('heading', { level: 1, name: 'D-01' });

    // Record a reading through the form (including tester calibration date, V20).
    expect(screen.getByRole('list', { name: 'Tester readings' })).toHaveTextContent(/calibrated/u);
    fireEvent.click(screen.getByRole('button', { name: 'Record a reading' }));
    fireEvent.change(screen.getByLabelText('Result'), { target: { value: 'marginal' } });
    fireEvent.change(screen.getByLabelText('Tester calibrated on'), {
      target: { value: '2026-07-15' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Record a reading' }));
    await waitFor(() => {
      expect(api.calls.find((entry) => entry.method === 'POST')?.body).toMatchObject({
        result: 'marginal',
        calibratedOn: '2026-07-15',
      });
    });

    // Remove the existing reading: the row's button, named by the day it was
    // taken, opens the confirm, whose own button then runs the delete.
    const readings = screen.getByRole('list', { name: 'Tester readings' });
    const removal = `Remove the reading from ${formatDay('2026-09-01')}`;
    fireEvent.click(within(readings).getByRole('button', { name: removal }));
    expect(api.calls.some((entry) => entry.method === 'DELETE')).toBe(false);
    const confirm = screen.getByRole('dialog', { name: `${removal}?` });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((entry) => entry.method === 'DELETE')).toBe(true);
    });
  });

  it('edits the drop and can unlink the origin', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: { drop, fromNodeName: 'Panel A', toNodeName: null, path: dropPath },
      },
      [`PATCH /api/drops/${IDS.drop}`]: { status: HTTP_STATUS.OK, body: { drop } },
    });
    render(<App initialPath={`/drops/${IDS.drop}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit cable run' }));
    expect(screen.getByLabelText('Label')).toHaveValue('D-01');
    await waitFor(() => {
      expect(screen.getByLabelText('Comes from')).toHaveValue(`item:${IDS.panel}`);
    });
    fireEvent.change(screen.getByLabelText('Comes from'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Length'), { target: { value: '' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save cable run' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        label: 'D-01',
        lengthValue: null,
        fromNode: null,
      });
    });
  });
});

describe('DropPage for a field seat', () => {
  const REMOVE_READING = `Remove the reading from ${formatDay(reading.testedOn)}`;

  /** One part of the run, with one reading, as `session` sees it. */
  async function openAs(session: Record<string, unknown>, part = '') {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
      [`GET /api/drops/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: {
          drop,
          fromNodeName: null,
          toNodeName: null,
          path: dropPath,
          readings: [reading],
          pathways: [],
        },
      },
    });
    const page = render(<App initialPath={`/drops/${IDS.drop}${part}`} />);
    await screen.findByRole('heading', { level: 1, name: 'D-01' });
    return page;
  }

  it('offers a field seat the run’s facts, readings, and tester files, and removes nothing', async () => {
    const overview = await openAs(fieldSession);
    expect(await screen.findByText('No notes yet.')).toBeInTheDocument();
    expectOffered(['Edit cable run', 'Record a reading']);
    expect(screen.getByRole('list', { name: 'Tester readings' })).toBeInTheDocument();
    expectNotOffered([REMOVE_READING, 'Write a note', 'Add tag', 'Assign responsibility']);
    await openMoreActions();
    expectNotOffered(['Delete D-01']);
    overview.unmount();

    await openAs(fieldSession, '/files');
    expect(await screen.findByRole('button', { name: 'Add photo' })).toBeInTheDocument();
    expect(await screen.findByText('No files yet.')).toBeInTheDocument();
    expectOffered(['Add file']);
  });

  it('still offers an owner the reading’s removal and the run’s delete', async () => {
    const overview = await openAs(signedInSession);
    expect(await screen.findByText('No notes yet.')).toBeInTheDocument();
    expectOffered([
      'Edit cable run',
      'Record a reading',
      REMOVE_READING,
      'Write a note',
      'Add tag',
      'Assign responsibility',
    ]);
    await openMoreActions();
    expectOffered(['Delete D-01']);
    overview.unmount();

    await openAs(signedInSession, '/files');
    expect(await screen.findByText('No files yet.')).toBeInTheDocument();
    expectOffered(['Add photo', 'Add file']);
  });
});
