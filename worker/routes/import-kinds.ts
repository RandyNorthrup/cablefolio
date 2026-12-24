// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  articleChanges,
  contactChanges,
  fieldChanges,
  recordChanges,
  vlanChanges,
} from '../../shared/history.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { articleInputSchema, articlePatchSchema } from '../../shared/schemas/article.ts';
import { type NodeType, nodeTypeSchema } from '../../shared/schemas/common.ts';
import { contactInputSchema, contactPatchSchema } from '../../shared/schemas/contact.ts';
import {
  IMPORT_ROW_KIND_LABELS,
  type ImportRowKind,
  type MigrationRow,
} from '../../shared/schemas/import-batch.ts';
import { itemInputSchema, type Item, macClash } from '../../shared/schemas/item.ts';
import { propertyInputSchema } from '../../shared/schemas/property.ts';
import { rackInputSchema } from '../../shared/schemas/rack.ts';
import {
  RECORD_KIND_LABELS,
  recordInputSchema,
  recordPatchSchema,
} from '../../shared/schemas/record.ts';
import { roomInputSchema } from '../../shared/schemas/room.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  VAULT_CATEGORY_LABELS,
  VAULT_SECRET_LABELS,
  type VaultSecret,
  vaultEntryName,
} from '../../shared/schemas/vault.ts';
import { vlanInputSchema, vlanPatchSchema } from '../../shared/schemas/vlan.ts';
import { vlanLabel } from '../../shared/vlan.ts';
import { articleIdTitled, createArticle, getArticle } from '../db/articles.ts';
import { archivedAbove, clientIdNamed, createClient, getClient } from '../db/clients.ts';
import { contactIdNamed, createContact, getContact } from '../db/contacts.ts';
import { newId } from '../db/ids.ts';
import { type BatchRecord, refTarget, type RefTarget, type StoredChange } from '../db/imports.ts';
import { createItem, listItemsByProperty } from '../db/items.ts';
import { createNote, noteIdWithBody } from '../db/notes.ts';
import { propertyIdOf } from '../db/paths.ts';
import { createProperty, getProperty, propertyIdNamed } from '../db/properties.ts';
import { createRack, getRack, rackIdNamedInProperty } from '../db/racks.ts';
import { createRecord, getRecord, recordIdNamed } from '../db/records.ts';
import { addRelationship } from '../db/relationships.ts';
import { createRoom, getRoom, topRoomIdNamed } from '../db/rooms.ts';
import { createVaultEntry, getVaultEntry, vaultEntryIdFor } from '../db/vault.ts';
import { createVlan, getVlan, vlanIdWithTag } from '../db/vlans.ts';
import { AppError } from '../http/errors.ts';
import { logChange, logCreate } from './history.ts';
import { firstIssue, Identities, itemChanges, itemDetail, proposedChanges } from './import.ts';
import { placeOf } from './place.ts';
import { assertItemFitsContainer, resolveItemName } from './rules.ts';
import { keysOf, sealOrgValue } from './sealed.ts';
import { assertSeedDecodes, openVaultSecret } from './vault.ts';
import type { AppEnv } from '../app-env.ts';
import type { ItemContainer } from '../db/items.ts';
import type { Context } from 'hono';

// The rows of a migration into the map, one at a time. Each kind is matched
// first against what the map already holds — a client by its name, a property
// by its name under the client, a device by its MAC or serial, a vault entry by
// its label and username, a VLAN by its tag, an article by its title, a record
// by its kind and name, a contact by name — and a match is never written over:
// the fields the file says differently come back as a proposed change for the
// review, and a match that differs in nothing as already recorded. Anything new
// is made through the same repository call and history row the form's own route
// uses, so an imported record reads like any other once a person has verified
// it.
//
// A row belongs under the row its `parent` names (a ref of the same batch),
// or under the batch's own client when it names none. A parent the import
// skipped, or one under an archived client or property, skips the row with
// the reason.

