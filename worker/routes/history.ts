// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { CABLE_TYPE_LABELS, DROP_COLOR_LABELS, TEST_RESULT_LABELS } from '../../shared/cable.ts';
import { HISTORY_PAGE_SIZE, HTTP_STATUS } from '../../shared/constants.ts';
import { changedLabels, describeCounts, fieldChanges } from '../../shared/history.ts';
import { LOG_FILTER_PARAM, type LogFilters } from '../../shared/log-filters.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { describeFeed } from '../../shared/power.ts';
import { CONNECTION_MEDIUM_LABELS, LINK_STATUS_LABELS } from '../../shared/schemas/connection.ts';
import { describeNfcTag, nfcTagInputSchema } from '../../shared/schemas/nfc-tag.ts';
import { getDrop } from '../db/cable-drops.ts';
import { deleteSubtree, deletionReason } from '../db/cascade.ts';
import { countsFor } from '../db/counts.ts';
import { listChanges, recordChange } from '../db/history.ts';
import { pathFor } from '../db/paths.ts';
import { notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { changePayload, emitWebhookEvent } from '../webhooks/dispatch.ts';
import type { NodeType, PathEntry } from '../../shared/schemas/common.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { ChangeAction, FieldChange } from '../../shared/schemas/history.ts';
import type { PowerFeed } from '../../shared/schemas/power.ts';
import type { AppEnv } from '../app-env.ts';
import type { ScopeType } from '../db/scope.ts';
import type { Context } from 'hono';

// Change history:
//   GET  /api/history                        the newest changes anywhere
//   GET  /api/{clients,…,drops}/:id/history  the newest changes under one node
//   POST /api/{properties,…,drops}/:id/nfc-tags  { serialNumber, event } — an NFC
//        tag written to open the node, or locked: a history row
//        and nothing else, since nothing about the node changes
// and `logChange`, which every mutating route calls once its write has
// succeeded (or, for a delete, just before) so the row carries the path the
// node had at that moment.

export const historyRoutes = new Hono<AppEnv>();

/** The node type behind each API path segment; the per-node routes (history, notes) share it. */
export const SEGMENT_TO_TYPE = {
  clients: 'client',
  properties: 'property',
  rooms: 'room',
  racks: 'rack',
  items: 'item',
  drops: 'drop',
} as const satisfies Record<string, NodeType>;
export const segmentSchema = z.enum(['clients', 'properties', 'rooms', 'racks', 'items', 'drops']);

/** A node named by the `:kind/:id` of a per-node route, with its path from the client down. */
export interface RouteNode {
  readonly type: NodeType;
  readonly id: string;
  readonly path: PathEntry[];
}

/** The node a per-node route (photos, files, notes) is about; 404 when there is no such node. */
export async function nodeFromParams(c: Context<AppEnv>): Promise<RouteNode> {
  const type = SEGMENT_TO_TYPE[z.parse(segmentSchema, c.req.param('kind'))];
  const id = z.parse(z.string(), c.req.param('id'));
  const path = await pathFor(c.env.DB, type, id);
  if (path === null) {
    throw notFound(`The ${type}`);
  }
  return { type, id, path };
}

/**
 * A client or a property, with the client above a property already resolved.
 * The rows that hang off either — an article, a VLAN — are shared at the
 * client or owned by one property, and read their scope from this.
 */
export interface ClientOrPropertyNode {
  readonly type: 'client' | 'property';
  readonly id: string;
  readonly clientId: string;
  /** Null for a row shared at the client rather than owned by one property. */
  readonly propertyId: string | null;
  readonly path: PathEntry[];
}

/**
 * The node a `/:kind{clients|properties}/:id/…` route is about (articles,
 * VLANs): the shared per-node resolver above, narrowed to the two kinds those
 * routers allow. The router restricts `:kind`, so anything else is a
 * misconfiguration rather than a request; guard it rather than assume it.
 */
export async function clientOrPropertyFromParams(
  c: Context<AppEnv>,
): Promise<ClientOrPropertyNode> {
  const node = await nodeFromParams(c);
  if (node.type !== 'client' && node.type !== 'property') {
    throw notFound('The record');
  }
  return {
    type: node.type,
    id: node.id,
    clientId: node.type === 'client' ? node.id : (node.path[0]?.id ?? ''),
    propertyId: node.type === 'property' ? node.id : null,
    path: node.path,
  };
}

/** The node one of those rows records its history on: its property, else its client. */
export function rowHistoryNode(row: {
  readonly clientId: string;
  readonly propertyId: string | null;
}): { type: 'client' | 'property'; id: string } {
  return row.propertyId === null
    ? { type: 'client', id: row.clientId }
    : { type: 'property', id: row.propertyId };
}

/**
 * The log filter set from the request's optional query params, shared by the
 * history and audit routes. Every field absent is the empty set, which the
 * list functions treat as the unfiltered query they always answered.
 */
export function readLogFilters(c: Context<AppEnv>): LogFilters {
  return {
    from: c.req.query(LOG_FILTER_PARAM.from) ?? '',
    to: c.req.query(LOG_FILTER_PARAM.to) ?? '',
    action: c.req.query(LOG_FILTER_PARAM.action) ?? '',
    nodeType: c.req.query(LOG_FILTER_PARAM.nodeType) ?? '',
    user: c.req.query(LOG_FILTER_PARAM.user) ?? '',
  };
}

/**
 * The organization's whole map's log; for a limited account, its client's
 * (every change under it).
 */
historyRoutes.get('/history', async (c) => {
  const scope = c.get('user').clientScope;
  return c.json(
    await listChanges(
      c.env.DB,
      c.get('organizationId'),
      scope,
      HISTORY_PAGE_SIZE,
      readLogFilters(c),
    ),
  );
});

historyRoutes.get('/:kind{clients|properties|rooms|racks|items|drops}/:id/history', async (c) => {
  const type = SEGMENT_TO_TYPE[z.parse(segmentSchema, c.req.param('kind'))];
  const id = c.req.param('id');
  if ((await pathFor(c.env.DB, type, id)) === null) {
    throw notFound(`The ${type}`);
  }
  return c.json(
    await listChanges(c.env.DB, c.get('organizationId'), id, HISTORY_PAGE_SIZE, readLogFilters(c)),
  );
});

historyRoutes.post('/:kind{properties|rooms|racks|items|drops}/:id/nfc-tags', async (c) => {
  const input = await parseJsonBody(c, nfcTagInputSchema);
  const node = await nodeFromParams(c);
  await logChange(c, {
    action: input.event === 'written' ? 'nfc_tag_written' : 'nfc_tag_locked',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: describeNfcTag(input),
  });
  const tag = { nodeType: node.type, nodeId: node.id, ...input };
  return c.json({ tag }, HTTP_STATUS.CREATED);
});

export interface LogInput {
  readonly action: ChangeAction;
  readonly type: NodeType;
  readonly id: string;
  /** Pass the path taken before a delete; otherwise it is looked up now. */
  readonly path?: readonly PathEntry[] | null;
  /** Other nodes the change also belongs to (a link's far device and its ancestors). */
  readonly alsoUnder?: readonly string[];
  readonly summary: string;
  readonly fields?: readonly FieldChange[];
  /** For an edit: the raw values it replaced, by field. */
  readonly before?: Readonly<Record<string, unknown>>;
}

/** Record one change by the signed-in account, and tell the webhooks that want to know. */
export async function logChange(c: Context<AppEnv>, input: LogInput): Promise<void> {
  const path = input.path ?? (await pathFor(c.env.DB, input.type, input.id));
  if (path === null) {
    throw new Error(`Cannot log a change to a ${input.type} that has no path`);
  }
  const user = c.get('user');
  const change = await recordChange(c.env.DB, {
    organizationId: c.get('organizationId'),
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    action: input.action,
    path,
    alsoUnder: input.alsoUnder ?? [],
    summary: input.summary,
    fields: input.fields ?? [],
    before: input.before ?? {},
  });
  emitWebhookEvent(c, c.get('organizationId'), 'change', changePayload(change));
}

/** The raw values a patch changes, by field (a field patched to what it already was is not one); what a revert puts back. */
function valuesReplaced(
  raw: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.keys(patch)
      .filter(
        (key) =>
          patch[key] !== undefined &&
          Object.hasOwn(raw, key) &&
          JSON.stringify(patch[key]) !== JSON.stringify(raw[key]),
      )
      .map((key) => [key, raw[key]]),
  );
}

