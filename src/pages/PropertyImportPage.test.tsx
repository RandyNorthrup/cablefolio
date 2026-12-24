// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { LINK_LIVE_CSV, LINKWARE_CSV } from '../import/fixtures/tester.ts';
import * as saveFile from '../save-file.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, IDS, property, propertyPath, room } from '../test-utils/fixtures.ts';
import { pasteAndContinue } from '../test-utils/import-page.ts';
import { openMoreActions } from '../test-utils/more-actions.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import type { propertyImportResultSchema } from '../../shared/schemas/import.ts';
import type * as z from 'zod/mini';

/** A reply as the Worker may send it: the tester-only fields can be left out. */
type ImportReply = z.input<typeof propertyImportResultSchema>;

// A property's rooms, racks, runs, and links from a spreadsheet: the page is
// reached from the property, a pasted file maps its columns to the kind's
// fields by their names, the rows go as the mapped words, a required field left
// unmapped holds the send, and the outcome reads back what was added and what
// was skipped.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PAGE = `/properties/${IDS.property}/import`;

function routes(onImport: (body: unknown) => ImportReply) {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms: [room], path: propertyPath },
    },
    [`POST /api/properties/${IDS.property}/import`]: (body: unknown) => ({
      status: HTTP_STATUS.OK,
      body: onImport(body),
    }),
  };
}

/** The rows the outcome says were left out, each with its reason. */
function skippedRows(): (string | null)[] {
  const section = screen.getByRole('region', { name: /^Skipped/u });
  const rows = within(within(section).getByRole('list', { name: 'Skipped rows' }))
    .getAllByRole('listitem')
    .map((row) => row.textContent);
  // The section's heading counts them.
  expect(within(section).getByRole('heading', { level: 3 })).toHaveTextContent(
    `Skipped${String(rows.length)}`,
  );
  return rows;
}