/** What became of one row: the queue row's facts bar its place in the batch. */
export interface Ingested {
  readonly kind: ImportRowKind;
  readonly action: 'create' | 'change' | 'same' | 'skip';
  readonly targetId: string;
  readonly label: string;
  readonly detail: string;
  readonly changes: readonly StoredChange[];
  readonly sealed: string | null;
}

/** The batch a chunk goes into, with what earlier rows of it resolved to. */
export class IngestContext {
  private readonly refs = new Map<string, RefTarget | null>();
  private readonly identities = new Map<string, Identities>();

  constructor(
    readonly c: Context<AppEnv>,
    readonly batch: BatchRecord,
  ) {}

  get db(): D1Database {
    return this.c.env.DB;
  }

  /** What a ref of this batch names, or null when nothing in it does. */
  async ref(ref: string): Promise<RefTarget | null> {
    if (!this.refs.has(ref)) {
      this.refs.set(ref, await refTarget(this.db, this.batch.id, ref));
    }
    return this.refs.get(ref) ?? null;
  }

  /** Remember what a row of this chunk became, so a later row of the same chunk finds it. */
  remember(ref: string, target: RefTarget): void {
    if (ref !== '') {
      this.refs.set(ref, target);
    }
  }

  /** The devices a property holds by MAC and serial, read once per chunk. */
  async identitiesOf(propertyId: string): Promise<Identities> {
    let known = this.identities.get(propertyId);
    if (known === undefined) {
      known = new Identities(await listItemsByProperty(this.db, propertyId));
      this.identities.set(propertyId, known);
    }
    return known;
  }
}

/** A reason a row cannot be imported, thrown inside a kind's reader and turned into a skip. */
class Skip extends Error {}

function created(kind: ImportRowKind, id: string, label: string, detail: string): Ingested {
  return { kind, action: 'create', targetId: id, label, detail, changes: [], sealed: null };
}

/** A record the row matched: already as recorded, or with what the row would change. */
function matched(
  kind: ImportRowKind,
  id: string,
  label: string,
  detail: string,
  changes: readonly StoredChange[],
  sealed: string | null = null,
): Ingested {
  return {
    kind,
    action: changes.length === 0 ? 'same' : 'change',
    targetId: id,
    label,
    detail,
    changes,
    sealed: changes.length === 0 ? null : sealed,
  };
}

/** The fields of `given` that carry a value and differ from `stored`: what an import may propose. */
function differing(
  stored: Readonly<Record<string, unknown>>,
  given: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(given)) {
    if (!BLANKS.has(value) && stored[key] !== value) {
      patch[key] = value;
    }
  }
  return patch;
}

/** What a field the file leaves empty holds: it proposes nothing. */
const BLANKS: ReadonlySet<unknown> = new Set(['', null, undefined]);

/** Where a row lands: a client, and the property under it when the parent is one. */
interface Owner {
  readonly clientId: string;
  readonly propertyId: string | null;
  readonly name: string;
}

/** The record a parent ref names, or the reason the row has nowhere to go. */
async function parentTarget(ctx: IngestContext, parent: string): Promise<RefTarget> {
  const target = await ctx.ref(parent);
  if (target === null) {
    throw new Skip(`Nothing earlier in the file is ${parent}`);
  }
  if (target.action === 'skip') {
    throw new Skip(`${target.label} was skipped, so this row has nowhere to go`);
  }
  return target;
}

/** The client and property above any node a parent names. */
async function ownerOfNode(ctx: IngestContext, target: RefTarget): Promise<Owner> {
  if (target.kind === 'client') {
    const client = await getClient(ctx.db, target.targetId);
    if (client === null) {
      throw new Skip(`${target.label} has been removed since`);
    }
    return { clientId: client.id, propertyId: null, name: client.name };
  }
  const room = target.kind === 'room' ? await getRoom(ctx.db, target.targetId) : null;
  const propertyId = target.kind === 'property' ? target.targetId : (room?.propertyId ?? null);
  const property = propertyId === null ? null : await getProperty(ctx.db, propertyId);
  if (property === null) {
    throw new Skip(`${target.label} is not a client or a property`);
  }
  return { clientId: property.clientId, propertyId: property.id, name: property.name };
}