/** "Room added": a new node, filed under the path it was given. */
export async function logCreate(
  c: Context<AppEnv>,
  type: NodeType,
  id: string,
  what: string,
): Promise<void> {
  await logChange(c, { action: 'created', type, id, summary: `${what} added` });
}

/** How an edit is recorded: as itself, or as the revert of an earlier one. */
export type EditAction = 'updated' | 'reverted';

/**
 * An edit, field by field; a save that changed nothing records nothing. The
 * raw values the patch replaced are kept so the edit can be reverted; `raw`
 * is the stored row when `before` was dressed up for the labels (a run's
 * ends by name). A revert records itself as one, so it reads as what it was.
 */
export async function logEdit(
  c: Context<AppEnv>,
  type: NodeType,
  before: Readonly<Record<string, unknown>> & { readonly id: string },
  patch: Readonly<Record<string, unknown>>,
  action: EditAction = 'updated',
  raw: Readonly<Record<string, unknown>> = before,
): Promise<void> {
  const fields = fieldChanges(type, before, patch);
  if (fields.length === 0) {
    return;
  }
  await logChange(c, {
    action,
    type,
    id: before.id,
    summary: changedLabels(fields),
    fields,
    before: valuesReplaced(raw, patch),
  });
}

/**
 * Delete a node with everything under it, archiving the photos beneath in the
 * actor's name (reason `Device "Core switch" deleted`), and record what went
 * under the path the node had; false when there was no such node. `why` follows
 * the summary when the delete has a reason a person did not type ("import
 * rejected").
 */
