// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { formatDay } from '../../shared/date-format.ts';
import type { Fact } from './Facts.tsx';

// "Last verified 3 Mar 2026 by Nora" in a node's header facts: when the room,
// rack, device, or run was last seen on an audit walk, and by whom. A node
// never seen on a walk shows no line, as any empty fact does.

export function lastVerifiedFact(node: {
  readonly verifiedAt?: string | null | undefined;
  readonly verifiedBy?: string | undefined;
}): Fact {
  const at = node.verifiedAt ?? null;
  const by = node.verifiedBy ?? '';
  return {
    label: 'Last verified',
    value: at === null ? '' : `${formatDay(at)}${by === '' ? '' : ` by ${by}`}`,
  };
}
