// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { idSchema, timestampSchema } from './common.ts';

// The audit walk: a technician on a service visit starts an audit of a
// property, then walks it — scanning each label, tapping an NFC tag, or checking
// a row — and every room, rack, device, and run they pass is stamped verified
// with the moment and the person. The list of what has not been seen this visit
// is every node whose stamp is older than the audit's start; finishing the
// audit says how many were seen and how many were not.
//
// One audit per property at a time, kept on the property: when it started
// and who started it, and when the last one finished. An audit is under way
// while its start is later than its last finish.

/** The nodes a technician walks past: panels are devices. */
export const AUDIT_NODE_TYPES = ['room', 'rack', 'item', 'drop'] as const;
export type AuditNodeType = (typeof AUDIT_NODE_TYPES)[number];
export const auditNodeTypeSchema = z.enum(AUDIT_NODE_TYPES);

/** A property's audit: under way, finished, or never started. */
export const auditWalkSchema = z.object({
  /** When the latest audit started; null when there has never been one. */
  startedAt: z.nullable(timestampSchema),
  /** Who started it, as their shown name; '' when nobody has (or offline, until it lands). */
  startedBy: z.string(),
  /** When the latest audit finished; null when none has. */
  finishedAt: z.nullable(timestampSchema),
});
export type AuditWalk = z.infer<typeof auditWalkSchema>;

/** One node of the walk, and when it was last seen on site. */
export const auditNodeSchema = z.object({
  type: auditNodeTypeSchema,
  id: idSchema,
  name: z.string(),
  /** The room it is grouped under on the walk: its own id for a room. */
  roomId: idSchema,
  roomName: z.string(),
  verifiedAt: z.nullable(timestampSchema),
  verifiedBy: z.string(),
});
export type AuditNode = z.infer<typeof auditNodeSchema>;

/** GET /api/properties/:id/audit-walk */
export const auditStateSchema = z.object({
  audit: auditWalkSchema,
  /** Every room, rack, device on site, and run of the property, in walking order. */
  nodes: z.array(auditNodeSchema),
});
export type AuditState = z.infer<typeof auditStateSchema>;

/** POST …/audit-walk and …/audit-walk/finish answer with the audit as it now stands. */
export const auditEnvelopeSchema = z.object({ audit: auditWalkSchema });

/** POST …/audit-walk/verify answers with the node as stamped. */
export const auditNodeEnvelopeSchema = z.object({ node: auditNodeSchema });

/**
 * When the thing happened, as the device saw it. A stamp or a start made with
 * no signal lands later and says when it was made; the Worker holds one in
 * the future (a phone whose clock runs fast) to its own now, and refuses one
 * older than AUDIT_STAMP_MAX_AGE_DAYS (worker/routes/audit-walk.ts momentOf).
 */
const atSchema = z.optional(z.iso.datetime({ offset: true }));

export const auditStartSchema = z.strictObject({ at: atSchema });

export const auditVerifySchema = z.strictObject({
  nodeType: auditNodeTypeSchema,
  nodeId: idSchema,
  at: atSchema,
});

/** Whether an audit is under way: started, and not finished since. */
export function auditUnderWay(audit: AuditWalk): boolean {
  return (
    audit.startedAt !== null && (audit.finishedAt === null || audit.finishedAt < audit.startedAt)
  );
}

/** Whether a node has been seen since the audit began. */
export function seenThisVisit(node: Pick<AuditNode, 'verifiedAt'>, audit: AuditWalk): boolean {
  return audit.startedAt !== null && node.verifiedAt !== null && node.verifiedAt >= audit.startedAt;
}

export interface AuditTally {
  readonly seen: number;
  readonly notSeen: number;
}

/** How many of the nodes were seen this visit, and how many were not. */
export function auditTally(nodes: readonly AuditNode[], audit: AuditWalk): AuditTally {
  const seen = nodes.filter((node) => seenThisVisit(node, audit)).length;
  return { seen, notSeen: nodes.length - seen };
}

/** "Audit finished: 41 seen, 3 not seen", the history line and the summary alike. */
export function describeTally(tally: AuditTally): string {
  return `${String(tally.seen)} seen, ${String(tally.notSeen)} not seen`;
}

export interface AuditRoomGroup {
  readonly roomId: string;
  readonly roomName: string;
  readonly nodes: readonly AuditNode[];
}

/** The nodes by the room they sit in, rooms in walking order and nodes in theirs. */
export function groupByRoom(nodes: readonly AuditNode[]): AuditRoomGroup[] {
  const groups = new Map<string, { roomName: string; nodes: AuditNode[] }>();
  for (const node of nodes) {
    const group = groups.get(node.roomId) ?? { roomName: node.roomName, nodes: [] };
    group.nodes.push(node);
    groups.set(node.roomId, group);
  }
  return [...groups].map(([roomId, group]) => ({ roomId, ...group }));
}