export async function removeNode(
  c: Context<AppEnv>,
  type: ScopeType,
  id: string,
  why = '',
): Promise<boolean> {
  const path = await pathFor(c.env.DB, type, id);
  const node = path?.at(-1);
  if (path === null || node === undefined) {
    return false;
  }
  const counts = describeCounts(await countsFor(c.env.DB, type, id));
  const user = c.get('user');
  const actor = {
    userId: user.id,
    username: user.username,
    reason: deletionReason(type, node.name),
    organizationId: c.get('organizationId'),
  };
  if (!(await deleteSubtree(c.env.DB, type, id, actor, counts))) {
    return false;
  }
  await logChange(c, {
    action: 'deleted',
    type,
    id,
    path,
    summary: `${counts === '' ? 'Removed' : `Removed with ${counts}`}${why === '' ? '' : ` (${why})`}`,
  });
  return true;
}

function portText(port: number | null): string {
  return port === null ? '' : ` port ${String(port)}`;
}

/**
 * "Port 3 ↔ Panel A port 1 over ethernet cable via D-01", filed under both
 * devices (and so under every room, rack, property, and client above
 * either). `why` says what made or broke the link when it was not a person
 * choosing it ("the run was removed").
 */
export async function logLink(
  c: Context<AppEnv>,
  action: 'linked' | 'unlinked',
  connection: Connection,
  why = '',
): Promise<void> {
  const far = await pathFor(c.env.DB, 'item', connection.b.itemId);
  const farName = far?.at(-1)?.name ?? 'a removed device';
  const drop = connection.dropId === null ? null : await getDrop(c.env.DB, connection.dropId);
  const here = connection.a.port === null ? 'Wireless' : `Port ${String(connection.a.port)}`;
  await logChange(c, {
    action,
    type: 'item',
    id: connection.a.itemId,
    alsoUnder: far?.map((entry) => entry.id) ?? [],
    summary: `${here} ↔ ${farName}${portText(connection.b.port)} over ${midSentence(CONNECTION_MEDIUM_LABELS[connection.medium])}${drop === null ? '' : ` via ${drop.label}`}${why === '' ? '' : ` (${why})`}`,
  });
}