async function reachMapping(kind: string, text: string): Promise<void> {
  render(<App initialPath={PAGE} />);
  expect(
    await screen.findByRole('heading', { level: 1, name: /Import into Clinic/u }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('What the file holds'), { target: { value: kind } });
  await pasteAndContinue(text);
}

describe('PropertyImportPage', () => {
  it('is reached from the property page', async () => {
    fakeApi(routes(() => ({ created: 0, skipped: [], nodes: [] })));
    render(<App initialPath={`/properties/${IDS.property}`} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Clinic' })).toBeInTheDocument();
    // The page links sit behind the header's More button.
    expect(screen.queryByRole('link', { name: 'Import' })).not.toBeInTheDocument();
    await openMoreActions();
    expect(screen.getByRole('link', { name: 'Import' })).toHaveAttribute('href', PAGE);
  });

  it('maps a pasted racks file by its headers, sends the rows as words, and reads the outcome back', async () => {
    const sent: unknown[] = [];
    fakeApi(
      routes((body) => {
        sent.push(body);
        return {
          created: 1,
          skipped: [{ index: 1, reason: 'No room called "Garage" in this property' }],
          nodes: [{ id: IDS.rack, name: 'Rack B' }],
        };
      }),
    );
    await reachMapping(
      'racks',
      'Rack name,Room,Height (U),Notes\nRack B,Server closet,12,keep\nRack C,Garage,,',
    );
    // The headers named the fields; the unknown column is ignored.
    expect(screen.getByLabelText('Rack name fills')).toHaveValue('name');
    expect(screen.getByLabelText('Height (U) fills')).toHaveValue('units');
    expect(screen.getByLabelText('Notes fills')).toHaveValue('ignore');
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 rows' }));
    await waitFor(() => {
      expect(sent).toEqual([
        {
          kind: 'racks',
          rows: [
            { name: 'Rack B', room: 'Server closet', units: '12' },
            { name: 'Rack C', room: 'Garage' },
          ],
          // Pasted text names no file; the batch it lands in says so.
          fileName: '',
          // The file's own columns go too, for the Worker to tell an IT Glue or
          // Hudu export by them.
          columns: ['Rack name', 'Room', 'Height (U)', 'Notes'],
        },
      ]);
    });
    expect(
      await screen.findByRole('heading', { level: 2, name: '1 of 2 rows added as racks' }),
    ).toBeInTheDocument();
    expect(skippedRows()).toEqual(['Row 2: No room called "Garage" in this property']);
  });

  it('introduces itself in the first step only, and steps through a tester’s check before it records', async () => {
    const matched = [{ index: 0, id: IDS.drop, name: 'CBL-0001 · Desk 1', detail: 'Pass' }];
    fakeApi({
      ...routes(() => ({ created: 1, skipped: [], nodes: [], matched })),
      [`POST /api/properties/${IDS.property}/import/preview`]: {
        status: HTTP_STATUS.OK,
        body: { created: 0, skipped: [], nodes: [], preview: true, matched },
      },
    });
    render(<App initialPath={PAGE} />);
    const kind = await screen.findByLabelText('What the file holds');
    const lead = /^Rooms, racks, cable runs, or links from a spreadsheet/u;
    const steps = () =>
      within(screen.getByRole('list', { name: 'Steps' }))
        .getAllByRole('listitem')
        .map((step) => step.textContent);
    const current = () =>
      screen.getByRole('list', { name: 'Steps' }).querySelector('[aria-current="step"]')
        ?.textContent;
    // Only a tester's results are checked against the property first.
    expect(steps()).toEqual(['1Choose the file', '2Map the columns', '3Done']);
    fireEvent.change(kind, { target: { value: 'readings' } });
    expect(steps()).toEqual([
      '1Choose the file',
      '2Map the columns',
      '3Check the readings',
      '4Done',
    ]);
    expect(current()).toBe('1Choose the file');
    expect(screen.getByText(lead)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();

    await pasteAndContinue('Cable ID,Result\nCBL-0001,PASS');
    const foot = (forward: string) => {
      const back = screen.getByRole('button', { name: 'Back' });
      const on = screen.getByRole('button', { name: forward });
      // Side by side at the foot of the panel, the way forward last.
      expect(back.nextElementSibling).toBe(on);
      return { back, on };
    };
    expect(current()).toBe('2Map the columns');
    expect(screen.queryByText(lead)).toBeNull();
    fireEvent.click(foot('Check 1 row').on);
    await screen.findByRole('region', { name: 'Check the readings' });
    expect(current()).toBe('3Check the readings');
    expect(screen.queryByText(lead)).toBeNull();

    // Back is one step, not the whole way, and the file is still there at the start.
    fireEvent.click(foot('Record 1 reading').back);
    expect(current()).toBe('2Map the columns');
    fireEvent.click(foot('Check 1 row').back);
    expect(current()).toBe('1Choose the file');
    expect(screen.getByText(lead)).toBeInTheDocument();
    expect(screen.getByLabelText("Or paste the file's contents")).toHaveValue(
      'Cable ID,Result\nCBL-0001,PASS',
    );
  });

  it('holds the send until every required field is mapped', async () => {
    fakeApi(routes(() => ({ created: 0, skipped: [], nodes: [] })));
    await reachMapping('rooms', 'Label,Floor\nCloset,2');
    expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeDisabled();
    expect(screen.getByText(/Every row needs Room name/u)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Label fills'), { target: { value: 'name' } });
    expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeEnabled();
  });

  it('reads a chosen file, names it in the summary, and numbers a column with no header', async () => {
    fakeApi(routes(() => ({ created: 0, skipped: [], nodes: [] })));
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: /Import into Clinic/u });
    // A kind the select does not offer changes nothing.
    const kind = screen.getByLabelText('What the file holds');
    fireEvent.change(kind, { target: { value: 'bogus' } });
    expect(kind).toHaveValue('rooms');
    fireEvent.change(screen.getByLabelText('File'), {
      target: { files: [new File(['Room name,\nCloset,2'], 'rooms.csv', { type: 'text/csv' })] },
    });
    // What was chosen is read back beside the button that opens the picker.
    await waitFor(() => {
      expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent(
        /^rooms\.csv$/u,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByText(/1 row read from rooms\.csv/u)).toBeInTheDocument();
    expect(screen.getByLabelText('Column 2 fills')).toHaveValue('ignore');
    // Each head reads the file's own name for the column, over the picker of
    // what it fills: nothing, or one of the kind's fields, the needed ones marked.
    const head = screen.getByRole('columnheader', { name: /^Room name/u });
    const picker = within(head).getByRole('combobox', { name: 'Room name fills' });
    expect(picker).toHaveValue('name');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(expect.arrayContaining(['Ignore', 'Room name (required)', 'Floor']));
  });

  it('previews the first rows only, refuses a file over the row limit, and names each missing field', async () => {
    fakeApi(routes(() => ({ created: 0, skipped: [], nodes: [] })));
    const rows = Array.from({ length: 501 }, (_, index) => `R${String(index)}`);
    await reachMapping('rooms', ['Room name', ...rows].join('\n'));
    expect(screen.getByText('…and 491 more rows.')).toBeInTheDocument();
    expect(screen.getByText(/At most 500 rows in one import/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 501 rows' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.change(screen.getByLabelText('What the file holds'), { target: { value: 'links' } });
    fireEvent.change(screen.getByLabelText("Or paste the file's contents"), {
      target: { value: 'From,To\nCore switch,Panel A' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText(/Every row needs Device A and Device B: map a column to each first/u),
    ).toBeInTheDocument();
  });

  it('shows why an import was refused, and offers another file once one has landed', async () => {
    let refuse = true;
    fakeApi({
      ...routes(() => ({ created: 1, skipped: [], nodes: [{ id: IDS.room, name: 'Closet' }] })),
      [`POST /api/properties/${IDS.property}/import`]: () =>
        refuse
          ? {
              status: HTTP_STATUS.BAD_REQUEST,
              body: { error: 'validation', message: 'Rows are malformed' },
            }
          : {
              status: HTTP_STATUS.OK,
              body: { created: 1, skipped: [], nodes: [{ id: IDS.room, name: 'Closet' }] },
            },
    });
    await reachMapping('rooms', 'Room name\nCloset');
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 row' }));
    expect(await screen.findByText(/Rows are malformed/u)).toBeInTheDocument();
    refuse = false;
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 row' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: '1 of 1 row added as rooms' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^Skipped/u })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Skipped rows' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Import another file' }));
    expect(screen.getByLabelText('What the file holds')).toBeInTheDocument();
  });

  it('checks a LinkWare file against the property before recording, then records the matched rows', async () => {
    const previews: unknown[] = [];
    const imports: unknown[] = [];
    const matched = [
      { index: 0, id: IDS.drop, name: 'CBL-0001 · Desk 1', detail: 'Pass · 2026-10-01 14:03:15' },
      { index: 2, id: IDS.drop, name: 'CBL-0003 · Desk 3', detail: 'Marginal · 2026-10-13 09:12' },
    ];
    const skipped = [
      {
        index: 1,
        reason: 'Already recorded: CBL-0002 has a reading from 2026-10-01 14:05:40',
        duplicate: true as const,
      },
      { index: 3, reason: 'No run with cable ID "CBL-0099" in this property' },
    ];
    fakeApi({
      ...routes((body) => {
        imports.push(body);
        return { created: 2, skipped, nodes: [], matched };
      }),
      [`POST /api/properties/${IDS.property}/import/preview`]: (body: unknown) => {
        previews.push(body);
        return {
          status: HTTP_STATUS.OK,
          body: { created: 0, skipped, nodes: [], preview: true, matched },
        };
      },
    });
    await reachMapping('readings', LINKWARE_CSV);
    // The tester's own headers mapped themselves; the 13th of the month settles the order.
    expect(screen.getByLabelText('Main S/N fills')).toHaveValue('testerSerial');
    expect(screen.getByLabelText('Headroom fills')).toHaveValue('nextDb');
    expect(screen.getByLabelText('Dates in the file')).toHaveValue('mdy');
    expect(screen.getByText(/The file’s own dates settle it: month first/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Import/u })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check 4 rows' }));
    // Each group's heading counts its rows.
    expect(await screen.findByRole('region', { name: /^To record\s?2$/u })).toBeInTheDocument();
    // Nothing is written by the check: the import route has not been called.
    expect(imports).toEqual([]);
    expect(previews).toEqual([
      expect.objectContaining({
        kind: 'readings',
        dateOrder: 'mdy',
        rows: expect.arrayContaining([
          expect.objectContaining({ cableId: 'CBL-0001', lengthUnit: 'ft', result: 'PASS' }),
        ]),
      }),
    ]);
    expect(screen.getByText('CBL-0001 · Desk 1 — Pass · 2026-10-01 14:03:15')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /^Not recorded\s?1$/u })).toHaveTextContent(
      'Row 4: No run with cable ID "CBL-0099" in this property',
    );
    expect(screen.getByRole('region', { name: /^Already recorded\s?1$/u })).toHaveTextContent(
      'Row 2: Already recorded: CBL-0002',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Record 2 readings' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: '2 of 4 rows added as tester results' }),
    ).toBeInTheDocument();
    expect(skippedRows()).toEqual([
      'Row 2: Already recorded: CBL-0002 has a reading from 2026-10-01 14:05:40',
      'Row 4: No run with cable ID "CBL-0099" in this property',
    ]);
    expect(imports).toEqual([previews[0]]);
  });

  it('reads a Link-Live file day first from its own dates, and lets the person say otherwise', async () => {
    const previews: unknown[] = [];
    fakeApi({
      ...routes(() => ({ created: 0, skipped: [], nodes: [] })),
      [`POST /api/properties/${IDS.property}/import/preview`]: (body: unknown) => {
        previews.push(body);
        return {
          status: HTTP_STATUS.OK,
          body: {
            created: 0,
            skipped: [{ index: 0, reason: 'No run with cable ID "CBL-0004" in this property' }],
            nodes: [],
            preview: true,
            matched: [],
          },
        };
      },
    });
    await reachMapping('readings', LINK_LIVE_CSV);
    expect(screen.getByLabelText('Dates in the file')).toHaveValue('dmy');
    fireEvent.change(screen.getByLabelText('Dates in the file'), { target: { value: 'mdy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check 2 rows' }));
    expect(
      await screen.findByText('No row matches a run of this property — check the Cable ID column.'),
    ).toBeInTheDocument();
    expect(previews).toEqual([expect.objectContaining({ dateOrder: 'mdy' })]);
    expect(screen.getByRole('button', { name: 'Record 0 readings' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Dates in the file')).toHaveValue('mdy');
  });

  it('exports planned cable IDs to the tester and shows untested run reconciliation', async () => {
    const saved: { blob: Blob; name: string }[] = [];
    vi.spyOn(saveFile, 'saveBlob').mockImplementation((blob, name) => {
      saved.push({ blob, name });
    });
    const reconciliation = {
      totalRuns: 2,
      matchedInFile: 1,
      withoutCableId: 0,
      stillUntested: [
        { id: IDS.drop, cableId: 'CBL-0009', label: 'Conference', roomName: 'Server closet' },
      ],
    };
    fakeApi({
      ...routes(() => ({
        created: 1,
        skipped: [],
        nodes: [{ id: IDS.drop, name: 'CBL-0001' }],
        reconciliation,
      })),
      [`POST /api/properties/${IDS.property}/import/preview`]: {
        status: HTTP_STATUS.OK,
        body: {
          created: 0,
          skipped: [],
          nodes: [{ id: IDS.drop, name: 'CBL-0001' }],
          preview: true,
          matched: [
            {
              index: 0,
              id: IDS.drop,
              name: 'CBL-0001',
              detail: 'Pass · 2026-10-01 · cal. 2026-06-01',
            },
          ],
          reconciliation,
        },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}/import`} />);
    fireEvent.change(await screen.findByLabelText('What the file holds'), {
      target: { value: 'readings' },
    });
    expect(screen.getByRole('region', { name: 'Send cable IDs to tester' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tester export format'), {
      target: { value: 'linklive' },
    });
    fireEvent.click(screen.getByLabelText('Untested and failed runs only'));
    fireEvent.click(await screen.findByRole('button', { name: 'Download cable IDs' }));
    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toBe('clinic-linklive-cable-ids.csv');
    expect(await saved[0]?.blob.text()).toContain('Cable ID,Name,Location,Media');

    await pasteAndContinue(
      'Cable ID,Date / Time,Result,Calibration Date\nCBL-0001,2026-10-01 09:00,PASS,2026-06-01',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check 1 row' }));
    const rec = await screen.findByRole('region', { name: /^Still untested\s?1$/u });
    expect(rec).toHaveTextContent('1 of 2 runs with cable IDs covered by this file');
    expect(within(rec).getByRole('listitem')).toHaveTextContent(
      'CBL-0009 · Conference (Server closet)',
    );
    expect(within(rec).getByRole('link', { name: 'CBL-0009' })).toHaveAttribute(
      'href',
      `/drops/${IDS.drop}`,
    );
  });
});
