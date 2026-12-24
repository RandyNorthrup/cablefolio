// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, PRESET_IMPORT_MAX } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { presetPicturePath } from '../api/item-presets.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInEmptyRoutes, signedInSession } from '../test-utils/fixtures.ts';
import type { ItemPreset } from '../../shared/schemas/item-preset.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-09-06T00:00:00.000Z';
const MINE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const THEIRS_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_ACCOUNT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const mine: ItemPreset = {
  id: MINE_ID,
  name: 'UniFi USW-24-PoE',
  type: 'switch',
  make: 'Ubiquiti',
  model: 'USW-24-PoE',
  units: 1,
  details: { portCount: 24, poe: true, managed: true },
  extras: [],
  pictureUpdatedAt: null,
  saleEnds: null,
  supportEnds: null,
  createdBy: IDS.owner,
  username: 'randy',
  displayName: '',
  createdAt: AT,
  updatedAt: AT,
};

const theirs: ItemPreset = {
  ...mine,
  id: THEIRS_ID,
  name: 'Aruba AP-515',
  type: 'access_point',
  make: 'Aruba',
  model: 'AP-515',
  units: null,
  details: { ssids: 'Corp' },
  pictureUpdatedAt: null,
  saleEnds: null,
  supportEnds: null,
  createdBy: OTHER_ACCOUNT,
  username: 'sam',
  displayName: 'Sam Rivera',
};

function routes(presets: readonly ItemPreset[] = [mine, theirs]) {
  return {
    ...signedInEmptyRoutes(),
    'GET /api/presets': { status: HTTP_STATUS.OK, body: { presets } },
  };
}

/** The presets page as the signed-in owner. */
async function openPage(presets?: readonly ItemPreset[]) {
  const api = fakeApi(routes(presets));
  render(<App initialPath="/presets" />);
  await screen.findByRole('heading', { level: 1, name: 'Presets' });
  return api;
}

/** A library file of `count` switches, each named by its place. */
function bigLibrary(count: number): File {
  const presets = Array.from({ length: count }, (_, index) => ({
    name: `Switch ${String(index + 1)}`,
    type: 'switch',
    make: 'X',
    model: `M${String(index + 1)}`,
    units: 1,
    details: {},
    extras: [],
  }));
  return new File([JSON.stringify({ presets })], 'library.json', { type: 'application/json' });
}

/** The Worker's import: refuses a request past the limit, makes everything else. */
function importRoute(failSecond = false): FakeHandler {
  let calls = 0;
  return (body: unknown) => {
    calls += 1;
    const { presets } = body as { presets: { name: string }[] };
    if (presets.length > PRESET_IMPORT_MAX) {
      return {
        status: HTTP_STATUS.BAD_REQUEST,
        body: { error: 'validation_failed', message: 'Too many presets' },
      };
    }
    if (failSecond && calls === 2) {
      return {
        status: HTTP_STATUS.SERVICE_UNAVAILABLE,
        body: { error: 'internal_error', message: 'The database is busy.' },
      };
    }
    return {
      status: HTTP_STATUS.CREATED,
      body: { created: presets.map((preset) => ({ ...mine, name: preset.name })), skipped: [] },
    };
  };
}

async function importFile(file: File): Promise<HTMLElement> {
  render(<App initialPath="/presets" />);
  await screen.findByRole('heading', { level: 1, name: 'Presets' });
  fireEvent.click(screen.getByRole('button', { name: 'Import presets' }));
  const form = screen.getByRole('form', { name: 'Import presets' });
  fireEvent.change(within(form).getByLabelText('Library file'), { target: { files: [file] } });
  await within(form).findByText(/presets ready from library\.json/u);
  fireEvent.submit(form);
  return form;
}

