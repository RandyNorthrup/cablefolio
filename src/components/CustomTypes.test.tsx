// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CUSTOM_VALUE_MAX_LENGTH } from '../../shared/constants.ts';
import {
  customTypeInputSchema,
  customTypePatchSchema,
  type CustomType,
} from '../../shared/schemas/custom-type.ts';
import { App, createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { fakeItemMutation, signedInEmptyRoutes, switchItem } from '../test-utils/fixtures.ts';
import { CustomValuesView } from './forms/CustomFields.tsx';
import { ItemForm } from './forms/ItemForm.tsx';
import type { Item } from '../../shared/schemas/item.ts';

const ID = '48f81a65-21d9-48aa-9909-46c0d6aa75c2';
/** A layout id the type list never returns, standing for one this session cannot read. */
const OTHER_ID = '7c0f4d2e-9b3a-4f51-8c62-1d5e0a7b4396';
const AT = '2026-09-08T00:00:00.000Z';

/** A device already assigned to a custom layout, as the detail route returns it. */
function fakeCustomItem(typeId: string): Item {
  return { ...switchItem, details: { customType: typeId, custom: { tag: 'AT-1' } } };
}
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('custom asset form builder', () => {
  it('creates a real typed definition and offers safe editing and archiving', async () => {
    const types: CustomType[] = [];
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/custom-types': () => ({ status: 200, body: { types } }),
      'POST /api/custom-types': (body) => {
        const type = {
          ...customTypeInputSchema.parse(body),
          id: ID,
          archived: false,
          createdAt: AT,
          updatedAt: AT,
        };
        types.push(type);
        return { status: 201, body: { customType: type } };
      },
      [`PATCH /api/custom-types/${ID}`]: (body) => {
        const patch = customTypePatchSchema.parse(body);
        const existing = types[0];
        if (existing === undefined) throw new Error('Fixture type absent');
        Object.assign(existing, patch);
        return { status: 200, body: { customType: existing } };
      },
    });
    render(<App initialPath="/presets" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add custom asset type' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Layout name'), {
      target: { value: 'Internet service' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Add field' }));
    fireEvent.change(dialog.getByLabelText('Field 1 key'), { target: { value: 'provider' } });
    fireEvent.change(dialog.getByLabelText('Field 1 label'), { target: { value: 'Provider' } });
    fireEvent.change(dialog.getByLabelText('Field 1 kind'), { target: { value: 'choice' } });
    fireEvent.change(dialog.getByLabelText('Field 1 options'), {
      target: { value: 'Fiber\nCable' },
    });
    fireEvent.click(dialog.getByLabelText('Field 1 required'));
    // A layout is still being designed here: a mis-picked target and a field
    // added by mistake must both come back out before it is ever assigned.
    fireEvent.change(dialog.getByLabelText('Used for'), { target: { value: 'item' } });
    fireEvent.change(dialog.getByLabelText('Used for'), { target: { value: 'record' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Add field' }));
    fireEvent.change(dialog.getByLabelText('Field 2 key'), { target: { value: 'spare' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Remove field 2' }));
    expect(dialog.queryByLabelText('Field 2 key')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Add custom asset type' }));
    await screen.findByRole('button', { name: 'Edit Internet service' });
    expect(
      api.calls.find((call) => call.method === 'POST' && call.path === '/api/custom-types')?.body,
    ).toEqual({
      name: 'Internet service',
      target: 'record',
      fields: [
        {
          key: 'provider',
          label: 'Provider',
          kind: 'choice',
          required: true,
          options: ['Fiber', 'Cable'],
        },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Internet service' }));
    // Dismissing the editor leaves the layout as it was, and reopens on it.
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => {
      expect(screen.queryByLabelText('Layout name')).toBeNull();
    });
    expect(types[0]?.name).toBe('Internet service');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Internet service' }));
    fireEvent.change(screen.getByLabelText('Layout name'), { target: { value: 'WAN service' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save custom asset type' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive WAN service' }));
    await screen.findByRole('button', { name: 'Restore WAN service' });
    expect(types[0]?.archived).toBe(true);
    expect(types[0]?.fields[0]?.options).toEqual(['Fiber', 'Cable']);
  });
  it('writes number and false values from the device form and preserves required field labels', async () => {
    const type: CustomType = {
      id: ID,
      name: 'Device fields',
      target: 'item',
      fields: [
        { key: 'height', label: 'Height', kind: 'number', required: false, options: [] },
        { key: 'owned', label: 'Owned', kind: 'boolean', required: true, options: [] },
        { key: 'expires', label: 'Expires', kind: 'date', required: false, options: [] },
        { key: 'url', label: 'Website', kind: 'url', required: false, options: [] },
      ],
      archived: false,
      createdAt: AT,
      updatedAt: AT,
    };
    fakeApi({ 'GET /api/custom-types': { status: 200, body: { types: [type] } } });
    const mutation = fakeItemMutation();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ItemForm
          inRack={false}
          mutation={mutation}
          submitLabel="Save custom device"
          onSaved={vi.fn()}
        />
      </QueryClientProvider>,
    );
    fireEvent.change(await screen.findByLabelText('Custom asset type'), { target: { value: ID } });
    fireEvent.change(screen.getByLabelText('Height'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Owned (required)'), { target: { value: 'false' } });
    fireEvent.change(screen.getByLabelText('Height'), {
      target: { value: '9'.repeat(CUSTOM_VALUE_MAX_LENGTH + 1) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save custom device' }));
    expect(mutation.calls).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent('Custom fields');
    fireEvent.change(screen.getByLabelText('Height'), { target: { value: '0' } });

    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: '2028-02-29' } });
    fireEvent.change(screen.getByLabelText('Website'), {
      target: { value: 'javascript:alert(1)' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save custom device' }));
    expect(mutation.calls).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent('Website: expected url');
    fireEvent.change(screen.getByLabelText('Website'), {
      target: { value: 'https://example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save custom device' }));
    await waitFor(() => {
      expect(mutation.calls).toHaveLength(1);
    });
    expect(mutation.calls[0]?.details['custom']).toEqual({
      height: 0,
      owned: false,
      expires: '2028-02-29',
      url: 'https://example.com',
    });
    expect(mutation.calls[0]?.details['customType']).toBe(ID);
  });

  it('reads saved values back through their own labels and says when a layout is missing', async () => {
    const type: CustomType = {
      id: ID,
      name: 'Device fields',
      target: 'item',
      fields: [
        { key: 'height', label: 'Height', kind: 'number', required: false, options: [] },
        { key: 'owned', label: 'Owned', kind: 'boolean', required: false, options: [] },
        { key: 'note', label: 'Note', kind: 'text', required: false, options: [] },
        { key: 'expires', label: 'Expires', kind: 'date', required: false, options: [] },
      ],
      archived: false,
      createdAt: AT,
      updatedAt: AT,
    };
    fakeApi({ 'GET /api/custom-types': { status: 200, body: { types: [type] } } });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <CustomValuesView typeId={ID} values={{ height: 0, owned: false, note: '' }} />
        <CustomValuesView typeId={OTHER_ID} values={{ height: 1 }} />
      </QueryClientProvider>,
    );
    const view = within(await screen.findByRole('region', { name: 'Device fields' }));
    // A false boolean and a zero are values; a blank and an absent key are not rows.
    expect(view.getByText('Height').nextSibling).toHaveTextContent('0');
    expect(view.getByText('Owned').nextSibling).toHaveTextContent('No');
    expect(view.queryByText('Note')).toBeNull();
    expect(view.queryByText('Expires')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Custom asset type unavailable.');
  });

  it('refuses to edit a layout it cannot read and keeps an archived layout selectable', async () => {
    const archived: CustomType = {
      id: ID,
      name: 'Retired fields',
      target: 'item',
      fields: [{ key: 'tag', label: 'Asset tag', kind: 'text', required: false, options: [] }],
      archived: true,
      createdAt: AT,
      updatedAt: AT,
    };
    fakeApi({ 'GET /api/custom-types': { status: 200, body: { types: [archived] } } });
    const mutation = fakeItemMutation();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ItemForm
          inRack={false}
          mutation={mutation}
          submitLabel="Save custom device"
          onSaved={vi.fn()}
          item={fakeCustomItem(OTHER_ID)}
        />
      </QueryClientProvider>,
    );
    // A device pointing at a layout this client cannot read must not silently
    // drop its values behind an empty form.
    expect(await screen.findByRole('alert')).toHaveTextContent('This field layout is unavailable.');
    expect(screen.queryByLabelText('Asset tag')).toBeNull();

    cleanup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ItemForm
          inRack={false}
          mutation={mutation}
          submitLabel="Save custom device"
          onSaved={vi.fn()}
          item={fakeCustomItem(ID)}
        />
      </QueryClientProvider>,
    );
    // An archived layout still lists itself, marked, for the devices already on it.
    expect(await screen.findByLabelText('Custom asset type')).toHaveValue(ID);
    expect(screen.getByRole('option', { name: 'Retired fields (archived)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Asset tag')).toHaveValue('AT-1');
  });
});
