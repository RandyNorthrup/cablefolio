// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { IMPORTS_PER_HOUR, QUOTA_WINDOW_SECONDS } from '../../shared/constants.ts';
import { fieldChanges } from '../../shared/history.ts';
import { competitorOfColumns, competitorOfSource } from '../../shared/import-origin.ts';
import { nextItemName } from '../../shared/item-names.ts';
import { ITEM_TYPE_DEFINITIONS, WLAN_BROADCAST_FIELD } from '../../shared/item-types.ts';
import { macHexDigits, serialKey } from '../../shared/network.ts';
import { plural } from '../../shared/plural.ts';
import {
  missingFromExport,
  missingRowDetail,
  RECONCILE_ITEM_FACTS,
  type ReconcileItemFact,
  sameItemFact,
} from '../../shared/reconcile.ts';
import {
  BATCH_SOURCE_LABELS,
  type BatchSource,
  type ImportRowKind,
} from '../../shared/schemas/import-batch.ts';
import {
  IMPORT_SOURCE_LABELS,
  type ImportResult,
  type ImportRow,
  importRequestSchema,
  importRowSchema,
  type ImportSkip,
} from '../../shared/schemas/import.ts';
import { itemInputSchema, type Item, macClash } from '../../shared/schemas/item.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  createBatch,
  insertQueueRows,
  type NewQueueRow,
  type StoredChange,
} from '../db/imports.ts';
import { createItem, listItemNamesInProperty, listItemsByProperty } from '../db/items.ts';
import { getProperty } from '../db/properties.ts';
import { getRoom } from '../db/rooms.ts';
import { todayIso } from '../db/time.ts';
import { createWlan, listWlans } from '../db/wlans.ts';
import { AppError, notFound } from '../http/errors.ts';
import { assertRequestFeature } from '../http/plan.ts';
import { perAccountQuota } from '../http/quota.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { logChange, logCreate } from './history.ts';
import { assertItemFitsContainer } from './rules.ts';
import type { FieldChange } from '../../shared/schemas/history.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// POST /api/rooms/:id/import  a one-time seed of a room from a file the
// browser has already parsed and mapped (src/import). Each row becomes an
// item through the same repository call as "Add device", with the same
// per-type details check and the same generated name when the name is
// blank, and each gets its own "added" history row; the room gets one
// `import_completed` row summing up. A row that fails validation is skipped
// and reported with the reason.
//
// Every import lands as a batch in the review queue (worker/routes/imports.ts):
// each device made is imported and not yet verified until a person accepts it,
// and a row whose MAC or serial is already on a device anywhere in the property
// (or earlier in the same file) is never written over — what differs waits in
// the batch as a proposed change to accept, and a row that differs in nothing
// is reported as already recorded. Rows are written one after another, so an
// error part-way (a database failure) answers with that error: the devices
// added before it stay, each with its history row, and nothing partial is ever
// reported as success. This is a seed, not discovery: the Worker never polls
// anything.

export const importRoutes = new Hono<AppEnv>();

const PATH = '/rooms/:id/import';

importRoutes.post(
  PATH,
  perAccountQuota({
    kind: 'import',
    max: IMPORTS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'imports',
  }),
);

/** Where an import's rows came from. */
export interface BatchOrigin {
  readonly clientId: string | null;
  readonly propertyId: string | null;
  readonly source: BatchSource;
  readonly fileName: string;
  /** The day the export describes; today when the request did not say. */
  readonly asOf: string | undefined;
}

/**
 * "IT Glue export · export.zip, as of 2026-11-01": an import named the way
 * the history and the audit log name it.
 */
export function describeOrigin(origin: {
  readonly source: BatchSource;
  readonly fileName: string;
  readonly asOf: string;
}): string {
  const file = origin.fileName === '' ? '' : ` · ${origin.fileName}`;
  return `${BATCH_SOURCE_LABELS[origin.source]}${file}, as of ${origin.asOf}`;
}

/** Start the batch an import lands in, with its audit row; the batch's id. */
export async function openBatch(c: Context<AppEnv>, origin: BatchOrigin): Promise<string> {
  const user = c.get('user');
  const asOf = origin.asOf ?? todayIso();
  const id = await createBatch(c.env.DB, {
    organizationId: c.get('organizationId'),
    clientId: origin.clientId,
    propertyId: origin.propertyId,
    source: origin.source,
    fileName: origin.fileName,
    asOf,
    userId: user.id,
    userName: shownName(user),
  });
  await audit(c, 'import_started', { detail: describeOrigin({ ...origin, asOf }), subjectId: id });
  return id;
}