/** Refuse a place outside the batch's client, or under an archived client or property. */
async function guardPlace(
  ctx: IngestContext,
  place: { readonly clientId: string; readonly propertyId: string | null },
): Promise<void> {
  if (ctx.batch.clientId !== null && place.clientId !== ctx.batch.clientId) {
    throw new Skip('The row belongs to another client than the one this import is into');
  }
  const archived = await archivedAbove(ctx.db, place);
  if (archived !== null) {
    throw new Skip(`${archived.name} is archived; unarchive it to import into it`);
  }
}

/** The client above a property, for the guard. */
async function placeOfProperty(
  ctx: IngestContext,
  propertyId: string,
): Promise<{ clientId: string; propertyId: string }> {
  const property = await getProperty(ctx.db, propertyId);
  if (property === null) {
    throw new Skip('Its property has been removed since');
  }
  return { clientId: property.clientId, propertyId };
}

/**
 * The client (and property, when `withProperty` and the parent is one) a row
 * lands under, refused when it is archived or outside the batch's client.
 */
async function ownerOf(ctx: IngestContext, parent: string, withProperty: boolean): Promise<Owner> {
  let owner: Owner;
  if (parent === '') {
    const clientId = ctx.batch.clientId;
    const client = clientId === null ? null : await getClient(ctx.db, clientId);
    if (client === null) {
      throw new Skip('The row names no client, and the import is not into one');
    }
    owner = { clientId: client.id, propertyId: null, name: client.name };
  } else {
    owner = await ownerOfNode(ctx, await parentTarget(ctx, parent));
  }
  await guardPlace(ctx, owner);
  return withProperty || owner.propertyId === null
    ? owner
    : { clientId: owner.clientId, propertyId: null, name: owner.name };
}

/** The property a row names as its parent, refused when it is not one. */
async function propertyOf(
  ctx: IngestContext,
  parent: string,
): Promise<Owner & { propertyId: string }> {
  const owner = await ownerOf(ctx, parent, true);
  if (owner.propertyId === null) {
    throw new Skip('A device or a room belongs under a property');
  }
  return { ...owner, propertyId: owner.propertyId };
}

async function ingestClient(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'client' }>,
): Promise<Ingested> {
  // An import into one client makes no clients: every client row is that one.
  if (ctx.batch.clientId !== null) {
    const client = await getClient(ctx.db, ctx.batch.clientId);
    if (client === null) {
      throw new Skip('The client this import is into has been removed');
    }
    return matched('client', client.id, client.name, 'The client this import is into', []);
  }
  // An account-wide migration matches and makes clients of its own organization
  // only: another organization's client of the same name is never found, and
  // never written into.
  const organizationId = ctx.c.get('organizationId');
  const existing = await clientIdNamed(ctx.db, organizationId, row.name);
  if (existing !== null) {
    return matched('client', existing, row.name, 'Already a client', []);
  }
  const client = await createClient(ctx.db, organizationId, { name: row.name });
  await logCreate(ctx.c, 'client', client.id, 'Client');
  return created('client', client.id, client.name, 'New client');
}

const ADDRESS_KEYS = ['addressLine1', 'addressLine2', 'city', 'region', 'postalCode'] as const;

