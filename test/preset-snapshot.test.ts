// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { BLANK_LINK_DETAILS, connectionSchema } from '../shared/schemas/connection.ts';
import { itemPresetSchema } from '../shared/schemas/item-preset.ts';
import { itemSchema } from '../shared/schemas/item.ts';
import { emptyLayout } from '../shared/template.ts';
import {
  fromPreset,
  initialItemState,
  toItemInput,
} from '../src/components/forms/item-form-state.ts';
import { apiClient, login } from './helpers.ts';
import { createSite } from './site.ts';

describe('preset edits and deployed copies', () => {
  it('keeps deployed device fields, face snapshot, and connections unchanged after a preset edit and removal', async () => {
    const api = apiClient(await login());
    const site = await createSite(api, { client: 'Snapshot client' });
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { details: { portCount: 4 } } });
    const layout = emptyLayout();
    layout.front.groups.push({
      prefix: 'LAN',
      connector: 'RJ45',
      direction: 'ltr',
      rows: 1,
      cols: 4,
      startNumber: 1,
    });
    const { preset: raw } = await api<{ preset: unknown }>(
      '/api/presets',
      {
        method: 'POST',
        json: {
          name: 'Snapshot model',
          type: 'switch',
          make: 'Original',
          model: 'Model',
          details: { portCount: 4 },
          extras: [],
          layout,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const preset = itemPresetSchema.parse(raw);
    const input = toItemInput(fromPreset(initialItemState('switch'), preset));
    const { item: created } = await api<{ item: unknown }>(
      `/api/racks/${site.rack}/items`,
      { method: 'POST', json: { ...input, name: 'Deployed copy' } },
      HTTP_STATUS.CREATED,
    );
    const before = itemSchema.parse(created);
    const { connection: rawLink } = await api<{ connection: unknown }>(
      `/api/clients/${site.client}/connections`,
      {
        method: 'POST',
        json: {
          a: { itemId: site.item, port: 1, position: null },
          b: { itemId: before.id, port: 1, position: null },
          medium: 'cable',
          fiberMode: null,
          termination: 'rj45',
          dropId: null,
          notes: '',
          ...BLANK_LINK_DETAILS,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const link = connectionSchema.parse(rawLink);
    await api(`/api/presets/${preset.id}`, {
      method: 'PATCH',
      json: { make: 'Changed', details: { portCount: 2 }, layout: null },
    });
    const afterEdit = await api<{ item: unknown }>(`/api/items/${before.id}`);
    expect(itemSchema.parse(afterEdit.item)).toEqual(before);
    await api(`/api/presets/${preset.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const afterRemove = await api<{ item: unknown }>(`/api/items/${before.id}`);
    expect(itemSchema.parse(afterRemove.item).details['templateLayout']).toEqual(layout);
    const { connections } = await api<{ connections: unknown[] }>(
      `/api/clients/${site.client}/connections`,
    );
    expect(connections.map((row) => connectionSchema.parse(row))).toContainEqual(link);
    expect(itemSchema.parse(afterRemove.item).make).not.toBe('Changed');
    const savedCopy = await api<{ preset: unknown }>(
      `/api/items/${before.id}/preset`,
      { method: 'POST', json: { name: 'Copy saved as model' } },
      HTTP_STATUS.CREATED,
    );
    const savedPreset = itemPresetSchema.parse(savedCopy.preset);
    expect(savedPreset.layout).toEqual(layout);
    expect(savedPreset.details).not.toHaveProperty('templateLayout');
    const cleared = await api<{ preset: unknown }>(`/api/presets/${savedPreset.id}`, {
      method: 'PATCH',
      json: { layout: null },
    });
    const future = toItemInput(
      fromPreset(initialItemState('switch'), itemPresetSchema.parse(cleared.preset)),
    );
    expect(future.details).not.toHaveProperty('templateLayout');
  });
});
