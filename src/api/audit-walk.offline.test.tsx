// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  type AuditNode,
  auditStateSchema,
  auditUnderWay,
  seenThisVisit,
} from '../../shared/schemas/audit-walk.ts';
import { createQueryClient } from '../App.tsx';
import { ToastProvider } from '../components/Toast.tsx';
import { listQueue, putEntity } from '../offline/store.ts';
import { IDS } from '../test-utils/fixtures.ts';
import { failingFetch, withOfflineCopy } from '../test-utils/offline.ts';
import { useFinishAudit, useStartAudit, useVerifyNode } from './audit-walk.ts';
import { apiRequest } from './http.ts';
import type { ReactNode } from 'react';

// The audit walk in a basement with no signal: starting the walk, checking a
// node, and finishing are each queued with the moment they happened, and the
// kept walk shows each at once — the check moves the node out of "not yet seen"
// and the other nodes stay as they were.

const WALK = `properties/${IDS.property}/audit-walk`;
const AT = '2026-09-08T00:00:00.000Z';

function node(id: string, name: string): AuditNode {
  return {
    type: 'item',
    id,
    name,
    roomId: IDS.room,
    roomName: 'Server room',
    verifiedAt: null,
    verifiedBy: '',
  };
}

function hooks() {
  const client = createQueryClient();
  return renderHook(
    () => ({
      start: useStartAudit(IDS.property),
      verify: useVerifyNode(IDS.property),
      finish: useFinishAudit(IDS.property),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <ToastProvider>{children}</ToastProvider>
        </QueryClientProvider>
      ),
    },
  ).result;
}

withOfflineCopy();
describe('audit walk offline', () => {
  it('queues the start, a check, and the finish, each shown at once in the kept walk', async () => {
    await putEntity({
      key: WALK,
      body: {
        audit: { startedAt: null, startedBy: '', finishedAt: null },
        nodes: [node(IDS.switchItem, 'Core switch'), node(IDS.ap, 'Lobby AP')],
      },
      updatedAt: null,
      keptAt: AT,
    });
    vi.stubGlobal('fetch', failingFetch());
    const result = hooks();
    await result.current.start.mutateAsync();
    const started = await apiRequest(`/api/${WALK}`, auditStateSchema);
    expect(auditUnderWay(started.audit)).toBe(true);

    await result.current.verify.mutateAsync({ type: 'item', id: IDS.switchItem });
    const ticked = await apiRequest(`/api/${WALK}`, auditStateSchema);
    expect(
      ticked.nodes.map((entry) => [entry.name, seenThisVisit(entry, ticked.audit)]),
      'Only the checked node leaves "not yet seen"',
    ).toEqual([
      ['Core switch', true],
      ['Lobby AP', false],
    ]);

    await result.current.finish.mutateAsync();
    const finished = await apiRequest(`/api/${WALK}`, auditStateSchema);
    expect(auditUnderWay(finished.audit)).toBe(false);

    const queue = await listQueue();
    expect(queue.map((write) => [write.method, write.path])).toEqual([
      ['POST', `/api/${WALK}`],
      ['POST', `/api/${WALK}/verify`],
      ['POST', `/api/${WALK}/finish`],
    ]);
    // Each carries the moment it happened on the device, for the Worker to take.
    expect(queue[1]?.body).toEqual({
      nodeType: 'item',
      nodeId: IDS.switchItem,
      at: expect.any(String),
    });
  });
});