async function ingestProperty(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'property' }>,
): Promise<Ingested> {
  const owner = await ownerOf(ctx, row.parent, false);
  const address = Object.fromEntries(ADDRESS_KEYS.map((key) => [key, row[key]]));
  const where = [row.addressLine1, row.city].filter((part) => part !== '').join(', ');
  const existingId = await propertyIdNamed(ctx.db, owner.clientId, row.name);
  const existing = existingId === null ? null : await getProperty(ctx.db, existingId);
  if (existing !== null) {
    const changes = proposedChanges(
      (one) => fieldChanges('property', existing, one),
      differing(existing, address),
    );
    return matched('property', existing.id, existing.name, `Already at ${owner.name}`, changes);
  }
  const input = z.parse(propertyInputSchema, { name: row.name, kind: 'business', ...address });
  const property = await createProperty(ctx.db, owner.clientId, input, await placeOf(ctx.c, input));
  await logCreate(ctx.c, 'property', property.id, 'Property');
  return created('property', property.id, property.name, where === '' ? owner.name : where);
}

async function ingestRoom(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'room' }>,
): Promise<Ingested> {
  const owner = await propertyOf(ctx, row.parent);
  const existing = await topRoomIdNamed(ctx.db, owner.propertyId, row.name);
  if (existing !== null) {
    return matched('room', existing, row.name, `Already in ${owner.name}`, []);
  }
  const room = await createRoom(
    ctx.db,
    owner.propertyId,
    null,
    z.parse(roomInputSchema, { name: row.name, floor: '' }),
  );
  await logCreate(ctx.c, 'room', room.id, 'Room');
  return created('room', room.id, room.name, owner.name);
}

async function ingestRack(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'rack' }>,
): Promise<Ingested> {
  const parent = await parentTarget(ctx, row.parent);
  const room = parent.kind === 'room' ? await getRoom(ctx.db, parent.targetId) : null;
  if (room === null) {
    throw new Skip('A rack belongs in a room');
  }
  const owner = await ownerOf(ctx, row.parent, true);
  const existingId = await rackIdNamedInProperty(ctx.db, room.propertyId, row.name);
  const existing = existingId === null ? null : await getRack(ctx.db, existingId);
  if (existing !== null) {
    const changes = proposedChanges(
      (one) => fieldChanges('rack', existing, one),
      differing(existing, { units: row.units, role: row.role }),
    );
    return matched('rack', existing.id, existing.name, `Already in ${owner.name}`, changes);
  }
  const rack = await createRack(
    ctx.db,
    room.id,
    z.parse(rackInputSchema, {
      name: row.name,
      units: row.units,
      role: row.role,
      depth: '',
      mountType: '',
    }),
  );
  await logCreate(ctx.c, 'rack', rack.id, 'Rack');
  return created('rack', rack.id, rack.name, `${room.name} · ${owner.name}`);
}

/** Where a device of a migration goes: a rack the batch made, a room, or the property's unplaced list. */
async function itemPlace(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'item' }>,
): Promise<{ container: ItemContainer; propertyId: string; where: string }> {
  if (row.rack !== '') {
    const target = await parentTarget(ctx, row.rack);
    const rack = target.kind === 'rack' ? await getRack(ctx.db, target.targetId) : null;
    const room = rack === null ? null : await getRoom(ctx.db, rack.roomId);
    if (rack === null || room === null) {
      throw new Skip(`${target.label} is not a rack`);
    }
    await guardPlace(ctx, await placeOfProperty(ctx, room.propertyId));
    return { container: { rackId: rack.id }, propertyId: room.propertyId, where: rack.name };
  }
  const parent = row.parent === '' ? null : await parentTarget(ctx, row.parent);
  if (parent?.kind === 'room') {
    const room = await getRoom(ctx.db, parent.targetId);
    if (room === null) {
      throw new Skip(`${parent.label} has been removed since`);
    }
    await guardPlace(ctx, await placeOfProperty(ctx, room.propertyId));
    return { container: { roomId: room.id }, propertyId: room.propertyId, where: room.name };
  }
  const owner = await propertyOf(ctx, row.parent);
  return {
    container: { propertyId: owner.propertyId },
    propertyId: owner.propertyId,
    where: `${owner.name}, not yet placed`,
  };
}

