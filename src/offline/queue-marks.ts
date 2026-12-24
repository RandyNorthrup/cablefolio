// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type StatusMark, STATUS_TONES } from '../../shared/status-marks.ts';
import type { QueuedStatus } from './db.ts';

/**
 * The sync state as the app-wide status mark, so a queued write reads with the
 * same colors and shapes as a port or a tester's verdict. Waiting and sending
 * are the neutral and the information tone; a refused write is a fault; a
 * conflict is hatched, because it is waiting on a decision rather than on a
 * connection.
 */
const QUEUED_STATUS_MARKS: Readonly<Record<QueuedStatus, StatusMark>> = {
  queued: {
    id: 'queued',
    label: 'Waiting',
    token: STATUS_TONES.neutral,
    shape: 'outline',
  },
  sending: { id: 'sending', label: 'Sending', token: STATUS_TONES.info, shape: 'dashed' },
  failed: { id: 'failed', label: 'Refused', token: STATUS_TONES.bad, shape: 'filled' },
  conflict: { id: 'conflict', label: 'Conflict', token: STATUS_TONES.warn, shape: 'striped' },
};

export function queuedStatusMark(status: QueuedStatus): StatusMark {
  return QUEUED_STATUS_MARKS[status];
}
