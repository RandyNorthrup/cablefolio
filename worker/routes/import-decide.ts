// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  articleChanges,
  changedLabels,
  contactChanges,
  fieldChanges,
  recordChanges,
  vlanChanges,
} from '../../shared/history.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { canDeleteNode } from '../../shared/roles.ts';
import { articlePatchSchema } from '../../shared/schemas/article.ts';
import { describeReading } from '../../shared/schemas/cable-reading.ts';
import { contactPatchSchema } from '../../shared/schemas/contact.ts';
import { IMPORT_ROW_KIND_LABELS, type ImportRowKind } from '../../shared/schemas/import-batch.ts';
import { itemPatchSchema } from '../../shared/schemas/item.ts';
import { propertyPatchSchema } from '../../shared/schemas/property.ts';
import { rackPatchSchema } from '../../shared/schemas/rack.ts';
import { recordPatchSchema } from '../../shared/schemas/record.ts';
import { roomPatchSchema } from '../../shared/schemas/room.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  VAULT_CATEGORY_LABELS,
  type VaultCategory,
  vaultCategorySchema,
  type VaultSecret,
} from '../../shared/schemas/vault.ts';
import { vlanPatchSchema } from '../../shared/schemas/vlan.ts';
import { vlanLabel } from '../../shared/vlan.ts';
import { deleteArticle, getArticle, updateArticle } from '../db/articles.ts';
import { deleteAttachment, getAttachment } from '../db/attachments.ts';
import { stampVerified } from '../db/audit-walk.ts';
import { deleteReading, dropIdOfReading } from '../db/cable-readings.ts';
import { deleteConnection, getConnection } from '../db/connections.ts';
import { deleteContact, getContact, updateContact } from '../db/contacts.ts';
import {
  type BatchRecord,
  decideRow,
  type Decider,
  heldBeyondBatch,
  type PendingRow,
  rejectOrphans,
  type StoredChange,
} from '../db/imports.ts';
import { getItem } from '../db/items.ts';
import { deleteNote, getNote } from '../db/notes.ts';
import { pathFor } from '../db/paths.ts';
import { getProperty } from '../db/properties.ts';
import { getRack } from '../db/racks.ts';
import { deleteRecord, getRecord, updateRecord } from '../db/records.ts';
import { getRoom } from '../db/rooms.ts';
import { nowIso } from '../db/time.ts';
import { deleteVaultEntry, getVaultEntry, updateVaultEntry } from '../db/vault.ts';
import { deleteVlan, getVlan, updateVlan } from '../db/vlans.ts';
import { assertWritableNow } from '../http/archive-guard.ts';
import { AppError, conflict, forbidden } from '../http/errors.ts';
import { removeDrop } from './drops.ts';
import { logChange, logLink, removeNode } from './history.ts';
import { describeOrigin } from './import.ts';
import { patchItem } from './items.ts';
import { patchProperty } from './properties.ts';
import { patchRack } from './racks.ts';
import { patchRoom } from './rooms.ts';
import { keysOf, sealOrgValue } from './sealed.ts';
import { openVaultSecret } from './vault.ts';
import type { AuditNodeType } from '../../shared/schemas/audit-walk.ts';
import type { NodeType } from '../../shared/schemas/common.ts';
import type { FieldChange } from '../../shared/schemas/history.ts';
import type { AppEnv } from '../app-env.ts';
import type { ScopeType } from '../db/scope.ts';
import type { Context } from 'hono';

// Deciding on the rows of an import. Accepting a record the import made marks
// it verified, with a history row on it naming the import; accepting a proposed
// change applies it through the record's own update, so the edit is recorded
// exactly as one typed on its form would be — and only while what the record
// holds is still what the proposal was made against. Rejecting a record the
// import made removes it through the record's own delete (a node's subtree goes
// to the recycle bin as any delete does), and is refused while anything sits
// under it that this import did not bring and is not still waiting on;
// rejecting a proposed change drops it and records that on the record. A
// refusal is reported per row with its reason, never as a failure of the rows
// around it.