describe('PresetsPage', () => {
  it('lists every preset with its model and who made it, by display name when there is one', async () => {
    await openPage();
    const list = await screen.findByRole('list', { name: 'Device presets' });
    const rows = within(list).getAllByRole('listitem');
    // The rows keep the order the Worker sent, which is by name.
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Switch · Ubiquiti USW-24-PoE · 1U');
    expect(rows[0]).toHaveTextContent('Made by randy');
    expect(rows[1]).toHaveTextContent('Aruba AP-515');
    // A preset without a height says nothing about one.
    expect(rows[1]).toHaveTextContent('Access point · Aruba AP-515');
    expect(rows[1]).not.toHaveTextContent(/\d+U/u);
    // Named as every page names people: the display name, else the username.
    expect(rows[1]).toHaveTextContent('Made by Sam Rivera');
    expect(rows[1]).not.toHaveTextContent('Made by sam');
  });

  it('says so when there is nothing saved yet', async () => {
    await openPage([]);
    expect(await screen.findByText(/No presets yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Device presets' })).not.toBeInTheDocument();
  });

  it('adds a preset with the details of its own type', async () => {
    const api = await openPage([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Add preset' }));
    const form = screen.getByRole('form', { name: 'Add preset' });
    fireEvent.change(within(form).getByLabelText('Preset name'), {
      target: { value: 'UniFi USW-48' },
    });
    fireEvent.change(within(form).getByLabelText('Make'), { target: { value: 'Ubiquiti' } });
    fireEvent.change(within(form).getByLabelText('Model'), { target: { value: 'USW-48' } });
    fireEvent.change(within(form).getByLabelText('Height (U)'), { target: { value: '1' } });
    // The type's own fields are the ones the item form shows.
    fireEvent.change(within(form).getByLabelText('Port count'), { target: { value: '48' } });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    });
    expect(api.calls.find((call) => call.method === 'POST')).toMatchObject({
      path: '/api/presets',
      body: {
        name: 'UniFi USW-48',
        type: 'switch',
        make: 'Ubiquiti',
        model: 'USW-48',
        units: 1,
        details: { portCount: 48 },
      },
    });
  });

  it('edits a preset in place, sending its details with the type they belong to', async () => {
    const api = await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit UniFi USW-24-PoE' }));
    const form = screen.getByRole('form', { name: 'Save preset' });
    expect(within(form).getByLabelText('Preset name')).toHaveValue('UniFi USW-24-PoE');
    expect(within(form).getByLabelText('Port count')).toHaveValue('24');
    fireEvent.change(within(form).getByLabelText('Model'), {
      target: { value: 'USW-24-PoE Gen2' },
    });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
    expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
      path: `/api/presets/${MINE_ID}`,
      body: { name: 'UniFi USW-24-PoE', type: 'switch', model: 'USW-24-PoE Gen2' },
    });
  });

  it('records the model’s end of sale and end of support, and lists them', async () => {
    const api = await openPage([{ ...mine, supportEnds: '2027-01-31' }, theirs]);
    const name = await screen.findByText('UniFi USW-24-PoE');
    const row = name.closest('li');
    // A model's vendor date reads as the locale writes a day, as its devices'
    // do.
    expect(row).toHaveTextContent(`Support ends ${formatDay('2027-01-31')}`);
    expect(row).not.toHaveTextContent('2027-01-31');
    expect(row).not.toHaveTextContent('End of sale');
    fireEvent.click(screen.getByRole('button', { name: 'Edit UniFi USW-24-PoE' }));
    const form = screen.getByRole('form', { name: 'Save preset' });
    expect(within(form).getByLabelText('End of support')).toHaveValue('2027-01-31');
    fireEvent.change(within(form).getByLabelText('End of sale'), {
      target: { value: '2025-06-30' },
    });
    fireEvent.change(within(form).getByLabelText('End of support'), { target: { value: '' } });
    fireEvent.submit(form);

    // Clearing a date sends null, so the preset stops dating its model.
    await waitFor(() => {
      const patch = api.calls.find((call) => call.method === 'PATCH');
      expect(patch?.body).toMatchObject({ saleEnds: '2025-06-30', supportEnds: null });
    });
  });

  it('removes a preset only after the confirm', async () => {
    const api = await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove UniFi USW-24-PoE' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    const confirm = screen.getByRole('dialog', { name: 'Remove preset' });
    expect(confirm).toHaveTextContent('UniFi USW-24-PoE');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/presets/${MINE_ID}`,
      );
    });
  });

  it('imports a library file, showing what is ready before and what was made and skipped after', async () => {
    const api = fakeApi({
      ...routes(),
      'POST /api/presets/import': {
        status: HTTP_STATUS.CREATED,
        body: {
          created: [theirs],
          skipped: [{ name: 'Dup', reason: 'A preset called "Dup" already exists' }],
        },
      },
    });
    render(<App initialPath="/presets" />);
    await screen.findByRole('heading', { level: 1, name: 'Presets' });
    expect(screen.getByRole('link', { name: 'Download presets' })).toHaveAttribute(
      'href',
      '/api/presets/library.json',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Import presets' }));
    const form = screen.getByRole('form', { name: 'Import presets' });
    const library = {
      presets: [
        {
          name: 'Aruba AP-515',
          type: 'access_point',
          make: 'Aruba',
          model: 'AP-515',
          units: null,
          details: {},
          extras: [],
        },
        { name: 'Dup', type: 'switch', make: 'X', model: 'Y', units: 1, details: {}, extras: [] },
        {
          name: 'Broken',
          type: 'switch',
          make: 'X',
          model: 'Y',
          units: 0.3,
          details: {},
          extras: [],
        },
      ],
    };
    fireEvent.change(within(form).getByLabelText('Library file'), {
      target: {
        files: [new File([JSON.stringify(library)], 'presets.json', { type: 'application/json' })],
      },
    });
    expect(
      await within(form).findByText(/2 presets ready from presets\.json/u),
    ).toBeInTheDocument();
    expect(within(form).getByRole('list', { name: 'Entries left out' })).toHaveTextContent(
      'Broken: units',
    );
    fireEvent.submit(form);
    expect(await within(form).findByText(/Imported 1; skipped 1/u)).toBeInTheDocument();
    expect(within(form).getByRole('list', { name: 'Presets skipped' })).toHaveTextContent(
      'Dup: A preset called "Dup" already exists',
    );
    const sent = api.calls.find((call) => call.path === '/api/presets/import')?.body as {
      presets: { name: string }[];
    };
    expect(sent.presets.map((preset) => preset.name)).toEqual(['Aruba AP-515', 'Dup']);
  });

  describe('a library past one request’s limit', () => {
    it('sends it in parts the Worker takes, in order, and reports every preset made', async () => {
      const count = PRESET_IMPORT_MAX + 1;
      const api = fakeApi({ ...routes(), 'POST /api/presets/import': importRoute() });
      const form = await importFile(bigLibrary(count));
      expect(await within(form).findByText(`Imported ${String(count)}.`)).toBeInTheDocument();
      const sent = api.calls
        .filter((call) => call.path === '/api/presets/import')
        .map((call) => (call.body as { presets: { name: string }[] }).presets);
      expect(sent.map((part) => part.length)).toEqual([PRESET_IMPORT_MAX, 1]);
      expect(sent.at(-1)?.[0]?.name).toBe(`Switch ${String(count)}`);
    });

    it('says what was not sent when a later part fails, keeping what the first made', async () => {
      fakeApi({ ...routes(), 'POST /api/presets/import': importRoute(true) });
      const form = await importFile(bigLibrary(PRESET_IMPORT_MAX + 1));
      expect(
        await within(form).findByText(`Imported ${String(PRESET_IMPORT_MAX)}.`),
      ).toBeInTheDocument();
      expect(
        within(form).getByText(
          /^1 preset was not sent: The database is busy\. Import the file again for the rest;/u,
        ),
      ).toBeInTheDocument();
    });
  });

  it('refuses a NetBox file until a device type is chosen, then maps its interfaces', async () => {
    fakeApi(routes());
    render(<App initialPath="/presets" />);
    await screen.findByRole('heading', { level: 1, name: 'Presets' });
    fireEvent.click(screen.getByRole('button', { name: 'Import presets' }));
    const form = screen.getByRole('form', { name: 'Import presets' });
    const netbox = {
      manufacturer: 'Ubiquiti',
      model: 'USW-Lite-8-PoE',
      u_height: 0,
      interfaces: Array.from({ length: 8 }, (_, index) => ({ name: `Port ${String(index + 1)}` })),
    };
    fireEvent.change(within(form).getByLabelText('Library file'), {
      target: {
        files: [new File([JSON.stringify(netbox)], 'usw.json', { type: 'application/json' })],
      },
    });
    expect(await within(form).findByRole('alert')).toHaveTextContent('choose the type');
    expect(within(form).getByRole('button', { name: 'Import presets' })).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Device type for a NetBox file'), {
      target: { value: 'switch' },
    });
    expect(
      await within(form).findByText(/1 preset ready from usw\.json \(NetBox device types\)/u),
    ).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Import presets' })).toBeEnabled();
  });

  it('names a preset whose maker’s account is gone, and reports an import that skipped nothing', async () => {
    const api = fakeApi({
      ...routes([{ ...theirs, username: '' }]),
      'POST /api/presets/import': {
        status: HTTP_STATUS.CREATED,
        body: { created: [mine], skipped: [] },
      },
    });
    render(<App initialPath="/presets" />);
    await screen.findByRole('heading', { level: 1, name: 'Presets' });
    const list = await screen.findByRole('list', { name: 'Device presets' });
    expect(within(list).getByRole('listitem')).toHaveTextContent('Made by a removed account');
    fireEvent.click(screen.getByRole('button', { name: 'Import presets' }));
    const form = screen.getByRole('form', { name: 'Import presets' });
    const library = {
      presets: [
        {
          name: 'UniFi USW-24-PoE',
          type: 'switch',
          make: 'Ubiquiti',
          model: 'USW-24-PoE',
          units: 1,
          details: {},
          extras: [],
        },
      ],
    };
    fireEvent.change(within(form).getByLabelText('Library file'), {
      target: {
        files: [new File([JSON.stringify(library)], 'one.json', { type: 'application/json' })],
      },
    });
    expect(await within(form).findByText(/1 preset ready from one\.json/u)).toBeInTheDocument();
    fireEvent.submit(form);
    expect(await within(form).findByText('Imported 1.')).toBeInTheDocument();
    expect(within(form).queryByRole('list', { name: 'Presets skipped' })).toBeNull();
    expect(api.calls.some((call) => call.path === '/api/presets/import')).toBe(true);
  });

  it('offers no edit or remove on someone else’s preset to a plain user', async () => {
    fakeApi({
      ...routes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user' },
      },
    });
    render(<App initialPath="/presets" />);
    await screen.findByRole('list', { name: 'Device presets' });
    // The signed-in account made the switch, so that one is still theirs to change.
    expect(screen.getByRole('button', { name: 'Edit UniFi USW-24-PoE' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Aruba AP-515' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Aruba AP-515' })).not.toBeInTheDocument();
  });
});

describe('a preset’s product picture', () => {
  const pictured: ItemPreset = { ...mine, pictureUpdatedAt: AT };
  /** The bytes the picture route serves, and how they reach an `<img>`. */
  const PICTURE_BYTES = 'png-bytes';
  const PICTURE_SRC = `data:image/png;base64,${btoa(PICTURE_BYTES)}`;
  const servesPicture = {
    [`GET ${presetPicturePath(pictured)}`]: {
      status: HTTP_STATUS.OK,
      text: PICTURE_BYTES,
      contentType: 'image/png',
    },
  };

  it('uploads a picture, then offers to replace or remove it', async () => {
    // The Worker's list answers with the picture once it has been saved, the
    // way a refetch after the write does.
    let saved = false;
    const api = fakeApi({
      ...routes([mine, theirs]),
      ...servesPicture,
      'GET /api/presets': () => ({
        status: HTTP_STATUS.OK,
        body: { presets: [saved ? pictured : mine, theirs] },
      }),
      [`PUT /api/presets/${MINE_ID}/picture`]: () => {
        saved = true;
        return { status: HTTP_STATUS.OK, body: { preset: pictured } };
      },
    });
    render(<App initialPath="/presets" />);
    await screen.findByRole('list', { name: 'Device presets' });

    // The picker sits with the actions, so it is offered exactly where Edit
    // and Remove are: to whoever may change the preset, which here — a
    // manager — is every preset.
    expect(screen.getByLabelText('Add the picture of Aruba AP-515')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Add the picture of UniFi USW-24-PoE'), {
      target: { files: [new File(['png'], 'switch.png', { type: 'image/png' })] },
    });
    await waitFor(() => {
      expect(
        api.calls.some(
          (call) => call.method === 'PUT' && call.path === `/api/presets/${MINE_ID}/picture`,
        ),
      ).toBe(true);
    });
    expect(
      await screen.findByLabelText('Remove the picture of UniFi USW-24-PoE'),
    ).toBeInTheDocument();
  });

  it('draws the saved picture in place of the type icon, leaving the rest their icons', async () => {
    fakeApi({ ...routes([pictured, theirs]), ...servesPicture });
    render(<App initialPath="/presets" />);
    const list = await screen.findByRole('list', { name: 'Device presets' });
    const rows = within(list).getAllByRole('listitem');
    await waitFor(() => {
      expect(rows[0]?.querySelector('img[data-device="picture"]')).toHaveAttribute(
        'src',
        PICTURE_SRC,
      );
    });
    // The preset whose model has no picture keeps its line icon.
    expect(rows[1]?.querySelector('img[data-device="picture"]')).toBeNull();
    expect(rows[1]?.querySelector('svg[data-icon]')).not.toBeNull();
  });
});