async function ingestItem(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'item' }>,
): Promise<Ingested> {
  const { container, propertyId, where } = await itemPlace(ctx, row);
  const identities = await ctx.identitiesOf(propertyId);
  const duplicate = identities.duplicateOf(row);
  if (duplicate !== null) {
    return matched(
      'item',
      duplicate.item.id,
      duplicate.item.name,
      duplicate.reason,
      itemChanges(duplicate.item, row),
    );
  }
  const clash = macClash(row.macAddress, row.extraMacs ?? []);
  if (clash !== null) {
    throw new Skip(clash);
  }
  assertItemFitsContainer(row.type, row.details, container);
  const name = await resolveItemName(ctx.db, propertyId, row.type, row.name);
  const parsed = z.safeParse(itemInputSchema, {
    ...row,
    name,
    locationNote: '',
    units: row.units,
    parentItemId: null,
    warrantyEnds: row.warrantyEnds,
  });
  if (!parsed.success) {
    throw new Skip(firstIssue(parsed.error));
  }
  const item: Item = await createItem(ctx.db, container, parsed.data);
  await logCreate(ctx.c, 'item', item.id, ITEM_TYPE_DEFINITIONS[item.type].label);
  identities.remember(item);
  return created('item', item.id, item.name, itemDetail(where, row));
}

/** The node a contact, note, or file sits on: a client or a property for a contact. */
function contactNode(owner: Owner): { nodeType: 'client' | 'property'; nodeId: string } {
  return owner.propertyId === null
    ? { nodeType: 'client', nodeId: owner.clientId }
    : { nodeType: 'property', nodeId: owner.propertyId };
}

async function ingestContact(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'contact' }>,
): Promise<Ingested> {
  const owner = await ownerOf(ctx, row.parent, true);
  const { nodeType, nodeId } = contactNode(owner);
  const facts = { role: row.role, phone: row.phone, email: row.email };
  const detail = [row.role, row.email, row.phone].filter((part) => part !== '').join(' · ');
  const existingId = await contactIdNamed(ctx.db, nodeType, nodeId, row.name);
  const existing = existingId === null ? null : await getContact(ctx.db, existingId);
  if (existing !== null) {
    const changes = proposedChanges(
      (one) => contactChanges(existing, z.parse(contactPatchSchema, one)),
      differing(existing, facts),
    );
    return matched('contact', existing.id, existing.name, `Already at ${owner.name}`, changes);
  }
  const contact = await createContact(
    ctx.db,
    nodeType,
    nodeId,
    z.parse(contactInputSchema, { name: row.name, ...facts }),
  );
  await logChange(ctx.c, {
    action: 'contact_added',
    type: nodeType,
    id: nodeId,
    summary: contact.name,
  });
  return created('contact', contact.id, contact.name, detail === '' ? owner.name : detail);
}

async function ingestArticle(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'article' }>,
): Promise<Ingested> {
  const owner = await ownerOf(ctx, row.parent, true);
  const existingId = await articleIdTitled(ctx.db, owner.clientId, owner.propertyId, row.title);
  const existing = existingId === null ? null : await getArticle(ctx.db, existingId);
  if (existing !== null) {
    const changes = proposedChanges(
      (one) => articleChanges(existing, z.parse(articlePatchSchema, one)),
      differing(existing, { body: row.body, folder: row.folder }),
    );
    return matched('article', existing.id, existing.title, `Already at ${owner.name}`, changes);
  }
  const user = ctx.c.get('user');
  const article = await createArticle(
    ctx.db,
    owner.clientId,
    owner.propertyId,
    z.parse(articleInputSchema, { title: row.title, body: row.body, folder: row.folder }),
    { userId: user.id, username: user.username, displayName: user.displayName },
  );
  await logChange(ctx.c, {
    action: 'article_added',
    type: owner.propertyId === null ? 'client' : 'property',
    id: owner.propertyId ?? owner.clientId,
    summary: article.title,
  });
  const folder = row.folder === '' ? '' : ` · ${row.folder}`;
  return created('article', article.id, article.title, `${owner.name}${folder}`);
}

