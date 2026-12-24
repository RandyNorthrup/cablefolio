// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type AddressHolder,
  type IpReservation,
  type IpReservationInput,
  type IpReservationPatch,
  subnetUsage,
  type SubnetUsage,
} from '../../shared/schemas/ip.ts';
import { isWanList } from '../../shared/wan.ts';
import { newId } from './ids.ts';
import { parseDetails } from './items.ts';
import { selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import { listClientVlans, listVlans } from './vlans.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';

// The addresses of one subnet. What is in use is read from what the map already
// holds — every device's own address, every WAN link's, and the VLAN's gateway
// — rather than kept a second time; what is set aside is the `ip_reservations`
// table, one row per address per VLAN, which is also where a DHCP reservation
// lives once its MAC is filled in.
//
// The scope of "what is in use" is the VLAN's own: a property's VLAN reads
// that property's devices, and a client-wide VLAN reads every property of the
// client, because that is where the subnet applies.

interface ReservationRow {
  id: string;
  vlan_id: string;
  address: string;
  purpose: string;
  item_id: string | null;
  mac: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS = 'id, vlan_id, address, purpose, item_id, mac, notes, created_at, updated_at';
const PATCH_COLUMNS = {
  address: 'address',
  purpose: 'purpose',
  itemId: 'item_id',
  mac: 'mac',
  notes: 'notes',
} as const;

function toReservation(row: ReservationRow): IpReservation {
  return {
    id: row.id,
    vlanId: row.vlan_id,
    address: row.address,
    purpose: row.purpose,
    itemId: row.item_id,
    mac: row.mac,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A VLAN's reservations, by address as text (the usage sorts them numerically). */
export async function listReservations(db: D1Database, vlanId: string): Promise<IpReservation[]> {
  const rows = await selectAll<ReservationRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM ip_reservations WHERE vlan_id = ?1 ORDER BY address, id`)
      .bind(vlanId),
  );
  return rows.map((row) => toReservation(row));
}

export async function getReservation(db: D1Database, id: string): Promise<IpReservation | null> {
  const row = await selectOne<ReservationRow>(
    db.prepare(`SELECT ${COLUMNS} FROM ip_reservations WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toReservation(row);
}

/** The id of the row already holding that address in this subnet, or null. */
export async function reservationWithAddress(
  db: D1Database,
  vlanId: string,
  address: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare('SELECT id FROM ip_reservations WHERE vlan_id = ?1 AND address = ?2')
      .bind(vlanId, address),
  );
  return row?.id ?? null;
}

export async function createReservation(
  db: D1Database,
  vlanId: string,
  input: IpReservationInput,
  id: string = newId(),
): Promise<IpReservation> {
  const now = nowIso();
  await db
    .prepare(`INSERT INTO ip_reservations (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`)
    .bind(id, vlanId, input.address, input.purpose, input.itemId, input.mac, input.notes, now)
    .run();
  return { id, vlanId, ...input, createdAt: now, updatedAt: now };
}

export async function updateReservation(
  db: D1Database,
  id: string,
  patch: IpReservationPatch,
  ifMatch: string | null = null,
): Promise<IpReservation | null> {
  return (await updateRow(db, 'ip_reservations', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getReservation(db, id)
    : null;
}

export async function deleteReservation(db: D1Database, id: string): Promise<IpReservation | null> {
  const reservation = await getReservation(db, id);
  if (reservation === null) {
    return null;
  }
  await db.prepare('DELETE FROM ip_reservations WHERE id = ?1').bind(id).run();
  return reservation;
}

interface DeviceRow {
  id: string;
  name: string;
  ip_address: string;
  details: string;
}

/**
 * Every address the devices in the VLAN's scope already hold: the device's
 * own, and each WAN link's (a gateway's uplink address is as real as any). A
 * property's VLAN reads that property; a client-wide one reads the client.
 */
async function deviceHolders(db: D1Database, vlan: Vlan): Promise<AddressHolder[]> {
  const rows = await selectAll<DeviceRow>(
    vlan.propertyId === null
      ? db
          .prepare(
            `SELECT i.id AS id, i.name AS name, i.ip_address AS ip_address, i.details AS details
             FROM items i JOIN properties p ON p.id = i.property_id
             WHERE p.client_id = ?1`,
          )
          .bind(vlan.clientId)
      : db
          .prepare('SELECT id, name, ip_address, details FROM items WHERE property_id = ?1')
          .bind(vlan.propertyId),
  );
  const holders: AddressHolder[] = [];
  for (const row of rows) {
    if (row.ip_address !== '') {
      holders.push({ address: row.ip_address, kind: 'device', name: row.name, itemId: row.id });
    }
    const wans = parseDetails(row.details)['wans'];
    if (isWanList(wans)) {
      for (const wan of wans) {
        if (wan.ipAddress !== '') {
          holders.push({
            address: wan.ipAddress,
            kind: 'wan',
            name: `${row.name} · ${wan.label === '' ? wan.isp : wan.label}`,
            itemId: row.id,
          });
        }
      }
    }
  }
  return holders;
}

/** What a reservation is called on the address list: its purpose, else its address. */
function reservationName(reservation: IpReservation): string {
  return reservation.purpose === '' ? `Reserved ${reservation.address}` : reservation.purpose;
}

/**
 * The subnets every other VLAN in this one's scope records: a property's
 * VLAN sits beside the property's others and the client-wide ones, a
 * client-wide VLAN beside every VLAN of the client. A device in one of them
 * is that VLAN's (`subnetUsage`).
 */
async function otherSubnets(db: D1Database, vlan: Vlan): Promise<string[]> {
  const scope =
    vlan.propertyId === null
      ? await listClientVlans(db, vlan.clientId)
      : await listVlans(db, vlan.propertyId);
  return scope
    .filter((other) => other.id !== vlan.id)
    .flatMap((other) => [other.subnet, other.subnet6])
    .filter((subnet) => subnet !== '');
}

/**
 * The VLAN's address space and the reservations behind it, in both families.
 * The shared rules do the counting; this only gathers what the map holds.
 */
export async function vlanAddressUsage(
  db: D1Database,
  vlan: Vlan,
): Promise<{ usage: SubnetUsage; reservations: IpReservation[] }> {
  const reservations = await listReservations(db, vlan.id);
  const holders = [
    ...(await deviceHolders(db, vlan)),
    ...reservations.map((reservation) => ({
      address: reservation.address,
      kind: 'reservation' as const,
      name: reservationName(reservation),
      itemId: reservation.itemId,
    })),
  ];
  return { usage: subnetUsage(vlan, holders, await otherSubnets(db, vlan)), reservations };
}