/** Where a record's history is written, and its name; null when it is gone. */
async function historyNode(
  db: D1Database,
  kind: ImportRowKind,
  id: string,
): Promise<{ type: NodeType; id: string } | null> {
  switch (kind) {
    case 'client':
    case 'property':
    case 'room':
    case 'rack':
    case 'item':
    case 'drop': {
      return (await pathFor(db, kind, id)) === null ? null : { type: kind, id };
    }
    case 'link': {
      const link = await getConnection(db, id);
      return link === null ? null : { type: 'item', id: link.a.itemId };
    }
    case 'reading': {
      const dropId = await dropIdOfReading(db, id);
      return dropId === null ? null : { type: 'drop', id: dropId };
    }
    case 'contact':
    case 'note': {
      const row = kind === 'contact' ? await getContact(db, id) : await getNote(db, id);
      return row === null ? null : { type: row.nodeType, id: row.nodeId };
    }
    case 'article':
    case 'record':
    case 'vlan': {
      const row =
        kind === 'article'
          ? await getArticle(db, id)
          : kind === 'record'
            ? await getRecord(db, id)
            : await getVlan(db, id);
      if (row === null) {
        return null;
      }
      const propertyId = row.propertyId ?? null;
      return propertyId === null
        ? { type: 'client', id: row.clientId }
        : { type: 'property', id: propertyId };
    }
    case 'vault': {
      const entry = await getVaultEntry(db, id);
      return entry === null ? null : { type: 'client', id: entry.clientId };
    }
    case 'attachment': {
      const stored = await getAttachment(db, id);
      return stored === null
        ? null
        : { type: stored.attachment.nodeType, id: stored.attachment.nodeId };
    }
  }
}

/** The record a row is about, which must still be there to decide on. */
async function nodeOrRefuse(
  db: D1Database,
  row: PendingRow,
): Promise<{ type: NodeType; id: string }> {
  const node = await historyNode(db, row.kind, row.targetId);
  if (node === null) {
    throw conflict(`${row.label} has been removed since the import`);
  }
  return node;
}

async function verify(c: Context<AppEnv>, batch: BatchRecord, row: PendingRow): Promise<void> {
  const node = await nodeOrRefuse(c.env.DB, row);
  await logChange(c, {
    action: 'import_verified',
    ...node,
    summary: `${IMPORT_ROW_KIND_LABELS[row.kind]} verified: ${row.label} — from ${describeOrigin(batch)}`,
  });
}

/**
 * Whether somebody has edited a record since the import filed this row. A
 * record's own update is the only thing that moves `updatedAt`.
 */
function editedSince(row: PendingRow, updatedAt: string): boolean {
  return row.createdAt !== null && updatedAt > row.createdAt;
}

/** Refuse to delete what a person has worked on since: these kinds have no recycle bin to come back from. */
function refuseEdited(row: PendingRow, record: { readonly updatedAt: string } | null): void {
  if (record !== null && editedSince(row, record.updatedAt)) {
    throw conflict(
      `${row.label} was edited after the import; remove it by hand if it should not stay`,
    );
  }
}

const REJECTED = 'import rejected';

/** "Spectrum portal (import rejected)": a removal's history line when an import is rejected. */
function rejectedSummary(what: string): string {
  return `${what} (${REJECTED})`;
}

/** Remove a node the import made, unless something it did not bring sits under it. */
async function removeTreeNode(
  c: Context<AppEnv>,
  batch: BatchRecord,
  type: ScopeType,
  row: PendingRow,
): Promise<void> {
  if ((type === 'client' || type === 'property') && !canDeleteNode(c.get('user').role, type)) {
    throw forbidden(`Only an admin or the owner can remove a ${type}, so only they can reject one`);
  }
  const held = await heldBeyondBatch(c.env.DB, batch.id, type, row.targetId);
  if (held > 0) {
    throw conflict(
      `${row.label} holds ${String(held)} ${held === 1 ? 'record' : 'records'} this import did not bring or that a person has verified; move or remove ${held === 1 ? 'it' : 'them'} first`,
    );
  }
  if (!(await removeNode(c, type, row.targetId, REJECTED))) {
    throw conflict(`${row.label} has been removed since the import`);
  }
}