/**
 * The differences a row proposes to a record, one field at a time so each
 * carries its key and the value accepting it sets. `describe` reads one
 * field's patch through the record's own changed-field reader (the
 * history's), so the review shows a field the way the record's edit history
 * would; a field it reads as unchanged proposes nothing.
 */
export function proposedChanges(
  describe: (one: Readonly<Record<string, unknown>>) => readonly FieldChange[],
  patch: Readonly<Record<string, unknown>>,
): StoredChange[] {
  const changes: StoredChange[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    const shown = describe({ [key]: value })[0];
    if (shown !== undefined) {
      changes.push({ ...shown, key, secret: false, value });
    }
  }
  return changes;
}

/**
 * What a row of a file would change on a device already in the map: each
 * fact the row carries that the device holds differently. A fact the row
 * leaves blank changes nothing, so a scan that knows less never blanks what a
 * technician typed.
 */
export function itemChanges(
  existing: Item,
  row: Pick<ImportRow, ReconcileItemFact> & { readonly warrantyEnds?: string | null },
): StoredChange[] {
  const patch: Partial<Record<ReconcileItemFact | 'warrantyEnds', string>> = {};
  for (const key of RECONCILE_ITEM_FACTS) {
    const given = row[key].trim();
    if (given !== '' && !sameItemFact(key, existing[key], given)) {
      patch[key] = given;
    }
  }
  if (row.warrantyEnds != null && row.warrantyEnds !== existing.warrantyEnds) {
    patch.warrantyEnds = row.warrantyEnds;
  }
  return proposedChanges((one) => fieldChanges('item', existing, one), patch);
}

/** "Server closet · 10.0.0.2 · aa:bb:cc:00:00:01": where a device lands and how it is known. */
export function itemDetail(
  where: string,
  row: Pick<ImportRow, 'ipAddress' | 'macAddress'>,
): string {
  return [where, row.ipAddress, row.macAddress].filter((part) => part.trim() !== '').join(' · ');
}

/** A skipped row as the queue keeps it: what it was called, and why. */
export function skippedRow(
  position: number,
  kind: ImportRowKind,
  label: string,
  reason: string,
  ref = '',
): NewQueueRow {
  return {
    position,
    ref,
    kind,
    action: 'skip',
    targetId: '',
    label: label.trim() === '' ? `Row ${String(position + 1)}` : label,
    detail: reason,
    changes: [],
    sealed: null,
  };
}

/**
 * The client's WLAN for an SSID a scan reported: the row it already has under
 * that name, whatever case it is written in, or a new one with nothing but the
 * name — which is all a scan knows. Rows created here are the same rows the
 * WLAN table shows, so an import seeds it rather than inventing a second place
 * SSIDs live.
 */
class WlanNames {
  private readonly byName = new Map<string, string>();

  constructor(
    private readonly db: D1Database,
    private readonly clientId: string,
    existing: readonly { readonly id: string; readonly ssid: string }[],
  ) {
    for (const wlan of existing) {
      this.byName.set(wlan.ssid.toLowerCase(), wlan.id);
    }
  }

  async idFor(ssid: string): Promise<string> {
    const key = ssid.toLowerCase();
    const known = this.byName.get(key);
    if (known !== undefined) {
      return known;
    }
    const wlan = await createWlan(this.db, this.clientId, {
      ssid,
      band: '',
      security: '',
      vlanId: null,
      hidden: false,
      notes: '',
    });
    this.byName.set(key, wlan.id);
    return wlan.id;
  }
}

/** A device a row repeats, and how the two were matched. */
export interface DuplicateOf {
  readonly item: Item;
  /** "MAC address aa:bb:… is already on Core switch". */
  readonly reason: string;
}

/**
 * What is already on the property, by MAC digits and by serial. Every MAC a
 * device carries counts, its extra ones too: a row naming a NAS's second NIC is
 * that NAS again.
 */
export class Identities {
  private readonly macs = new Map<string, Item>();
  private readonly serials = new Map<string, Item>();

