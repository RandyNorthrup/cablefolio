// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  type AuditNode,
  auditTally,
  auditUnderWay,
  type AuditWalk,
  describeTally,
  groupByRoom,
  seenThisVisit,
} from './audit-walk.ts';

// The walk's rules, pure: an audit is under way while its start is later than
// its last finish; a node is seen this visit when its stamp is no older than
// the start; the tally and the room groups follow from those.

const ROOM_A = '00000000-0000-4000-8000-00000000000a';
const ROOM_B = '00000000-0000-4000-8000-00000000000b';

function node(id: string, roomId: string, verifiedAt: string | null): AuditNode {
  return {
    type: 'item',
    id: `00000000-0000-4000-8000-0000000000${id}`,
    name: id,
    roomId,
    roomName: roomId === ROOM_A ? 'A' : 'B',
    verifiedAt,
    verifiedBy: '',
  };
}

const UNDER_WAY: AuditWalk = {
  startedAt: '2026-11-10T09:00:00.000Z',
  startedBy: 'Randy',
  finishedAt: '2026-01-01T00:00:00.000Z',
};

describe('audit walk rules', () => {
  it('is under way only between a start and the finish after it', () => {
    expect(auditUnderWay(UNDER_WAY)).toBe(true);
    expect(auditUnderWay({ ...UNDER_WAY, finishedAt: null })).toBe(true);
    expect(auditUnderWay({ ...UNDER_WAY, finishedAt: '2026-11-10T10:00:00.000Z' })).toBe(false);
    expect(auditUnderWay({ startedAt: null, startedBy: '', finishedAt: null })).toBe(false);
  });

  it('counts a node seen this visit from the start on, and never before it', () => {
    expect(seenThisVisit(node('01', ROOM_A, '2026-11-10T09:00:00.000Z'), UNDER_WAY)).toBe(true);
    expect(seenThisVisit(node('02', ROOM_A, '2026-11-10T08:59:59.000Z'), UNDER_WAY)).toBe(false);
    expect(seenThisVisit(node('03', ROOM_A, null), UNDER_WAY)).toBe(false);
    const nodes = [
      node('01', ROOM_A, '2026-11-10T09:30:00.000Z'),
      node('02', ROOM_B, null),
      node('03', ROOM_A, '2025-01-01T00:00:00.000Z'),
    ];
    const tally = auditTally(nodes, UNDER_WAY);
    expect(tally).toEqual({ seen: 1, notSeen: 2 });
    expect(describeTally(tally)).toBe('1 seen, 2 not seen');
  });

  it('groups by room in the order the rooms are first met', () => {
    const groups = groupByRoom([
      node('01', ROOM_B, null),
      node('02', ROOM_A, null),
      node('03', ROOM_B, null),
    ]);
    expect(groups.map((group) => [group.roomName, group.nodes.map((entry) => entry.name)])).toEqual(
      [
        ['B', ['01', '03']],
        ['A', ['02']],
      ],
    );
  });
});
