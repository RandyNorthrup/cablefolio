// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { vaultCategorySchema, vaultEntryName } from '../../shared/schemas/vault.ts';
import { pathFor } from './paths.ts';
import { selectAll } from './sql.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { ExposureEntry, ExposureKind } from '../../shared/schemas/exposure.ts';

// The credential exposure report's rows (shared/schemas/exposure.ts): one
// account's reveals, read where each kind records them — device credentials and
// access codes in the change history, vault entries in the security audit log —
// kept only while the secret is still stored and has not changed since the
// latest of them. Read-only; nothing here opens a sealed value or could: it
// never selects one.

/** A kind whose reveals and changes are change-history rows on its node. */
type HistoryKind = Exclude<ExposureKind, 'vault'>;

interface HistorySpec {
  readonly nodeType: 'item' | 'property';
  readonly revealed: string;
  /** The history actions that mean the stored secret changed or went: written only when a field did. */
  readonly changed: readonly [string, string];
  /** The sealed table and its owner column, for "still stored". */
  readonly table: 'item_credentials' | 'property_access';
  readonly owner: 'item_id' | 'property_id';
}

const HISTORY_KINDS: Readonly<Record<HistoryKind, HistorySpec>> = {
  credentials: {
    nodeType: 'item',
    revealed: 'credentials_revealed',
    changed: ['credentials_set', 'credentials_removed'],
    table: 'item_credentials',
    owner: 'item_id',
  },
  access: {
    nodeType: 'property',
    revealed: 'access_revealed',
    changed: ['access_set', 'access_removed'],
    table: 'property_access',
    owner: 'property_id',
  },
};

interface RevealRow {
  record_id: string;
  revealed_at: string;
  reveals: number;
}

/**
 * The account's latest reveal in the organization of each still-stored secret
 * of a kind, and how many it made, where no change or removal of that secret
 * came after it.
 */
async function historyReveals(
  db: D1Database,
  organizationId: string,
  accountId: string,
  kind: HistoryKind,
): Promise<RevealRow[]> {
  const spec = HISTORY_KINDS[kind];
  return await selectAll<RevealRow>(
    db
      .prepare(
        `WITH reveals AS (
           SELECT node_id, MAX(at) AS revealed_at, COUNT(*) AS reveals FROM changes
           WHERE action = ?1 AND node_type = ?2 AND user_id = ?3 AND organization_id = ?6
           GROUP BY node_id
         )
         SELECT reveals.node_id AS record_id, reveals.revealed_at, reveals.reveals
         FROM reveals JOIN ${spec.table} stored ON stored.${spec.owner} = reveals.node_id
         WHERE NOT EXISTS (
           SELECT 1 FROM changes later
           WHERE later.action IN (?4, ?5) AND later.node_id = reveals.node_id
             AND later.at > reveals.revealed_at
         )`,
      )
      .bind(
        spec.revealed,
        spec.nodeType,
        accountId,
        spec.changed[0],
        spec.changed[1],
        organizationId,
      ),
  );
}

async function historyEntries(
  db: D1Database,
  organizationId: string,
  accountId: string,
  kind: HistoryKind,
): Promise<ExposureEntry[]> {
  const entries: ExposureEntry[] = [];
  for (const row of await historyReveals(db, organizationId, accountId, kind)) {
    const path = await pathFor(db, HISTORY_KINDS[kind].nodeType, row.record_id);
    const node = path?.at(-1);
    // A node gone from the map has no path; with it went its secret, so there is nothing to rotate.
    if (path !== null && node !== undefined) {
      entries.push({
        kind,
        recordId: row.record_id,
        name: node.name,
        path,
        revealedAt: row.revealed_at,
        reveals: row.reveals,
        tracedByName: false,
      });
    }
  }
  return entries;
}

interface VaultRevealRow {
  subject_id: string | null;
  detail: string;
  at: string;
}

interface VaultEntryRow {
  id: string;
  client_id: string;
  label: string;
  category: string;
  updated_at: string;
  client_name: string;
  client_identifier: string;
}

/** A vault entry the account revealed, as far as its reveals go. */
interface VaultExposure {
  readonly entry: VaultEntryRow;
  revealedAt: string;
  reveals: number;
  /** No reveal of it named it by id. */
  tracedByName: boolean;
}

/**
 * The entries of the vault the account revealed and that were not saved
 * since. A reveal names its entry by id (migration 0101 on); an earlier one
 * only by "Label (Category)", so it is traced to every entry that still
 * carries that name — an entry renamed since was saved since, and so is not
 * at risk by the vault's own record.
 */
async function vaultEntries(
  db: D1Database,
  organizationId: string,
  accountId: string,
): Promise<ExposureEntry[]> {
  const reveals = await selectAll<VaultRevealRow>(
    db
      .prepare(
        "SELECT subject_id, detail, at FROM audit_events WHERE action = 'vault_revealed' AND actor_id = ?1 AND organization_id = ?2",
      )
      .bind(accountId, organizationId),
  );
  if (reveals.length === 0) {
    return [];
  }
  const stored = await selectAll<VaultEntryRow>(
    db
      .prepare(
        `SELECT entry.id, entry.client_id, entry.label, entry.category, entry.updated_at,
              client.name AS client_name, client.identifier AS client_identifier
       FROM client_credentials entry JOIN clients client ON client.id = entry.client_id
       WHERE client.organization_id = ?1`,
      )
      .bind(organizationId),
  );
  const named = (entry: VaultEntryRow): string =>
    vaultEntryName({ label: entry.label, category: z.parse(vaultCategorySchema, entry.category) });
  const byId = new Map(stored.map((entry) => [entry.id, entry]));
  const exposed = new Map<string, VaultExposure>();
  for (const reveal of reveals) {
    const byName = reveal.subject_id === null;
    const matches = byName
      ? stored.filter((entry) => named(entry) === reveal.detail)
      : [byId.get(reveal.subject_id ?? '')].filter((entry) => entry !== undefined);
    for (const entry of matches) {
      const known = exposed.get(entry.id);
      if (known === undefined) {
        exposed.set(entry.id, { entry, revealedAt: reveal.at, reveals: 1, tracedByName: byName });
      } else {
        if (reveal.at > known.revealedAt) {
          known.revealedAt = reveal.at;
        }
        known.reveals += 1;
        known.tracedByName &&= byName;
      }
    }
  }
  return [...exposed.values()]
    .filter((found) => found.entry.updated_at <= found.revealedAt)
    .map((found): ExposureEntry => {
      const client: PathEntry = {
        type: 'client',
        id: found.entry.client_id,
        name: found.entry.client_name,
        identifier: found.entry.client_identifier,
      };
      return {
        kind: 'vault',
        recordId: found.entry.id,
        name: named(found.entry),
        path: [client],
        revealedAt: found.revealedAt,
        reveals: found.reveals,
        tracedByName: found.tracedByName,
      };
    });
}

/** Every secret the account revealed that is still stored and unchanged since, newest reveal first. */
export async function listExposure(
  db: D1Database,
  organizationId: string,
  accountId: string,
): Promise<ExposureEntry[]> {
  const entries = [
    ...(await historyEntries(db, organizationId, accountId, 'credentials')),
    ...(await historyEntries(db, organizationId, accountId, 'access')),
    ...(await vaultEntries(db, organizationId, accountId)),
  ];
  return entries.toSorted((a, b) => b.revealedAt.localeCompare(a.revealedAt));
}
