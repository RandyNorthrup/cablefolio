// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { resolveCableId } from '../../shared/cable-id.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { cableDropPatchSchema } from '../../shared/schemas/cable-drop.ts';
import { cableReadingInputSchema, describeReading } from '../../shared/schemas/cable-reading.ts';
import {
  cableIdTaken,
  deleteDrop,
  getDrop,
  listCableIdsByProperty,
  updateDrop,
} from '../db/cable-drops.ts';
import { createReading, deleteReading, listReadingsByDrop } from '../db/cable-readings.ts';
import { deletionReason } from '../db/cascade.ts';
import { nameOf, pathFor, pathForDrop } from '../db/paths.ts';
import { listPathwaysOfRun } from '../db/pathways.ts';
import { getRoom } from '../db/rooms.ts';
import { conflict, invalid, notFound } from '../http/errors.ts';
import { assertFreshBefore, ifMatch, orStale, setEtag } from '../http/preconditions.ts';
import { parseJsonBody } from '../http/validate.ts';
import { type EditAction, logChange, logEdit } from './history.ts';
import { clientIdOfProperty } from './rules.ts';
import { assertDropEnds, assertRunLink, forgetRunLink, syncRunLink } from './run-links.ts';
import type { LengthUnit } from '../../shared/cable.ts';
import type { CableDrop, CableDropPatch, DropOrigin } from '../../shared/schemas/cable-drop.ts';
import type { DropDetail } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

export const dropRoutes = new Hono<AppEnv>();

dropRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const drop = await getDrop(c.env.DB, id);
  const path = await pathForDrop(c.env.DB, id);
  if (drop === null || path === null) {
    throw notFound('Cable run');
  }
  const fromNodeName =
    drop.fromNode === null ? null : await nameOf(c.env.DB, drop.fromNode.type, drop.fromNode.id);
  const toNodeName =
    drop.toNode === null ? null : await nameOf(c.env.DB, drop.toNode.type, drop.toNode.id);
  // The run page shows its full test history and the pathways it threads
  // alongside the run itself, in the one fetch.
  const readings = await listReadingsByDrop(c.env.DB, id);
  const pathways = await listPathwaysOfRun(c.env.DB, id);
  const body: DropDetail = { drop, fromNodeName, toNodeName, path, readings, pathways };
  setEtag(c, drop.updatedAt);
  return c.json(body);
});

/** The id of the run a reading route addresses; 404 when the run is gone. */
async function readingDrop(c: Context<AppEnv>): Promise<string> {
  const id = c.req.param('id') ?? '';
  if ((await getDrop(c.env.DB, id)) === null) {
    throw notFound('Cable run');
  }
  return id;
}

dropRoutes.get('/:id/readings', async (c) => {
  const id = await readingDrop(c);
  return c.json({ readings: await listReadingsByDrop(c.env.DB, id) });
});

// A reading typed in or removed is recorded on the run, and so under every node
// above it, naming what it said, as an imported one is.

dropRoutes.post('/:id/readings', async (c) => {
  const id = await readingDrop(c);
  const input = await parseJsonBody(c, cableReadingInputSchema);
  const reading = await createReading(c.env.DB, id, input);
  await logChange(c, {
    action: 'reading_added',
    type: 'drop',
    id,
    summary: describeReading(reading),
  });
  // The reading may have rolled up into the run's own verdict, so return both.
  const drop = await getDrop(c.env.DB, id);
  return c.json({ readings: await listReadingsByDrop(c.env.DB, id), drop }, HTTP_STATUS.CREATED);
});

dropRoutes.delete('/:id/readings/:readingId', async (c) => {
  const id = await readingDrop(c);
  const removed = await deleteReading(c.env.DB, id, c.req.param('readingId'));
  if (removed === null) {
    throw notFound('Reading');
  }
  await logChange(c, {
    action: 'reading_removed',
    type: 'drop',
    id,
    summary: describeReading(removed),
  });
  const drop = await getDrop(c.env.DB, id);
  return c.json({ readings: await listReadingsByDrop(c.env.DB, id), drop });
});

/** "Panel A port 3", or '' when the run comes from nowhere in particular. */
async function originName(db: D1Database, origin: DropOrigin | null): Promise<string> {
  if (origin === null) {
    return '';
  }
  const name = (await nameOf(db, origin.type, origin.id)) ?? 'a removed node';
  return origin.port === null ? name : `${name} port ${String(origin.port)}`;
}

/** "42.5 ft", or 'no length' when a run has none, for the history row. */
function lengthText(value: number | null, unit: LengthUnit): string {
  return value === null ? 'no length' : `${String(value)} ${unit}`;
}

const VERDICT_FROM_READINGS =
  'This run’s verdict comes from its tester readings; record a reading to change it';

/** Whether an edit moves the run's tester verdict: the day, the result, or the measured length. */
function verdictChanged(
  before: Pick<CableDrop, 'testedOn' | 'testResult' | 'measuredLength'>,
  after: Pick<CableDrop, 'testedOn' | 'testResult' | 'measuredLength'>,
): boolean {
  return (
    before.testedOn !== after.testedOn ||
    before.testResult !== after.testResult ||
    before.measuredLength !== after.measuredLength
  );
}

/**
 * Apply an edit to a run through every rule the route applies — the cable ID's
 * uniqueness, the ends, the link it carries; a revert comes through here too,
 * recorded as one.
 */
