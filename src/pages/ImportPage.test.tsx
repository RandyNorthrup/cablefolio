// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import { HTTP_STATUS, IMPORT_MAX_ROWS } from '../../shared/constants.ts';
import {
  type ImportRequest,
  importRequestSchema,
  type ImportResult,
} from '../../shared/schemas/import.ts';
import { App } from '../App.tsx';
import { FING_CSV } from '../import/fixtures/fing.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { ap, baseRoutes, IDS, room, roomPath } from '../test-utils/fixtures.ts';
import { pasteAndContinue } from '../test-utils/import-page.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const result: ImportResult = {
  created: 2,
  skipped: [{ index: 1, reason: 'MAC address aa:bb:cc:00:00:02 is already on Core switch' }],
  items: [
    { id: IDS.ap, name: 'Gateway' },
    { id: IDS.switchItem, name: 'AP 1' },
  ],
  batchId: null,
  proposed: 0,
};

function routes(onImport: (body: ImportRequest) => ImportResult = () => result) {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/rooms/${IDS.room}`]: {
      status: HTTP_STATUS.OK,
      body: { room, rooms: [], racks: [], items: [ap], drops: [], path: roomPath },
    },
    [`POST /api/rooms/${IDS.room}/import`]: (body: unknown) => ({
      status: HTTP_STATUS.OK,
      body: onImport(z.parse(importRequestSchema, body)),
    }),
  };
}

/** Paste text, pick a source, and reach the mapping step. */
async function reachMapping(text: string, source = 'fing'): Promise<void> {
  render(<App initialPath={`/rooms/${IDS.room}/import`} />);
  expect(
    await screen.findByRole('heading', { level: 1, name: /Import devices into Server closet/u }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Source'), { target: { value: source } });
  await pasteAndContinue(text);
}

describe('ImportPage', () => {
  it('is reached from the room page beside the add button', async () => {
    fakeApi(routes());
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Server closet' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Import devices' })).toHaveAttribute(
      'href',
      `/rooms/${IDS.room}/import`,
    );
  });

  it('maps a pasted Fing export, lets the type of a row be changed, imports, and lists the outcome', async () => {
    const sent: ImportRequest[] = [];
    fakeApi(
      routes((body) => {
        sent.push(body);
        return result;
      }),
    );
    await reachMapping(FING_CSV);

    // The preset put each column on a field, and the first ten rows are shown.
    expect(screen.getByLabelText('IP Address fills')).toHaveValue('ipAddress');
    expect(screen.getByLabelText('MAC Address fills')).toHaveValue('macAddress');
    expect(screen.getByLabelText('Vendor fills')).toHaveValue('make');
    expect(screen.getByLabelText('Device Type fills')).toHaveValue('type');
    expect(screen.getByLabelText('Hostname fills')).toHaveValue('name');
    expect(screen.getByText(/8 rows and 7 columns in the pasted text/u)).toBeInTheDocument();
    expect(screen.getAllByLabelText(/^Type for row/u)).toHaveLength(8);
    expect(screen.getByLabelText('Type for row 1')).toHaveValue('router');
    expect(screen.getByLabelText('Type for row 3')).toHaveValue('access_point');
    expect(screen.getByLabelText('Type for row 8')).toHaveValue('other');
    expect(screen.getByText(/MAC address "not a mac" is not one/u)).toBeInTheDocument();

    // A column can be re-pointed and a row's type overridden.
    fireEvent.change(screen.getByLabelText('Hostname fills'), { target: { value: 'extra' } });
    fireEvent.change(screen.getByLabelText('Type for row 8'), { target: { value: 'controller' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import 8 devices' }));

    expect(
      await screen.findByRole('heading', { name: '2 devices added from 8 rows' }),
    ).toBeInTheDocument();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.source).toBe('fing');
    // The file's own columns go with the rows, as read, for the Worker to tell
    // an IT Glue or Hudu export by them.
    expect(sent[0]?.columns).toHaveLength(7);
    expect(sent[0]?.columns).toEqual(
      expect.arrayContaining(['IP Address', 'MAC Address', 'Vendor']),
    );
    expect(sent[0]?.rows).toHaveLength(8);
    expect(sent[0]?.rows[0]).toEqual({
      type: 'router',
      name: 'Gateway',
      make: 'Ubiquiti Networks',
      model: 'UDM-Pro',
      serial: '',
      ipAddress: '10.0.0.1',
      macAddress: 'aa:bb:cc:00:00:01',
      firmware: '',
      ssid: '',
      details: {},
      extras: [{ key: 'Hostname', value: 'udm' }],
    });
    expect(sent[0]?.rows[7]).toMatchObject({ type: 'controller', name: 'Mystery box' });

    const added = screen.getByRole('list', { name: 'Added' });
    expect(within(added).getByRole('link', { name: 'Gateway' })).toHaveAttribute(
      'href',
      `/items/${IDS.ap}`,
    );
    expect(
      within(screen.getByRole('list', { name: 'Skipped' })).getByRole('listitem'),
    ).toHaveTextContent('Row 2: MAC address aa:bb:cc:00:00:02 is already on Core switch');
    expect(screen.getByRole('link', { name: 'Go to Server closet' })).toHaveAttribute(
      'href',
      `/rooms/${IDS.room}`,
    );
  });

  it('reads a chosen file', async () => {
    fakeApi(routes());
    render(<App initialPath={`/rooms/${IDS.room}/import`} />);
    const input = await screen.findByLabelText('File');
    // What was chosen is read back beside the button that opens the picker.
    const chosen = within(screen.getByRole('main')).getByRole('status');
    expect(chosen).toHaveTextContent(/^No file chosen$/u);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.change(input, {
      target: { files: [new File(['Name,IP\nCam,10.0.0.9'], 'scan.csv', { type: 'text/csv' })] },
    });
    await waitFor(() => {
      expect(chosen).toHaveTextContent(/^scan\.csv$/u);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/1 row and 2 columns in scan.csv/u)).toBeInTheDocument();
    expect(screen.getByLabelText('IP fills')).toHaveValue('ipAddress');
  });

  it('introduces itself in the first step only, with Back and the way forward at the foot', async () => {
    fakeApi(routes());
    render(<App initialPath={`/rooms/${IDS.room}/import`} />);
    await screen.findByLabelText('Source');
    const steps = () => screen.getByRole('list', { name: 'Steps' });
    expect(
      within(steps())
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual(['1Choose the file', '2Map the columns', '3Done']);
    // A step behind the current one wears a check in place of its number.
    const current = () => steps().querySelector('[aria-current="step"]')?.textContent;
    const lead = /^Read devices from a scan or an inventory export, once\./u;
    /** The step's panel, its table or its form, and the buttons under that. */
    const foot = (panel: HTMLElement, above: HTMLElement) =>
      within(panel)
        .getAllByRole('button')
        .filter(
          (button) =>
            above.compareDocumentPosition(button) === Node.DOCUMENT_POSITION_FOLLOWING &&
            button.textContent !== '',
        )
        .map((button) => button.textContent);

    const pick = screen.getByRole('region', { name: 'Choose the file' });
    expect(current()).toBe('1Choose the file');
    expect(within(pick).getByText(lead)).toBeInTheDocument();
    // There is nothing to go back to yet, so the way forward is alone.
    const paste = within(pick).getByLabelText("Or paste the file's contents");
    expect(foot(pick, paste)).toEqual(['Continue']);

    await pasteAndContinue('Name,MAC\nCam,aa:bb:cc:dd:ee:ff');
    const map = screen.getByRole('region', { name: 'Map the columns' });
    expect(current()).toBe('2Map the columns');
    expect(screen.queryByText(lead)).toBeNull();
    expect(foot(map, within(map).getByRole('table'))).toEqual(['Back', 'Import 1 device']);

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(current()).toBe('1Choose the file');
    expect(screen.getByText(lead)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 1 device' }));
    await screen.findByRole('list', { name: 'Added' });
    expect(current()).toBe('3Done');
    expect(screen.queryByText(lead)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('heads each preview column with the file’s name for it and a picker of what it fills', async () => {
    fakeApi(routes());
    await reachMapping('Name,Asset\nCam,A-17', 'generic');
    const table = screen.getByRole('table');
    const heads = within(table).getAllByRole('columnheader').slice(0, 3);
    expect(heads[0]).toHaveTextContent(/^Row$/u);
    // Each head reads the file's own name, over the picker of the field it fills.
    for (const [index, name, value] of [
      [1, 'Name', 'name'],
      [2, 'Asset', 'ignore'],
    ] as const) {
      const head = heads[index]!;
      expect(within(head).getByText(name, { selector: 'span' })).toBeInTheDocument();
      const picker = within(head).getByRole('combobox', { name: `${name} fills` });
      expect(picker).toHaveValue(value);
      expect(
        within(picker)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(expect.arrayContaining(['Name', 'IP address', 'MAC address']));
    }
    // Pointing one elsewhere leaves the other, and the rows under both, alone.
    fireEvent.change(screen.getByLabelText('Asset fills'), { target: { value: 'serial' } });
    expect(screen.getByLabelText('Asset fills')).toHaveValue('serial');
    expect(screen.getByLabelText('Name fills')).toHaveValue('name');
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('CamA-17');
  });

  it('says why a file cannot be read and stays on the first step', async () => {
    fakeApi(routes());
    render(<App initialPath={`/rooms/${IDS.room}/import`} />);
    await screen.findByLabelText('Source');
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'unifi' } });
    fireEvent.change(screen.getByLabelText("Or paste the file's contents"), {
      target: { value: '{"meta":{}}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/No devices found/u);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('refuses to send more rows than one import takes, and offers every row on request', async () => {
    fakeApi(routes());
    const lines = Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, at) => `Cam ${String(at)}`);
    await reachMapping(['Name', ...lines].join('\n'), 'generic');
    expect(screen.getAllByLabelText(/^Type for row/u)).toHaveLength(10);
    expect(screen.getByRole('alert')).toHaveTextContent(
      `This file has ${String(IMPORT_MAX_ROWS + 1)} rows; an import takes at most ${String(IMPORT_MAX_ROWS)}.`,
    );
    expect(screen.getByRole('button', { name: /^Import /u })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Show all rows' }));
    expect(screen.getAllByLabelText(/^Type for row/u)).toHaveLength(IMPORT_MAX_ROWS + 1);
  });

  it('refuses a header with no rows, goes back to the file, and starts over after an import', async () => {
    fakeApi(routes());
    await reachMapping('Name,MAC\n', 'generic');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The file has a header row but no devices under it.',
    );
    expect(screen.getByRole('button', { name: 'Import 0 devices' })).toBeDisabled();

    // Back keeps the text so it can be fixed rather than pasted again.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    const paste = screen.getByLabelText("Or paste the file's contents");
    expect(paste).toHaveValue('Name,MAC\n');
    fireEvent.change(paste, { target: { value: 'Name,MAC\nCam,aa:bb:cc:dd:ee:ff' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 1 device' }));
    expect(await screen.findByRole('list', { name: 'Added' })).toBeInTheDocument();

    // Another file starts from a clean first step.
    fireEvent.click(screen.getByRole('button', { name: 'Import another file' }));
    expect(screen.getByLabelText("Or paste the file's contents")).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('keys columns that read alike, numbers a blank header, and reports an import that added nothing', async () => {
    fakeApi(routes(() => ({ created: 0, skipped: [], items: [], batchId: null, proposed: 0 })));
    await reachMapping('Name,Name,\nCam,Cam 2,x', 'generic');
    expect(screen.getAllByLabelText('Name fills')).toHaveLength(2);
    expect(screen.getByLabelText('Column 3 fills')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 device' }));
    expect(await screen.findByText('0 devices added from 1 row')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Added' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Skipped' })).toBeNull();
  });

  it('shows the server’s refusal beside the import button', async () => {
    fakeApi({
      ...routes(),
      [`POST /api/rooms/${IDS.room}/import`]: {
        status: HTTP_STATUS.TOO_MANY_REQUESTS,
        body: { error: 'rate_limited', message: 'Too many imports in a short time' },
      },
    });
    await reachMapping('Name,MAC\nCam,aa:bb:cc:dd:ee:ff', 'generic');
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 device' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Too many imports in a short time');
    });
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('previews added/changed/missing counts and sends reconcile: true when toggled', async () => {
    let sent: ImportRequest | undefined;
    fakeApi(
      routes((body) => {
        sent = body;
        return {
          created: 1,
          skipped: [],
          items: [{ id: IDS.ap, name: 'Cam' }],
          batchId: '99999999-9999-4999-8999-999999999999',
          proposed: 1,
          missing: 1,
        };
      }),
    );
    await reachMapping('Name,MAC\nCam,aa:bb:cc:dd:ee:99', 'generic');
    fireEvent.click(
      screen.getByLabelText(
        'Reconcile against property (flag installed devices missing from this export)',
      ),
    );
    expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent(/1 added/u);
    fireEvent.click(screen.getByRole('button', { name: 'Reconcile 1 device' }));
    expect(
      await screen.findByText(/1 installed device was missing from the export/u),
    ).toBeInTheDocument();
    expect(sent?.reconcile).toBe(true);
  });
});
