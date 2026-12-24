// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInEmptyRoutes } from '../test-utils/fixtures.ts';
import type { ItemPreset } from '../../shared/schemas/item-preset.ts';
import type { TemplateLayout } from '../../shared/schemas/template-layout.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-09-06T00:00:00.000Z';
const PRESET_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const base: ItemPreset = {
  id: PRESET_ID,
  name: 'UniFi USW-24',
  type: 'switch',
  make: 'Ubiquiti',
  model: 'USW-24',
  units: 1,
  details: { portCount: 24 },
  extras: [],
  layout: null,
  pictureUpdatedAt: null,
  saleEnds: null,
  supportEnds: null,
  createdBy: IDS.owner,
  username: 'randy',
  displayName: '',
  createdAt: AT,
  updatedAt: AT,
};

const layout: TemplateLayout = {
  heightU: 1,
  enforceNames: false,
  front: {
    groups: [
      { connector: 'RJ45', prefix: 'SW', direction: 'ltr', rows: 1, cols: 24, startNumber: 1 },
    ],
    texts: [],
    icons: [],
  },
  back: { groups: [], texts: [], icons: [] },
};

function routes(preset: ItemPreset = base) {
  return {
    ...signedInEmptyRoutes(),
    'GET /api/presets': { status: HTTP_STATUS.OK, body: { presets: [preset] } },
    [`PATCH /api/presets/${PRESET_ID}`]: {
      status: HTTP_STATUS.OK,
      body: { preset },
    },
  };
}

/** Open the editor for the base preset and hand back its API log and front face. */
async function openEditorFront(): Promise<{ api: ReturnType<typeof fakeApi>; front: HTMLElement }> {
  const api = fakeApi(routes());
  render(<App initialPath={`/presets/${PRESET_ID}/layout`} />);
  await screen.findByRole('heading', { level: 1, name: 'Template layout' });
  return { api, front: screen.getByRole('region', { name: 'Front face' }) };
}

/** Click Save layout and return the layout the PATCH carried. */
async function savedLayout(api: ReturnType<typeof fakeApi>): Promise<TemplateLayout> {
  fireEvent.click(screen.getByRole('button', { name: 'Save layout' }));
  await waitFor(() => {
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
  });
  return (api.calls.find((call) => call.method === 'PATCH')?.body as { layout: TemplateLayout })
    .layout;
}

describe('TemplateEditorPage', () => {
  it('lays out a face with a port group and saves the computed layout', async () => {
    const { api, front } = await openEditorFront();
    // Add a port group on the front face and describe it.
    fireEvent.click(within(front).getByRole('button', { name: 'Add port group' }));
    fireEvent.change(screen.getByLabelText('Group 1 name prefix'), { target: { value: 'SW' } });
    fireEvent.change(screen.getByLabelText('Group 1 connector'), { target: { value: 'RJ45' } });
    fireEvent.change(screen.getByLabelText('Group 1 rows'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Group 1 columns'), { target: { value: '2' } });

    // The preview shows the computed port names.
    expect(await screen.findByText('SW4')).toBeInTheDocument();

    const layout = await savedLayout(api);
    expect(layout.front.groups[0]).toMatchObject({
      connector: 'RJ45',
      prefix: 'SW',
      rows: 2,
      cols: 2,
    });
  });

  it('edits groups, texts, and icons, clamps a bad number, and unsets a connector', async () => {
    const { api, front } = await openEditorFront();

    // Two groups, so editing the first leaves the second untouched.
    fireEvent.click(within(front).getByRole('button', { name: 'Add port group' }));
    fireEvent.click(within(front).getByRole('button', { name: 'Add port group' }));
    fireEvent.change(screen.getByLabelText('Group 1 name prefix'), { target: { value: 'A' } });
    // Set a connector, then clear it back to "Not set".
    fireEvent.change(screen.getByLabelText('Group 1 connector'), { target: { value: 'RJ45' } });
    fireEvent.change(screen.getByLabelText('Group 1 connector'), { target: { value: '' } });
    // A non-numeric row count clamps to the minimum rather than becoming NaN.
    fireEvent.change(screen.getByLabelText('Group 1 rows'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Group 1 count direction'), {
      target: { value: 'ttb' },
    });

    // Two text fields, then edit and remove.
    fireEvent.click(within(front).getByRole('button', { name: 'Add text field' }));
    fireEvent.click(within(front).getByRole('button', { name: 'Add text field' }));
    fireEvent.change(screen.getByLabelText('Front text 1'), { target: { value: 'PWR' } });
    fireEvent.click(within(front).getByRole('button', { name: 'Remove text 2' }));

    // Two icons, then edit and remove.
    fireEvent.click(within(front).getByRole('button', { name: 'Add icon' }));
    fireEvent.click(within(front).getByRole('button', { name: 'Add icon' }));
    fireEvent.change(screen.getByLabelText('Front icon 1'), { target: { value: 'switch' } });
    fireEvent.click(within(front).getByRole('button', { name: 'Remove icon 2' }));

    // Remove the second group entirely.
    fireEvent.click(within(front).getByRole('button', { name: 'Remove group 2' }));

    const layout = await savedLayout(api);
    expect(layout.front.groups).toHaveLength(1);
    expect(layout.front.groups[0]).toMatchObject({ prefix: 'A', direction: 'ttb' });
    expect(layout.front.texts).toEqual([{ text: 'PWR' }]);
    expect(layout.front.icons).toEqual([{ icon: 'switch' }]);
  });

  it('shows an error when the layout cannot be saved', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/presets': { status: HTTP_STATUS.OK, body: { presets: [base] } },
      [`PATCH /api/presets/${PRESET_ID}`]: {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'server_error', message: 'The layout could not be saved.' },
      },
    });
    render(<App initialPath={`/presets/${PRESET_ID}/layout`} />);
    await screen.findByRole('heading', { level: 1, name: 'Template layout' });
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('says so when the preset is no longer there', async () => {
    fakeApi(routes());
    const missing = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    render(<App initialPath={`/presets/${missing}/layout`} />);
    expect(await screen.findByText('That preset is no longer here.')).toBeInTheDocument();
  });

  it('clears an existing layout with Remove layout', async () => {
    const api = fakeApi(routes({ ...base, layout }));
    render(<App initialPath={`/presets/${PRESET_ID}/layout`} />);
    await screen.findByRole('heading', { level: 1, name: 'Template layout' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove layout' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({ layout: null });
  });
});