/** Remove a record the import made, through the record's own delete and its history row. */
async function removeCreated(
  c: Context<AppEnv>,
  batch: BatchRecord,
  row: PendingRow,
): Promise<void> {
  const db = c.env.DB;
  const node = await nodeOrRefuse(db, row);
  switch (row.kind) {
    case 'client':
    case 'property':
    case 'room':
    case 'rack':
    case 'item': {
      await removeTreeNode(c, batch, row.kind, row);
      return;
    }
    case 'drop': {
      await removeDrop(c, row.targetId, rejectedSummary('Removed'));
      return;
    }
    case 'link': {
      const link = await getConnection(db, row.targetId);
      if (link !== null && (await deleteConnection(db, row.targetId))) {
        await logLink(c, 'unlinked', link, REJECTED);
      }
      return;
    }
    case 'reading': {
      const removed = await deleteReading(db, node.id, row.targetId);
      if (removed !== null) {
        await logChange(c, {
          action: 'reading_removed',
          ...node,
          summary: rejectedSummary(describeReading(removed)),
        });
      }
      return;
    }
    case 'contact': {
      refuseEdited(row, await getContact(db, row.targetId));
      const contact = await deleteContact(db, row.targetId);
      if (contact !== null) {
        await logChange(c, {
          action: 'contact_removed',
          ...node,
          summary: rejectedSummary(contact.name),
        });
      }
      return;
    }
    case 'article': {
      refuseEdited(row, await getArticle(db, row.targetId));
      const article = await deleteArticle(db, row.targetId);
      if (article !== null) {
        await logChange(c, {
          action: 'article_removed',
          ...node,
          summary: rejectedSummary(article.title),
        });
      }
      return;
    }
    case 'record': {
      refuseEdited(row, await getRecord(db, row.targetId));
      const record = await deleteRecord(db, row.targetId);
      if (record !== null) {
        await logChange(c, {
          action: 'record_removed',
          ...node,
          summary: rejectedSummary(record.name),
        });
      }
      return;
    }
    case 'vault': {
      refuseEdited(row, await getVaultEntry(db, row.targetId));
      if (await deleteVaultEntry(db, row.targetId)) {
        await logChange(c, {
          action: 'vault_removed',
          ...node,
          summary: rejectedSummary(`Vault entry removed: ${row.label}`),
        });
      }
      return;
    }
    case 'vlan': {
      refuseEdited(row, await getVlan(db, row.targetId));
      const vlan = await deleteVlan(db, row.targetId);
      if (vlan !== null) {
        await logChange(c, {
          action: 'vlan_removed',
          ...node,
          summary: rejectedSummary(vlanLabel(vlan)),
        });
      }
      return;
    }
    case 'note': {
      const note = await deleteNote(db, row.targetId);
      if (note !== null) {
        await logChange(c, {
          action: 'note_removed',
          ...node,
          summary: rejectedSummary(row.label),
        });
      }
      return;
    }
    case 'attachment': {
      const stored = await deleteAttachment(db, row.targetId);
      if (stored !== null) {
        await c.env.PHOTOS.delete(stored.r2Key);
        await logChange(c, {
          action: 'attachment_removed',
          ...node,
          summary: rejectedSummary(`File removed: ${row.label}`),
        });
      }
      return;
    }
  }
}

/** The patch a proposal sets: each plain field's value by its key. */
function patchOf(changes: readonly StoredChange[]): Record<string, unknown> {
  return Object.fromEntries(
    changes.filter((change) => !change.secret).map((change) => [change.key, change.value]),
  );
}

/**
 * The fields of a proposal whose record has moved on since it was made: what
 * it held then (the change's `before`) is not what it holds now. Applying
 * those would write over an edit a person made after the import, so the
 * proposal is refused and the person decides again.
 */
function stale(
  changes: readonly StoredChange[],
  describe: (patch: Record<string, unknown>) => readonly FieldChange[],
): string[] {
  return changes
    .filter((change) => !change.secret)
    .filter((change) => {
      const now = describe({ [change.key]: change.value })[0];
      // Already what the import says: nothing would be written over.
      return now !== undefined && now.before !== change.before;
    })
    .map((change) => change.label);
}

function refuseStale(row: PendingRow, fields: readonly string[]): void {
  if (fields.length > 0) {
    throw conflict(
      `${fields.join(', ')} of ${row.label} changed after the import; reject this change and edit by hand`,
    );
  }
}

/** A record read for a proposal, or a refusal when it is gone. */
function present<T>(record: T | null, row: PendingRow): T {
  if (record === null) {
    throw conflict(`${row.label} has been removed since the import`);
  }
  return record;
}

/** The secret fields a proposal may name. */
const secretKeySchema = z.enum(['password', 'totpSeed', 'notes']);