async function ingestRecord(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'record' }>,
): Promise<Ingested> {
  const owner = await ownerOf(ctx, row.parent, true);
  const facts = {
    identifier: row.identifier,
    expiresOn: row.expiresOn,
    renewalNotes: row.renewalNotes,
  };
  const what = RECORD_KIND_LABELS[row.recordKind];
  const detail = row.expiresOn === '' ? what : `${what} · expires ${row.expiresOn}`;
  const existingId = await recordIdNamed(
    ctx.db,
    owner.clientId,
    owner.propertyId,
    row.recordKind,
    row.name,
  );
  const existing = existingId === null ? null : await getRecord(ctx.db, existingId);
  if (existing !== null) {
    const changes = proposedChanges(
      (one) => recordChanges(existing, z.parse(recordPatchSchema, one)),
      differing(existing, facts),
    );
    return matched('record', existing.id, existing.name, detail, changes);
  }
  const record = await createRecord(
    ctx.db,
    owner.clientId,
    z.parse(recordInputSchema, { kind: row.recordKind, name: row.name, ...facts }),
    undefined,
    owner.propertyId,
  );
  await logChange(ctx.c, {
    action: 'record_added',
    type: owner.propertyId === null ? 'client' : 'property',
    id: owner.propertyId ?? owner.clientId,
    summary: record.name,
  });
  return created('record', record.id, record.name, detail);
}

const VAULT_FEATURE = 'The client vault';
const SECRET_KEYS = ['password', 'totpSeed', 'notes'] as const;

/** Relate a new vault entry to the device or property the export ties it to. */
async function relateLogin(
  ctx: IngestContext,
  entryId: string,
  clientId: string,
  link: string,
): Promise<string> {
  if (link === '') {
    return '';
  }
  const target = await ctx.ref(link);
  const toType: NodeType | null =
    target?.kind === 'item' || target?.kind === 'property' ? target.kind : null;
  if (target === null || target.action === 'skip' || toType === null) {
    return '';
  }
  await addRelationship(ctx.db, 'vault', entryId, {
    kind: 'controls',
    toType,
    toId: target.targetId,
    note: '',
  });
  await logChange(ctx.c, {
    action: 'linked',
    type: 'client',
    id: clientId,
    summary: 'Relationship added',
  });
  return ` · for ${target.label}`;
}

