// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  AUDIT_STAMP_MAX_AGE_DAYS,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  SECONDS_PER_DAY,
} from '../shared/constants.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { createPanelSite, createSite, nodeHistory, type PanelSite } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { AuditNode, AuditState, AuditWalk } from '../shared/schemas/audit-walk.ts';
import type { Item } from '../shared/schemas/item.ts';

// The audit walk against the real Worker: a property's walk lists every room,
// rack, device on site, and run; starting it, stamping a node, and finishing
// are each one history row; a stamp carries the moment it was made on the
// device within bounds, never goes backwards, and never moves the node's own
// version; and a device at an audited property not seen in a year is a "Needs
// attention" row.

let owner: ApiClient;
let site: PanelSite;

const DAY_MS = SECONDS_PER_DAY * MILLISECONDS_PER_SECOND;

function walk(path = ''): string {
  return `/api/properties/${site.site.property}/audit-walk${path}`;
}

async function state(): Promise<AuditState> {
  return await owner<AuditState>(walk());
}

async function stamp(node: Pick<AuditNode, 'type' | 'id'>, at?: string): Promise<AuditNode> {
  const { node: stamped } = await owner<{ node: AuditNode }>(walk('/verify'), {
    method: 'POST',
    json: { nodeType: node.type, nodeId: node.id, ...(at === undefined ? {} : { at }) },
  });
  return stamped;
}

beforeAll(async () => {
  owner = apiClient(await login());
  site = await createPanelSite(owner, {
    client: 'Walk Co',
    property: 'Plant',
    room: 'Basement',
    item: 'Core switch',
  });
});