/** The words a link's details are logged by, in the order the form shows them. */
const LINK_FIELD_LABELS = {
  label: 'Label',
  linkStatus: 'Status',
  cableType: 'Cable type',
  color: 'Color',
  length: 'Length',
  testedOn: 'Tested on',
  testResult: 'Result',
  notes: 'Notes',
} as const;

/** A link's details as the history states them, one string per field. */
function linkFacts(link: Connection): Readonly<Record<keyof typeof LINK_FIELD_LABELS, string>> {
  return {
    label: link.label,
    linkStatus: LINK_STATUS_LABELS[link.linkStatus],
    cableType: link.cableType === null ? 'Not recorded' : CABLE_TYPE_LABELS[link.cableType],
    color: link.color === null ? 'Not recorded' : DROP_COLOR_LABELS[link.color],
    length:
      link.lengthValue === null ? 'no length' : `${String(link.lengthValue)} ${link.lengthUnit}`,
    testedOn: link.testedOn ?? 'never',
    testResult: TEST_RESULT_LABELS[link.testResult],
    notes: link.notes,
  };
}

/**
 * "Port 3 ↔ Panel A port 1: Status, Label", with each field's before and
 * after, filed under both devices like the link itself. A save
 * that changed nothing records nothing.
 */
export async function logLinkChange(
  c: Context<AppEnv>,
  before: Connection,
  after: Connection,
): Promise<void> {
  const was = linkFacts(before);
  const now = linkFacts(after);
  const fields: FieldChange[] = (
    Object.keys(LINK_FIELD_LABELS) as (keyof typeof LINK_FIELD_LABELS)[]
  )
    .filter((key) => was[key] !== now[key])
    .map((key) => ({ label: LINK_FIELD_LABELS[key], before: was[key], after: now[key] }));
  if (fields.length === 0) {
    return;
  }
  const far = await pathFor(c.env.DB, 'item', before.b.itemId);
  const farName = far?.at(-1)?.name ?? 'a removed device';
  const here = before.a.port === null ? 'Wireless' : `Port ${String(before.a.port)}`;
  await logChange(c, {
    action: 'link_changed',
    type: 'item',
    id: before.a.itemId,
    alsoUnder: far?.map((entry) => entry.id) ?? [],
    summary: `${here} ↔ ${farName}${portText(before.b.port)}: ${changedLabels(fields)}`,
    fields,
  });
}

/**
 * "Core switch ← UPS 1 outlet 3", filed under the device that draws the
 * power and under its source (and so under every room, rack, property, and
 * client above either). `why` says what pulled the cord when it was not a
 * person choosing to ("UPS 1 changed").
 */
export async function logPowerFeed(
  c: Context<AppEnv>,
  action: 'power_connected' | 'power_disconnected',
  feed: PowerFeed,
  why = '',
): Promise<void> {
  const source = await pathFor(c.env.DB, 'item', feed.sourceItemId);
  const fed = await pathFor(c.env.DB, 'item', feed.fedItemId);
  const summary = describeFeed(
    fed?.at(-1)?.name ?? 'a removed device',
    source?.at(-1)?.name ?? 'a removed source',
    feed.outlet,
  );
  await logChange(c, {
    action,
    type: 'item',
    id: feed.fedItemId,
    path: fed,
    alsoUnder: source?.map((entry) => entry.id) ?? [],
    summary: `${summary}${why === '' ? '' : ` (${why})`}`,
  });
}