export async function patchDrop(
  c: Context<AppEnv>,
  id: string,
  raw: CableDropPatch,
  action: EditAction = 'updated',
): Promise<CableDrop> {
  // `lengthFromPlan` is request-only: it names where the length came from and
  // is never stored, so it is taken off before the patch reaches the repository
  // and decides only which history row the write gets.
  const { lengthFromPlan, ...patch } = raw;
  // A length taken from the plan must say what it is: a patch that sets no
  // length has nothing for the flag to describe.
  if (lengthFromPlan === true && patch.lengthValue === undefined) {
    throw invalid('A length from the plan must say what the length is');
  }
  const existing = await getDrop(c.env.DB, id);
  if (existing === null) {
    throw notFound('Cable run');
  }
  const room = await getRoom(c.env.DB, existing.roomId);
  const clientId = room === null ? null : await clientIdOfProperty(c.env.DB, room.propertyId);
  if (room === null || clientId === null) {
    throw notFound('Room');
  }
  // A cable ID left blank on an edit is regenerated from the property's
  // sequence; a typed one must be free of every other run there.
  const givenCableId = patch.cableId;
  if (givenCableId !== undefined) {
    const existingIds = await listCableIdsByProperty(c.env.DB, room.propertyId, id);
    if (
      givenCableId.trim() !== '' &&
      (await cableIdTaken(c.env.DB, room.propertyId, givenCableId, id))
    ) {
      throw conflict(`The cable ID ${givenCableId.trim()} is already used in this property`);
    }
    patch.cableId = resolveCableId(givenCableId, existingIds);
  }
  const next: CableDrop = {
    ...existing,
    cableId: patch.cableId ?? existing.cableId,
    label: patch.label ?? existing.label,
    lengthValue: patch.lengthValue === undefined ? existing.lengthValue : patch.lengthValue,
    lengthUnit: patch.lengthUnit ?? existing.lengthUnit,
    cableType: patch.cableType ?? existing.cableType,
    terminationType: patch.terminationType ?? existing.terminationType,
    fromLocationText: patch.fromLocationText ?? existing.fromLocationText,
    fromNode: patch.fromNode === undefined ? existing.fromNode : patch.fromNode,
    toNode: patch.toNode === undefined ? existing.toNode : patch.toNode,
    color: patch.color === undefined ? existing.color : patch.color,
    status: patch.status ?? existing.status,
    testedOn: patch.testedOn === undefined ? existing.testedOn : patch.testedOn,
    testResult: patch.testResult ?? existing.testResult,
    measuredLength:
      patch.measuredLength === undefined ? existing.measuredLength : patch.measuredLength,
  };
  // A run with tester readings takes its verdict from the latest one; a verdict
  // typed by hand would disagree with the readings until the next one overwrote
  // it, so it is refused. Saving the same verdict again, as the form
  // does, changes nothing and is fine.
  if (verdictChanged(existing, next)) {
    const readings = await listReadingsByDrop(c.env.DB, id);
    if (readings.length > 0) {
      throw invalid(VERDICT_FROM_READINGS);
    }
  }
  await assertDropEnds(c.env.DB, room.propertyId, next, id);
  await assertRunLink(c.env.DB, next);
  const drop = await orStale(
    await updateDrop(c.env.DB, id, patch, ifMatch(c)),
    async () => await getDrop(c.env.DB, id),
  );
  // A length the person accepted from the plan gets a row that says so, rather
  // than the generic edit row, so the record never reads like a measurement
  // somebody took with a tape. A revert never carries the flag, so it takes the
  // ordinary path below.
  if (lengthFromPlan === true) {
    const before = lengthText(existing.lengthValue, existing.lengthUnit);
    const after = lengthText(drop.lengthValue, drop.lengthUnit);
    await logChange(c, {
      action: 'length_estimated',
      type: 'drop',
      id,
      summary: `Length ${after} taken from the floor plan`,
      fields: [{ label: 'Length', before, after }],
    });
  } else {
    await logEdit(
      c,
      'drop',
      {
        ...existing,
        fromNode: await originName(c.env.DB, existing.fromNode),
        toNode: await originName(c.env.DB, existing.toNode),
      },
      {
        ...patch,
        ...(patch.fromNode === undefined
          ? {}
          : { fromNode: await originName(c.env.DB, patch.fromNode) }),
        ...(patch.toNode === undefined ? {} : { toNode: await originName(c.env.DB, patch.toNode) }),
      },
      action,
      // The ends are logged by name; a revert needs them as they are stored.
      existing,
    );
  }
  await syncRunLink(c, clientId, drop);
  return drop;
}

dropRoutes.patch('/:id', async (c) => {
  const drop = await patchDrop(c, c.req.param('id'), await parseJsonBody(c, cableDropPatchSchema));
  return c.json({ drop });
});

/**
 * Remove a run with the link it stands for, archiving its photos and files, and
 * record it; false when there is no such run. The run's own delete and a
 * rejected import (`summary` saying so) both end this way.
 */
export async function removeDrop(
  c: Context<AppEnv>,
  id: string,
  summary = 'Removed',
): Promise<boolean> {
  const path = await pathFor(c.env.DB, 'drop', id);
  const clientId = path?.[0]?.id ?? null;
  const drop = path?.at(-1);
  if (path === null || clientId === null || drop === undefined) {
    return false;
  }
  await forgetRunLink(c, clientId, id);
  const user = c.get('user');
  const actor = {
    userId: user.id,
    username: user.username,
    reason: deletionReason('drop', drop.name),
    organizationId: c.get('organizationId'),
  };
  if (!(await deleteDrop(c.env.DB, id, actor))) {
    return false;
  }
  await logChange(c, { action: 'deleted', type: 'drop', id, path, summary });
  return true;
}

dropRoutes.delete('/:id', async (c) => {
  const id = c.req.param('id');
  await assertFreshBefore(c, async () => await getDrop(c.env.DB, id));
  if (!(await removeDrop(c, id))) {
    throw notFound('Cable run');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