async function ingestVault(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'vault' }>,
): Promise<Ingested> {
  // A password is sealed the moment it arrives; without the key nothing is stored at all.
  const keys = keysOf(ctx.c, VAULT_FEATURE);
  const owner = await ownerOf(ctx, row.parent, false);
  try {
    assertSeedDecodes(row.totpSeed);
  } catch (error) {
    throw new Skip(error instanceof Error ? error.message : 'The one-time-code seed is not base32');
  }
  const meta = { label: row.label, category: row.category, username: row.username };
  const given: VaultSecret = { password: row.password, totpSeed: row.totpSeed, notes: row.notes };
  const detail = [row.username, VAULT_CATEGORY_LABELS[row.category]]
    .filter((part) => part !== '')
    .join(' · ');
  const organizationId = ctx.c.get('organizationId');
  const existingId = await vaultEntryIdFor(ctx.db, owner.clientId, row.label, row.username);
  const existing = existingId === null ? null : await getVaultEntry(ctx.db, existingId);
  if (existing !== null) {
    const stored = await openVaultSecret(
      ctx.db,
      keys,
      organizationId,
      existing.sealed,
      existing.id,
    );
    // Each secret field is named, never shown: the review says what differs, not what it is.
    const changes: StoredChange[] = SECRET_KEYS.filter(
      (key) => given[key] !== '' && given[key] !== stored[key],
    ).map((key) => ({ key, label: VAULT_SECRET_LABELS[key], before: '', after: '', secret: true }));
    if (row.category !== 'other' && row.category !== existing.category) {
      changes.push({
        key: 'category',
        label: 'Category',
        before: VAULT_CATEGORY_LABELS[existing.category],
        after: VAULT_CATEGORY_LABELS[row.category],
        secret: false,
        value: row.category,
      });
    }
    const proposal: VaultSecret = {
      password: given.password === '' ? stored.password : given.password,
      totpSeed: given.totpSeed === '' ? stored.totpSeed : given.totpSeed,
      notes: given.notes === '' ? stored.notes : given.notes,
    };
    const sealed = changes.some((change) => change.secret)
      ? await sealOrgValue(ctx.db, keys, organizationId, JSON.stringify(proposal), existing.id)
      : null;
    return matched('vault', existing.id, existing.label, detail, changes, sealed);
  }
  const id = newId();
  const sealed = await sealOrgValue(ctx.db, keys, organizationId, JSON.stringify(given), id);
  const entry = await createVaultEntry(
    ctx.db,
    id,
    owner.clientId,
    meta,
    sealed,
    ctx.c.get('user').id,
  );
  await logChange(ctx.c, {
    action: 'vault_set',
    type: 'client',
    id: owner.clientId,
    summary: `Vault entry added: ${vaultEntryName(meta)}`,
  });
  const linked = await relateLogin(ctx, entry.id, owner.clientId, row.link);
  return created('vault', entry.id, entry.label, `${detail === '' ? owner.name : detail}${linked}`);
}

async function ingestVlan(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'vlan' }>,
): Promise<Ingested> {
  const owner = await ownerOf(ctx, row.parent, true);
  const facts = { name: row.name, subnet: row.subnet, gateway: row.gateway, notes: row.notes };
  const existingId = await vlanIdWithTag(ctx.db, owner.clientId, owner.propertyId, row.tag);
  const existing = existingId === null ? null : await getVlan(ctx.db, existingId);
  if (existing !== null) {
    const changes = proposedChanges(
      (one) => vlanChanges(existing, z.parse(vlanPatchSchema, one)),
      differing(existing, facts),
    );
    return matched('vlan', existing.id, vlanLabel(existing), `Already at ${owner.name}`, changes);
  }
  const parsed = z.safeParse(vlanInputSchema, {
    tag: row.tag,
    ...facts,
    purpose: '',
    subnet6: '',
    gateway6: '',
    dhcpStart: '',
    dhcpEnd: '',
  });
  if (!parsed.success) {
    throw new Skip(firstIssue(parsed.error));
  }
  const vlan = await createVlan(ctx.db, owner.clientId, owner.propertyId, parsed.data);
  await logChange(ctx.c, {
    action: 'vlan_added',
    type: owner.propertyId === null ? 'client' : 'property',
    id: owner.propertyId ?? owner.clientId,
    summary: vlanLabel(vlan),
  });
  return created('vlan', vlan.id, vlanLabel(vlan), row.subnet === '' ? owner.name : row.subnet);
}

/** The node a note sits on: the parent row's record, or the batch's client. */
async function noteNode(
  ctx: IngestContext,
  parent: string,
): Promise<{ type: NodeType; id: string; name: string }> {
  if (parent === '') {
    const owner = await ownerOf(ctx, '', false);
    return { type: 'client', id: owner.clientId, name: owner.name };
  }
  const target = await parentTarget(ctx, parent);
  const node = z.safeParse(nodeTypeSchema, target.kind);
  if (!node.success || node.data === 'drop') {
    throw new Skip(`A note cannot sit on a ${midSentence(IMPORT_ROW_KIND_LABELS[target.kind])}`);
  }
  // The client above the node is checked for the archive and the batch's scope.
  if (target.kind === 'rack') {
    const rack = await getRack(ctx.db, target.targetId);
    const room = rack === null ? null : await getRoom(ctx.db, rack.roomId);
    if (room === null) {
      throw new Skip(`${target.label} has been removed since`);
    }
    await guardPlace(ctx, await placeOfProperty(ctx, room.propertyId));
  } else if (target.kind === 'item') {
    const propertyId = (await propertyIdOf(ctx.db, 'item', target.targetId)) ?? '';
    await guardPlace(ctx, await placeOfProperty(ctx, propertyId));
  } else {
    await ownerOf(ctx, parent, true);
  }
  return { type: node.data, id: target.targetId, name: target.label };
}