/** Apply a proposed change to a vault entry: the plain category, and the sealed fields named. */
async function applyVault(c: Context<AppEnv>, row: PendingRow): Promise<void> {
  const keys = keysOf(c, 'The client vault');
  const entry = present(await getVaultEntry(c.env.DB, row.targetId), row);
  const category = row.changes.find((change) => change.key === 'category');
  const nextCategory: VaultCategory =
    category === undefined ? entry.category : z.parse(vaultCategorySchema, category.value);
  if (category !== undefined && VAULT_CATEGORY_LABELS[entry.category] !== category.before) {
    refuseStale(row, [category.label]);
  }
  // What a sealed field held when the proposal was made is not kept beside it,
  // so any edit since might be the password itself: the entry is left alone.
  const secrets = row.changes.filter((change) => change.secret);
  if (secrets.length > 0 && editedSince(row, entry.updatedAt)) {
    throw conflict(
      `${entry.label} was edited after the import; reject this change and edit by hand`,
    );
  }
  // Only the fields the proposal names are taken from it.
  const organizationId = c.get('organizationId');
  const current = await openVaultSecret(c.env.DB, keys, organizationId, entry.sealed, entry.id);
  const proposed =
    row.sealed === null
      ? current
      : await openVaultSecret(c.env.DB, keys, organizationId, row.sealed, entry.id);
  const secret: VaultSecret = { ...current };
  for (const change of secrets) {
    const key = z.parse(secretKeySchema, change.key);
    secret[key] = proposed[key];
  }
  const meta = { label: entry.label, category: nextCategory, username: entry.username };
  const sealed = await sealOrgValue(
    c.env.DB,
    keys,
    organizationId,
    JSON.stringify(secret),
    entry.id,
  );
  await updateVaultEntry(c.env.DB, entry.id, meta, sealed, c.get('user').id);
  await logChange(c, {
    action: 'vault_set',
    type: 'client',
    id: entry.clientId,
    summary: `Vault entry changed: ${entry.label} — ${row.changes.map((change) => change.label).join(', ')}`,
  });
}

/** A node of the tree a proposal can change. */
type NodeChangeKind = 'item' | 'property' | 'room' | 'rack';

/**
 * A proposed change to a node, applied through the node's own patch — the
 * same call its form and the history's revert make, which records the edit.
 * The patch is read back through the node's own patch schema, so a proposal
 * holds nothing the form could not have sent.
 */
async function applyNodeChange(
  c: Context<AppEnv>,
  kind: NodeChangeKind,
  row: PendingRow,
  patch: Readonly<Record<string, unknown>>,
): Promise<void> {
  const db = c.env.DB;
  const check = (record: Readonly<Record<string, unknown>> | null) => {
    const held = present(record, row);
    refuseStale(
      row,
      stale(row.changes, (one) => fieldChanges(kind, held, one)),
    );
  };
  switch (kind) {
    case 'item': {
      check(await getItem(db, row.targetId));
      await patchItem(c, row.targetId, z.parse(itemPatchSchema, patch));
      return;
    }
    case 'property': {
      check(await getProperty(db, row.targetId));
      await patchProperty(c, row.targetId, z.parse(propertyPatchSchema, patch));
      return;
    }
    case 'room': {
      check(await getRoom(db, row.targetId));
      await patchRoom(c, row.targetId, z.parse(roomPatchSchema, patch));
      return;
    }
    case 'rack': {
      check(await getRack(db, row.targetId));
      await patchRack(c, row.targetId, z.parse(rackPatchSchema, patch));
      return;
    }
  }
}

