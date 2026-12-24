// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { circuitHandoffSchema } from '../../shared/schemas/circuit.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte } from './scope.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type { Circuit, CircuitInput, CircuitPatch } from '../../shared/schemas/circuit.ts';

// The ISP circuits of a client: one row per service, read by provider wherever
// it is shown. A gateway's WAN link names one by id in its own details, so the
// circuit is recorded once however many links land on it, and a contract end is
// read by the dashboard's expiring-records lists the way a domain's or a
// license's is.

interface CircuitRow {
  id: string;
  client_id: string;
  provider: string;
  reference: string;
  bandwidth_down_mbps: number | null;
  bandwidth_up_mbps: number | null;
  handoff: string;
  a_end: string;
  z_end: string;
  support_phone: string;
  account_number: string;
  monthly_cost_cents: number | null;
  contract_start: string;
  contract_end: string;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, client_id, provider, reference, bandwidth_down_mbps, bandwidth_up_mbps, handoff, a_end, z_end, support_phone, account_number, monthly_cost_cents, contract_start, contract_end, notes, sort_order, created_at, updated_at';
const ORDER = 'ORDER BY provider COLLATE NOCASE, reference, id';
const PATCH_COLUMNS = {
  provider: 'provider',
  reference: 'reference',
  bandwidthDownMbps: 'bandwidth_down_mbps',
  bandwidthUpMbps: 'bandwidth_up_mbps',
  handoff: 'handoff',
  aEnd: 'a_end',
  zEnd: 'z_end',
  supportPhone: 'support_phone',
  accountNumber: 'account_number',
  monthlyCostCents: 'monthly_cost_cents',
  contractStart: 'contract_start',
  contractEnd: 'contract_end',
  notes: 'notes',
} as const;

function toCircuit(row: CircuitRow): Circuit {
  return {
    id: row.id,
    clientId: row.client_id,
    provider: row.provider,
    reference: row.reference,
    bandwidthDownMbps: row.bandwidth_down_mbps,
    bandwidthUpMbps: row.bandwidth_up_mbps,
    handoff: z.parse(circuitHandoffSchema, row.handoff),
    aEnd: row.a_end,
    zEnd: row.z_end,
    supportPhone: row.support_phone,
    accountNumber: row.account_number,
    monthlyCostCents: row.monthly_cost_cents,
    contractStart: row.contract_start,
    contractEnd: row.contract_end,
    notes: row.notes,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A client's circuits, by provider. */
export async function listCircuits(db: D1Database, clientId: string): Promise<Circuit[]> {
  const rows = await selectAll<CircuitRow>(
    db.prepare(`SELECT ${COLUMNS} FROM circuits WHERE client_id = ?1 ${ORDER}`).bind(clientId),
  );
  return rows.map((row) => toCircuit(row));
}

export async function getCircuit(db: D1Database, id: string): Promise<Circuit | null> {
  const row = await selectOne<CircuitRow>(
    db.prepare(`SELECT ${COLUMNS} FROM circuits WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toCircuit(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createCircuit(
  db: D1Database,
  clientId: string,
  input: CircuitInput,
  id: string = newId(),
): Promise<Circuit> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(db, 'circuits', 'client_id', clientId);
  await db
    .prepare(
      `INSERT INTO circuits (${COLUMNS})
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17)`,
    )
    .bind(
      id,
      clientId,
      input.provider,
      input.reference,
      input.bandwidthDownMbps,
      input.bandwidthUpMbps,
      input.handoff,
      input.aEnd,
      input.zEnd,
      input.supportPhone,
      input.accountNumber,
      input.monthlyCostCents,
      input.contractStart,
      input.contractEnd,
      input.notes,
      sortOrder,
      now,
    )
    .run();
  return { id, clientId, ...input, sortOrder, createdAt: now, updatedAt: now };
}

export async function updateCircuit(
  db: D1Database,
  id: string,
  patch: CircuitPatch,
  ifMatch: string | null = null,
): Promise<Circuit | null> {
  return (await updateRow(db, 'circuits', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getCircuit(db, id)
    : null;
}

export async function deleteCircuit(db: D1Database, id: string): Promise<Circuit | null> {
  const circuit = await getCircuit(db, id);
  if (circuit === null) {
    return null;
  }
  await db.prepare('DELETE FROM circuits WHERE id = ?1').bind(id).run();
  return circuit;
}

/** The circuits of the client a node belongs to, for the report. */
export async function listCircuitsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<Circuit[]> {
  const rows = await selectAll<CircuitRow>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT ${COLUMNS} FROM circuits
         WHERE client_id IN (SELECT client_id FROM properties WHERE id IN (SELECT id FROM property_set))
         ${ORDER}`,
      )
      .bind(id),
  );
  return rows.map((row) => toCircuit(row));
}