  constructor(items: readonly Item[]) {
    for (const item of items) {
      this.remember(item);
    }
  }

  remember(item: Item): void {
    for (const raw of [item.macAddress, ...item.extraMacs.map((entry) => entry.mac)]) {
      const mac = macHexDigits(raw);
      if (mac !== '' && !this.macs.has(mac)) {
        this.macs.set(mac, item);
      }
    }
    const serial = serialKey(item.serial);
    if (serial !== '' && !this.serials.has(serial)) {
      this.serials.set(serial, item);
    }
  }

  /** The device a row repeats, or null when it is new. */
  duplicateOf(row: Pick<ImportRow, 'macAddress' | 'extraMacs' | 'serial'>): DuplicateOf | null {
    for (const mac of [row.macAddress, ...(row.extraMacs ?? []).map((entry) => entry.mac)]) {
      const byMac = this.macs.get(macHexDigits(mac));
      if (byMac !== undefined) {
        return { item: byMac, reason: `MAC address ${mac} is already on ${byMac.name}` };
      }
    }
    const bySerial = this.serials.get(serialKey(row.serial));
    if (bySerial !== undefined) {
      return {
        item: bySerial,
        reason: `Serial ${row.serial.trim()} is already on ${bySerial.name}`,
      };
    }
    return null;
  }
}

/** "macAddress: Too big…": the first thing wrong with a row, the way the form would say it. */
export function firstIssue(error: z.core.$ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return 'Invalid row';
  }
  const path = issue.path.map(String).join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
}

/** The row as a device for this room, or the reason it cannot be one. */
function judge(raw: unknown, roomId: string): { row: ImportRow } | { reason: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { reason: 'Not a device row' };
  }
  const parsed = z.safeParse(importRowSchema, raw);
  if (!parsed.success) {
    return { reason: firstIssue(parsed.error) };
  }
  const clash = macClash(parsed.data.macAddress, parsed.data.extraMacs ?? []);
  if (clash !== null) {
    return { reason: clash };
  }
  try {
    assertItemFitsContainer(parsed.data.type, parsed.data.details, { roomId });
  } catch (error) {
    if (error instanceof AppError) {
      return { reason: error.message };
    }
    throw error;
  }
  return { row: parsed.data };
}

/** What a row of a file was called, before it was judged: its name, when it has one. */
function rawName(raw: unknown): string {
  if (typeof raw === 'object' && raw !== null && 'name' in raw && typeof raw.name === 'string') {
    return raw.name;
  }
  return '';
}

/** The record a repeated row matched: already as recorded, or with the changes it proposes. */
function repeatedRow(position: number, duplicate: DuplicateOf, row: ImportRow): NewQueueRow {
  const changes = itemChanges(duplicate.item, row);
  return {
    position,
    ref: '',
    kind: 'item',
    action: changes.length === 0 ? 'same' : 'change',
    targetId: duplicate.item.id,
    label: duplicate.item.name,
    detail: duplicate.reason,
    changes,
    sealed: null,
  };
}

/**
 * 402 `tier_required` when an import is another documentation product's export
 * (IT Glue, Hudu, and Passportal are a paid plan's) and the organization's plan
 * lacks `competitor_imports`: by the importer the request names, or — whichever
 * importer read it — by the file's own columns (shared/import-origin.ts), so an
 * IT Glue export read as a spreadsheet is the same import as one read by the IT
 * Glue importer.
 */
export async function assertImportOrigin(
  c: Context<AppEnv>,
  source: string,
  columns: readonly string[],
): Promise<void> {
  if (competitorOfSource(source) !== null || competitorOfColumns(columns) !== null) {
    await assertRequestFeature(c, 'competitor_imports');
  }
}