/** Apply a proposed change through the record's own update, when the record has not moved on. */
async function applyChange(c: Context<AppEnv>, row: PendingRow): Promise<void> {
  const db = c.env.DB;
  const patch = patchOf(row.changes);
  switch (row.kind) {
    case 'item':
    case 'property':
    case 'room':
    case 'rack': {
      await applyNodeChange(c, row.kind, row, patch);
      return;
    }
    case 'contact': {
      const before = present(await getContact(db, row.targetId), row);
      const typed = z.parse(contactPatchSchema, patch);
      refuseStale(
        row,
        stale(row.changes, (one) => contactChanges(before, z.parse(contactPatchSchema, one))),
      );
      const fields = contactChanges(before, typed);
      await updateContact(db, row.targetId, typed);
      await logChange(c, {
        action: 'contact_edited',
        type: before.nodeType,
        id: before.nodeId,
        summary: `${before.name}: ${changedLabels(fields)}`,
        fields,
      });
      return;
    }
    case 'article': {
      const before = present(await getArticle(db, row.targetId), row);
      const typed = z.parse(articlePatchSchema, patch);
      refuseStale(
        row,
        stale(row.changes, (one) => articleChanges(before, z.parse(articlePatchSchema, one))),
      );
      const fields = articleChanges(before, typed);
      await updateArticle(db, row.targetId, typed);
      await logChange(c, {
        action: 'article_edited',
        ...(await nodeOrRefuse(db, row)),
        summary: `${before.title}: ${changedLabels(fields)}`,
        fields,
      });
      return;
    }
    case 'record': {
      const before = present(await getRecord(db, row.targetId), row);
      const typed = z.parse(recordPatchSchema, patch);
      refuseStale(
        row,
        stale(row.changes, (one) => recordChanges(before, z.parse(recordPatchSchema, one))),
      );
      const fields = recordChanges(before, typed);
      await updateRecord(db, row.targetId, typed);
      await logChange(c, {
        action: 'record_edited',
        ...(await nodeOrRefuse(db, row)),
        summary: `${before.name}: ${changedLabels(fields)}`,
        fields,
      });
      return;
    }
    case 'vlan': {
      const before = present(await getVlan(db, row.targetId), row);
      const typed = z.parse(vlanPatchSchema, patch);
      refuseStale(
        row,
        stale(row.changes, (one) => vlanChanges(before, z.parse(vlanPatchSchema, one))),
      );
      const fields = vlanChanges(before, typed);
      const vlan = present(await updateVlan(db, row.targetId, typed), row);
      await logChange(c, {
        action: 'vlan_edited',
        ...(await nodeOrRefuse(db, row)),
        summary: `${vlanLabel(vlan)}: ${changedLabels(fields)}`,
        fields,
      });
      return;
    }
    case 'vault': {
      await applyVault(c, row);
      return;
    }
    case 'client':
    case 'drop':
    case 'link':
    case 'reading':
    case 'note':
    case 'attachment': {
      throw conflict(`A ${midSentence(IMPORT_ROW_KIND_LABELS[row.kind])} has no changes to apply`);
    }
  }
}

async function dropChange(c: Context<AppEnv>, batch: BatchRecord, row: PendingRow): Promise<void> {
  const node = await historyNode(c.env.DB, row.kind, row.targetId);
  if (node === null) {
    // The record went since; there is nothing left the change could have touched.
    return;
  }
  await logChange(c, {
    action: 'import_change_rejected',
    ...node,
    summary: `${row.label}: ${row.changes.map((change) => change.label).join(', ')} — from ${describeOrigin(batch)}`,
  });
}

/** What one decision request settled and what it could not. */
export interface Decided {
  readonly decided: number;
  readonly refused: { rowId: string; label: string; reason: string }[];
}

const AUDIT_NODE_KINDS: ReadonlySet<string> = new Set<AuditNodeType>([
  'room',
  'rack',
  'item',
  'drop',
]);

function isAuditNodeKind(kind: ImportRowKind): kind is AuditNodeType {
  return AUDIT_NODE_KINDS.has(kind);
}

/**
 * Settle each row in turn; a row refused (a record changed since, something
 * held under it) is reported with the reason and the rest go on. Afterwards
 * every waiting row whose record went with one just rejected is settled as
 * rejected too.
 */
export async function decideRows(
  c: Context<AppEnv>,
  batch: BatchRecord,
  decision: 'accept' | 'reject',
  rows: readonly PendingRow[],
): Promise<Decided> {
  const user = c.get('user');
  const by: Decider = {
    userId: user.id,
    userName: shownName(user),
    at: nowIso(),
  };
  let decided = 0;
  const refused: Decided['refused'] = [];
  for (const row of rows) {
    try {
      // The import names the client it was made for; the record may have moved since.
      const node = await historyNode(c.env.DB, row.kind, row.targetId);
      const path = node === null ? null : await pathFor(c.env.DB, node.type, node.id);
      if (path !== null) {
        await assertWritableNow(c, path);
      }
      if (decision === 'accept') {
        await (row.action === 'create' ? verify(c, batch, row) : applyChange(c, row));
        // Accepted review rows stamp "last verified" on verifiable nodes.
        if (isAuditNodeKind(row.kind)) {
          await stampVerified(c.env.DB, row.kind, row.targetId, by.at, by.userName);
        }
      } else {
        await (row.action === 'create' ? removeCreated(c, batch, row) : dropChange(c, batch, row));
      }
      await decideRow(c.env.DB, row.id, decision === 'accept' ? 'accepted' : 'rejected', by).run();
      decided += 1;
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= HTTP_STATUS.INTERNAL_SERVER_ERROR) {
        throw error;
      }
      refused.push({ rowId: row.id, label: row.label, reason: error.message });
    }
  }
  if (decision === 'reject') {
    await rejectOrphans(c.env.DB, batch.id, by);
  }
  return { decided, refused };
}