describe('audit walk', () => {
  it('lists every room, rack, device on site, and run of the property, room by room', async () => {
    const { audit, nodes } = await state();
    expect(audit).toEqual({ startedAt: null, startedBy: '', finishedAt: null });
    expect(nodes.map((node) => `${node.type}:${node.name}@${node.roomName}`)).toEqual(
      expect.arrayContaining([
        'room:Basement@Basement',
        'rack:Rack A@Basement',
        'item:Core switch@Basement',
        'item:Panel A@Basement',
        'room:Office@Office',
        'item:AP@Office',
      ]),
    );
    // Within a room, the room itself leads, then its racks, then its devices.
    const basement = nodes
      .filter((node) => node.roomId === site.site.room)
      .map((node) => node.type);
    expect(basement.indexOf('room')).toBeLessThan(basement.indexOf('rack'));
    expect(basement.indexOf('rack')).toBeLessThan(basement.indexOf('item'));
    expect(nodes.every((node) => node.verifiedAt === null)).toBe(true);
  });

  it('starts once, stamps what is passed with one history row each, and leaves the version alone', async () => {
    const { audit } = await owner<{ audit: AuditWalk }>(walk(), { method: 'POST', json: {} });
    expect(audit.startedAt).not.toBeNull();
    expect(audit.startedBy).not.toBe('');
    // Starting again while one is under way changes nothing.
    const again = await owner<{ audit: AuditWalk }>(walk(), { method: 'POST', json: {} });
    expect(again.audit.startedAt).toBe(audit.startedAt);
    const { item: before } = await owner<{ item: Item }>(`/api/items/${site.site.item}`);
    const stamped = await stamp({ type: 'item', id: site.site.item });
    expect(stamped.verifiedAt).not.toBeNull();
    const { item: after } = await owner<{ item: Item }>(`/api/items/${site.site.item}`);
    expect(after.verifiedAt).toBe(stamped.verifiedAt);
    expect(after.verifiedBy).toBe(stamped.verifiedBy);
    expect(after.updatedAt).toBe(before.updatedAt);
    const history = await nodeHistory(owner, 'items', site.site.item);
    expect(history[0]).toBe('verified: Verified on site');
    const property = await nodeHistory(owner, 'properties', site.site.property);
    expect(property.filter((line) => line === 'audit_started: Audit started')).toHaveLength(1);
  });

  it('takes the moment a stamp was made offline, holds a fast clock to now, and refuses one too old', async () => {
    const earlier = new Date(Date.now() - DAY_MS).toISOString();
    const offline = await stamp({ type: 'room', id: site.office.id }, earlier);
    expect(offline.verifiedAt).toBe(earlier);
    // A later stamp wins; an older one landing after it changes nothing and records nothing.
    const later = await stamp({ type: 'room', id: site.office.id });
    const stale = await stamp(
      { type: 'room', id: site.office.id },
      new Date(Date.now() - 2 * DAY_MS).toISOString(),
    );
    expect(stale.verifiedAt).toBe(later.verifiedAt);
    const history = await nodeHistory(owner, 'rooms', site.office.id);
    expect(history.filter((line) => line.startsWith('verified:'))).toHaveLength(2);
    const future = await stamp(
      { type: 'item', id: site.ap.id },
      new Date(Date.now() + DAY_MS).toISOString(),
    );
    expect(Date.parse(future.verifiedAt ?? '')).toBeLessThanOrEqual(Date.now());
    const tooOld = await owner<{ error: string }>(
      walk('/verify'),
      {
        method: 'POST',
        json: {
          nodeType: 'item',
          nodeId: site.panel.id,
          at: new Date(Date.now() - (AUDIT_STAMP_MAX_AGE_DAYS + 1) * DAY_MS).toISOString(),
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(tooOld.error).toBe(API_ERROR.VALIDATION);
  });

  it('refuses to stamp a node of another property as one of this one’s', async () => {
    const other = await createSite(owner, { client: 'Other Co', property: 'Elsewhere' });
    const refused = await owner<{ error: string }>(
      walk('/verify'),
      { method: 'POST', json: { nodeType: 'item', nodeId: other.item } },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(refused.error).toBe(API_ERROR.NOT_FOUND);
    const { item } = await owner<{ item: Item }>(`/api/items/${other.item}`);
    expect(item.verifiedAt ?? null).toBeNull();
  });

  it('finishes with what was seen and what was not, once', async () => {
    const before = await state();
    const seen = before.nodes.filter(
      (node) => node.verifiedAt !== null && node.verifiedAt >= (before.audit.startedAt ?? ''),
    ).length;
    const { audit } = await owner<{ audit: AuditWalk }>(walk('/finish'), { method: 'POST' });
    expect(audit.finishedAt).not.toBeNull();
    const history = await nodeHistory(owner, 'properties', site.site.property);
    expect(history[0]).toBe(
      `audit_finished: Audit finished: ${String(seen)} seen, ${String(before.nodes.length - seen)} not seen`,
    );
    const refused = await owner<{ error: string }>(
      walk('/finish'),
      { method: 'POST' },
      HTTP_STATUS.CONFLICT,
    );
    expect(refused.error).toBe(API_ERROR.CONFLICT);
  });

  it('lists devices at an audited property not seen in a year, and not the ones seen lately', async () => {
    // The panel was never stamped; the switch was, today; the AP is backdated past a year.
    await env.DB.prepare('UPDATE items SET verified_at = ?2 WHERE id = ?1')
      .bind(site.ap.id, '2024-01-01T00:00:00.000Z')
      .run();
    // A property nobody has audited is not judged at all.
    const other = await createSite(owner, { client: 'Unwalked Co', property: 'Unwalked' });
    const attention = await owner<Attention>('/api/attention');
    const listed = attention.devicesNotVerified.rows.filter((row) =>
      [site.panel.id, site.site.item, site.ap.id].includes(row.id),
    );
    expect(listed.map((row) => [row.id, row.detail])).toEqual([
      [site.panel.id, 'Patch panel · never verified on site'],
      [site.ap.id, 'Access point · last verified 2024-01-01'],
    ]);
    expect(attention.devicesNotVerified.rows.map((row) => row.id)).not.toContain(other.item);
  });
});