importRoutes.post(PATH, async (c) => {
  const roomId = c.req.param('id');
  const { source, rows, fileName, asOf, columns, reconcile } = await parseJsonBody(
    c,
    importRequestSchema,
  );
  await assertImportOrigin(c, source, columns);
  const room = await getRoom(c.env.DB, roomId);
  if (room === null) {
    throw notFound('Room');
  }
  const property = await getProperty(c.env.DB, room.propertyId);
  if (property === null) {
    throw notFound('Property');
  }
  const effectiveAsOf = asOf ?? todayIso();
  const batchId = await openBatch(c, {
    clientId: property.clientId,
    propertyId: property.id,
    source,
    fileName,
    asOf: effectiveAsOf,
  });
  const existingItems = await listItemsByProperty(c.env.DB, room.propertyId);
  const identities = new Identities(existingItems);
  const matchedIds = new Set<string>();
  const wlans = new WlanNames(
    c.env.DB,
    property.clientId,
    await listWlans(c.env.DB, property.clientId),
  );
  // Generated names count on from what the property has, then from each name this import adds.
  const names = await listItemNamesInProperty(c.env.DB, room.propertyId);
  const skipped: ImportSkip[] = [];
  const items: ImportResult['items'] = [];
  const queue: NewQueueRow[] = [];
  let proposed = 0;
  for (const [index, raw] of rows.entries()) {
    const verdict = judge(raw, roomId);
    if ('reason' in verdict) {
      skipped.push({ index, reason: verdict.reason });
      queue.push(skippedRow(index, 'item', rawName(raw), verdict.reason));
      continue;
    }
    const duplicate = identities.duplicateOf(verdict.row);
    if (duplicate !== null) {
      matchedIds.add(duplicate.item.id);
      const repeated = repeatedRow(index, duplicate, verdict.row);
      queue.push(repeated);
      if (repeated.action === 'change') {
        proposed += 1;
      } else {
        skipped.push({ index, reason: `${duplicate.reason}; nothing differs` });
      }
      continue;
    }
    const { row } = verdict;
    const name = row.name.trim() === '' ? nextItemName(row.type, names) : row.name;
    // A scanned SSID becomes (or finds) a WLAN of the client, and the device
    // broadcasts that row rather than a copy of its name.
    const details =
      row.ssid === ''
        ? row.details
        : { ...row.details, [WLAN_BROADCAST_FIELD]: [await wlans.idFor(row.ssid)] };
    // The input schema fills what a file never carries (the lifecycle
    // fields, the holder), the same defaults a device added by hand gets.
    const item = await createItem(
      c.env.DB,
      { roomId },
      z.parse(itemInputSchema, {
        ...row,
        details,
        name,
        locationNote: '',
        units: null,
        parentItemId: null,
      }),
    );
    await logCreate(c, 'item', item.id, ITEM_TYPE_DEFINITIONS[item.type].label);
    names.push(item.name);
    identities.remember(item);
    items.push({ id: item.id, name: item.name });
    queue.push({
      position: index,
      ref: '',
      kind: 'item',
      action: 'create',
      targetId: item.id,
      label: item.name,
      detail: itemDetail(room.name, row),
      changes: [],
      sealed: null,
    });
  }
  let missing = 0;
  if (reconcile === true) {
    const missingItems = missingFromExport(existingItems, matchedIds);
    const detail = missingRowDetail(BATCH_SOURCE_LABELS[source], effectiveAsOf);
    for (const [offset, absent] of missingItems.entries()) {
      const changes = proposedChanges((one) => fieldChanges('item', absent, one), {
        status: 'retired',
      });
      if (changes.length === 0) {
        continue;
      }
      queue.push({
        position: rows.length + offset,
        ref: '',
        kind: 'item',
        action: 'change',
        targetId: absent.id,
        label: absent.name,
        detail,
        changes,
        sealed: null,
      });
      proposed += 1;
      missing += 1;
    }
  }
  await insertQueueRows(c.env.DB, batchId, queue);
  if (items.length > 0 || proposed > 0) {
    const count = plural(items.length, 'device', 'devices');
    const fieldProposals = proposed - missing;
    const changes =
      fieldProposals === 0 ? '' : `; ${plural(fieldProposals, 'change', 'changes')} proposed`;
    const absentText = missing === 0 ? '' : `; ${String(missing)} missing`;
    const left = skipped.length === 0 ? '' : `; ${plural(skipped.length, 'row', 'rows')} skipped`;
    await logChange(c, {
      action: 'import_completed',
      type: 'room',
      id: roomId,
      summary: `${count} from ${IMPORT_SOURCE_LABELS[source]}${changes}${absentText}${left}`,
    });
  }
  const body: ImportResult = {
    created: items.length,
    skipped,
    items,
    batchId,
    proposed,
    ...(reconcile === true ? { missing } : {}),
  };
  return c.json(body);
});
