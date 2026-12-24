// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { isWlanList, WIRELESS_WLAN_FIELD, WLAN_BROADCAST_FIELD } from '../../shared/item-types.ts';
import {
  type Wlan,
  wlanBandSchema,
  type WlanInput,
  type WlanPatch,
  wlanSecuritySchema,
} from '../../shared/schemas/wlan.ts';
import { newId } from './ids.ts';
import { parseDetails } from './items.ts';
import { type ScopeType, subtreeCte } from './scope.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';

// The WLAN table of a client: one row per wireless network, read by SSID
// wherever it is shown. An access point names the WLANs it broadcasts in its
// own `details.ssids`, and a wireless device names the one its wireless port
// joined in `details.wirelessWlan`, so removing a WLAN has to take those
// references with it — `detachWlan` does that, and the route calls it before
// the row goes, so no device is ever left pointing at a WLAN that is not there.

interface WlanRow {
  id: string;
  client_id: string;
  ssid: string;
  band: string;
  security: string;
  vlan_id: string | null;
  hidden: number;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, client_id, ssid, band, security, vlan_id, hidden, notes, sort_order, created_at, updated_at';
/** By SSID: the table reads the way a controller lists its networks. */
const ORDER = 'ORDER BY ssid COLLATE NOCASE, id';
const PATCH_COLUMNS = {
  ssid: 'ssid',
  band: 'band',
  security: 'security',
  vlanId: 'vlan_id',
  hidden: 'hidden',
  notes: 'notes',
} as const;

function toWlan(row: WlanRow): Wlan {
  return {
    id: row.id,
    clientId: row.client_id,
    ssid: row.ssid,
    band: z.parse(wlanBandSchema, row.band),
    security: z.parse(wlanSecuritySchema, row.security),
    vlanId: row.vlan_id,
    hidden: row.hidden === 1,
    notes: row.notes,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A client's WLANs, by SSID. */
export async function listWlans(db: D1Database, clientId: string): Promise<Wlan[]> {
  const rows = await selectAll<WlanRow>(
    db.prepare(`SELECT ${COLUMNS} FROM wlans WHERE client_id = ?1 ${ORDER}`).bind(clientId),
  );
  return rows.map((row) => toWlan(row));
}

export async function getWlan(db: D1Database, id: string): Promise<Wlan | null> {
  const row = await selectOne<WlanRow>(
    db.prepare(`SELECT ${COLUMNS} FROM wlans WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toWlan(row);
}

/** The id of the client's row with that SSID (in any case), or null when it is free. */
export async function wlanIdWithSsid(
  db: D1Database,
  clientId: string,
  ssid: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare('SELECT id FROM wlans WHERE client_id = ?1 AND ssid = ?2 COLLATE NOCASE')
      .bind(clientId, ssid),
  );
  return row?.id ?? null;
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createWlan(
  db: D1Database,
  clientId: string,
  input: WlanInput,
  id: string = newId(),
): Promise<Wlan> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(db, 'wlans', 'client_id', clientId);
  await db
    .prepare(`INSERT INTO wlans (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`)
    .bind(
      id,
      clientId,
      input.ssid,
      input.band,
      input.security,
      input.vlanId,
      input.hidden ? 1 : 0,
      input.notes,
      sortOrder,
      now,
    )
    .run();
  return { id, clientId, ...input, sortOrder, createdAt: now, updatedAt: now };
}

/** Apply a patch; the row as it is afterwards, or null when there was none. */
export async function updateWlan(
  db: D1Database,
  id: string,
  patch: WlanPatch,
  ifMatch: string | null = null,
): Promise<Wlan | null> {
  const stored = {
    ...patch,
    ...(patch.hidden === undefined ? {} : { hidden: patch.hidden ? 1 : 0 }),
  };
  return (await updateRow(db, 'wlans', id, stored, PATCH_COLUMNS, ifMatch))
    ? await getWlan(db, id)
    : null;
}

/** Remove one WLAN; the row as it was, or null when there was none. */
export async function deleteWlan(db: D1Database, id: string): Promise<Wlan | null> {
  const wlan = await getWlan(db, id);
  if (wlan === null) {
    return null;
  }
  await db.prepare('DELETE FROM wlans WHERE id = ?1').bind(id).run();
  return wlan;
}

interface DeviceRow {
  id: string;
  details: string;
}

/**
 * Take a WLAN out of every device of its client that names it: an access
 * point's broadcast list and a wireless device's own port. Returns how many
 * devices were changed, so the history entry can say. Called before the row
 * goes; a device left naming a WLAN that is not there would read as a WLAN
 * nobody can open.
 */
export async function detachWlan(
  db: D1Database,
  clientId: string,
  wlanId: string,
): Promise<number> {
  const rows = await selectAll<DeviceRow>(
    db
      .prepare(
        `SELECT i.id AS id, i.details AS details FROM items i
         JOIN properties p ON p.id = i.property_id
         WHERE p.client_id = ?1 AND i.details LIKE ?2`,
      )
      .bind(clientId, `%${wlanId}%`),
  );
  const statements: D1PreparedStatement[] = [];
  for (const row of rows) {
    const details = parseDetails(row.details);
    const broadcast = details[WLAN_BROADCAST_FIELD];
    const joined = details[WIRELESS_WLAN_FIELD];
    const next: Record<string, unknown> = { ...details };
    let changed = false;
    if (isWlanList(broadcast) && broadcast.includes(wlanId)) {
      next[WLAN_BROADCAST_FIELD] = broadcast.filter((entry) => entry !== wlanId);
      changed = true;
    }
    if (joined === wlanId) {
      next[WIRELESS_WLAN_FIELD] = '';
      changed = true;
    }
    if (changed) {
      statements.push(
        db
          .prepare('UPDATE items SET details = ?2, updated_at = ?3 WHERE id = ?1')
          .bind(row.id, JSON.stringify(next), nowIso()),
      );
    }
  }
  if (statements.length > 0) {
    await db.batch(statements);
  }
  return statements.length;
}

/** The WLANs of the client a node belongs to, for the report. */
export async function listWlansUnder(db: D1Database, type: ScopeType, id: string): Promise<Wlan[]> {
  const rows = await selectAll<WlanRow>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT ${COLUMNS} FROM wlans
         WHERE client_id IN (SELECT client_id FROM properties WHERE id IN (SELECT id FROM property_set))
         ${ORDER}`,
      )
      .bind(id),
  );
  return rows.map((row) => toWlan(row));
}
