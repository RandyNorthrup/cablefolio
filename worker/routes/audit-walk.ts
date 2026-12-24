// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  AUDIT_STAMP_MAX_AGE_DAYS,
  MILLISECONDS_PER_SECOND,
  SECONDS_PER_DAY,
} from '../../shared/constants.ts';
import {
  auditStartSchema,
  auditTally,
  auditUnderWay,
  auditVerifySchema,
  describeTally,
} from '../../shared/schemas/audit-walk.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  finishAuditWalk,
  getAuditNode,
  getAuditWalk,
  listAuditNodes,
  stampVerified,
  startAuditWalk,
} from '../db/audit-walk.ts';
import { nowIso } from '../db/time.ts';
import { conflict, invalid, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import type { AuditState, AuditWalk } from '../../shared/schemas/audit-walk.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The audit walk of a property:
//   GET  /api/properties/:id/audit-walk          { audit, nodes }: the walk and what it passes
//   POST /api/properties/:id/audit-walk          { at? } → { audit }: start one
//   POST /api/properties/:id/audit-walk/verify   { nodeType, nodeId, at? } → { node }: seen
//   POST /api/properties/:id/audit-walk/finish   → { audit }: done, with what was and was not seen
//
// Anyone who may write to the map walks a site. Every stamp is one history
// row on the node it stamps; starting and finishing are one each on the
// property, the finish saying how many were seen and how many were not.
// The walk is made for a basement with no signal: the start and every stamp
// may be queued on the device and carry `at`, the moment it happened there.
// The Worker takes that moment as long as it is not in the future by its
// own clock (a phone running fast is held to now) and not older than
// AUDIT_STAMP_MAX_AGE_DAYS, which is refused rather than written as fact.
// Starting while a walk is under way changes nothing, and finishing when
// none is is refused, so a replayed request is harmless.

export const auditWalkRoutes = new Hono<AppEnv>();

const PATH = '/properties/:id/audit-walk';

/** The property's audit, or a 404 when there is no such property. */
async function walkOf(c: Context<AppEnv>): Promise<{ id: string; audit: AuditWalk }> {
  const id = c.req.param('id') ?? '';
  const audit = await getAuditWalk(c.env.DB, id);
  if (audit === null) {
    throw notFound('Property');
  }
  return { id, audit };
}

/** When a queued start or stamp happened, as the device says; now when it says nothing. */
function momentOf(at: string | undefined): string {
  const now = Date.now();
  if (at === undefined) {
    return nowIso();
  }
  const when = Date.parse(at);
  if (when < now - AUDIT_STAMP_MAX_AGE_DAYS * SECONDS_PER_DAY * MILLISECONDS_PER_SECOND) {
    throw invalid(
      `That was more than ${String(AUDIT_STAMP_MAX_AGE_DAYS)} days ago; walk the site again`,
    );
  }
  return new Date(Math.min(when, now)).toISOString();
}

auditWalkRoutes.get(PATH, async (c) => {
  const { id, audit } = await walkOf(c);
  const body: AuditState = { audit, nodes: await listAuditNodes(c.env.DB, id) };
  return c.json(body);
});

auditWalkRoutes.post(PATH, async (c) => {
  const { at } = await parseJsonBody(c, auditStartSchema);
  const { id, audit } = await walkOf(c);
  if (auditUnderWay(audit)) {
    return c.json({ audit });
  }
  const startedAt = momentOf(at);
  const startedBy = shownName(c.get('user'));
  await startAuditWalk(c.env.DB, id, startedAt, startedBy);
  await logChange(c, { action: 'audit_started', type: 'property', id, summary: 'Audit started' });
  return c.json({ audit: { ...audit, startedAt, startedBy } });
});

auditWalkRoutes.post(`${PATH}/verify`, async (c) => {
  const input = await parseJsonBody(c, auditVerifySchema);
  const { id } = await walkOf(c);
  const node = await getAuditNode(c.env.DB, id, input.nodeType, input.nodeId);
  if (node === null) {
    throw notFound(
      `That ${input.nodeType === 'item' ? 'device' : input.nodeType} in this property`,
    );
  }
  const at = momentOf(input.at);
  const by = shownName(c.get('user'));
  if (!(await stampVerified(c.env.DB, node.type, node.id, at, by))) {
    // Already seen later than this: the record keeps the latest sighting.
    return c.json({ node });
  }
  await logChange(c, {
    action: 'verified',
    type: node.type,
    id: node.id,
    summary: 'Verified on site',
  });
  return c.json({ node: { ...node, verifiedAt: at, verifiedBy: by } });
});

auditWalkRoutes.post(`${PATH}/finish`, async (c) => {
  const { id, audit } = await walkOf(c);
  if (!auditUnderWay(audit)) {
    throw conflict('No audit of this property is under way');
  }
  const tally = auditTally(await listAuditNodes(c.env.DB, id), audit);
  const finishedAt = nowIso();
  await finishAuditWalk(c.env.DB, id, finishedAt);
  await logChange(c, {
    action: 'audit_finished',
    type: 'property',
    id,
    summary: `Audit finished: ${describeTally(tally)}`,
  });
  return c.json({ audit: { ...audit, finishedAt } });
});