async function ingestNote(
  ctx: IngestContext,
  row: Extract<MigrationRow, { kind: 'note' }>,
): Promise<Ingested> {
  const node = await noteNode(ctx, row.parent);
  const label = row.text.split('\n', 1)[0] ?? row.text;
  const existing = await noteIdWithBody(ctx.db, node.type, node.id, row.text);
  if (existing !== null) {
    return matched('note', existing, label, `Already on ${node.name}`, []);
  }
  const user = ctx.c.get('user');
  const note = await createNote(ctx.db, {
    nodeType: node.type,
    nodeId: node.id,
    userId: user.id,
    username: user.username,
    displayName: shownName(user) === user.username ? '' : user.displayName,
    body: row.text,
    level: 'info',
    pinned: false,
  });
  await logChange(ctx.c, { action: 'note_added', type: node.type, id: node.id, summary: label });
  return created('note', note.id, label, `On ${node.name}`);
}

/** A row that could not be imported, with the reason. */
function skipped(row: MigrationRow, reason: string): Ingested {
  return {
    kind: row.kind,
    action: 'skip',
    targetId: '',
    label: migrationRowLabel(row),
    detail: reason,
    changes: [],
    sealed: null,
  };
}

/** Read one migration row into the map; a row that cannot be imported comes back as a skip. */
export async function ingestRow(ctx: IngestContext, row: MigrationRow): Promise<Ingested> {
  try {
    switch (row.kind) {
      case 'client': {
        return await ingestClient(ctx, row);
      }
      case 'property': {
        return await ingestProperty(ctx, row);
      }
      case 'room': {
        return await ingestRoom(ctx, row);
      }
      case 'rack': {
        return await ingestRack(ctx, row);
      }
      case 'item': {
        return await ingestItem(ctx, row);
      }
      case 'contact': {
        return await ingestContact(ctx, row);
      }
      case 'article': {
        return await ingestArticle(ctx, row);
      }
      case 'record': {
        return await ingestRecord(ctx, row);
      }
      case 'vault': {
        return await ingestVault(ctx, row);
      }
      case 'vlan': {
        return await ingestVlan(ctx, row);
      }
      case 'note': {
        return await ingestNote(ctx, row);
      }
    }
  } catch (error) {
    // A rule the form's own route enforces (a type that cannot stand in a
    // room, a VLAN tag already taken) skips the row with its words; anything
    // else — a database failure, a missing key — fails the request.
    if (error instanceof z.core.$ZodError) {
      return skipped(row, firstIssue(error));
    }
    const known =
      error instanceof Skip ||
      (error instanceof AppError && error.status < HTTP_STATUS.INTERNAL_SERVER_ERROR);
    if (!known) {
      throw error;
    }
    return skipped(row, error.message);
  }
}

/** What a migration row is called before anything is made of it. */
export function migrationRowLabel(row: MigrationRow): string {
  switch (row.kind) {
    case 'article': {
      return row.title;
    }
    case 'vault': {
      return row.label;
    }
    case 'note': {
      return row.text.split('\n', 1)[0] ?? row.text;
    }
    case 'vlan': {
      return `VLAN ${String(row.tag)} ${row.name}`;
    }
    case 'client':
    case 'property':
    case 'room':
    case 'rack':
    case 'item':
    case 'contact':
    case 'record': {
      return row.name;
    }
  }
}
