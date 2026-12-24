// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { TICKET_REF_MAX_LENGTH, TICKET_URL_MAX_LENGTH } from './constants.ts';
import { isSafeHttpUrl, ticketDisplayLabel } from './schemas/common.ts';
import { noteInputSchema } from './schemas/note.ts';
import {
  workOrderInputSchema,
  type WorkOrderLineView,
  workOrderSubtitle,
} from './schemas/work-order.ts';
import {
  canVerifyWorkOrderLine,
  lineCloseStatus,
  materialList,
  remainingUnaddressedLines,
  unaddressedWorkOrderLines,
} from './work-orders.ts';

// The material list: devices by make and model within a type, runs by cable
// type with their lengths added up, checklists bringing nothing.

const AT = '2026-09-15T09:00:00.000Z';
const ORDER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function line(index: number, subject: WorkOrderLineView['subject']): WorkOrderLineView {
  return {
    id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(index).padStart(12, '0')}`,
    workOrderId: ORDER,
    position: index,
    kind: subject.kind,
    subjectId: subject.id,
    note: '',
    done: false,
    createdAt: AT,
    subject,
  };
}

const SWITCH = {
  kind: 'item' as const,
  status: 'planned',
  item: { type: 'switch', make: 'Ubiquiti', model: 'USW-24-PoE' },
};

describe('materialList', () => {
  it('groups devices by make and model within a type, and runs by cable type with lengths summed', () => {
    const rows = materialList([
      line(0, { ...SWITCH, id: 'cccccccc-cccc-4ccc-8ccc-000000000001', name: 'SW1' }),
      line(1, { ...SWITCH, id: 'cccccccc-cccc-4ccc-8ccc-000000000002', name: 'SW2' }),
      line(2, {
        ...SWITCH,
        id: 'cccccccc-cccc-4ccc-8ccc-000000000003',
        name: 'SW3',
        item: { type: 'switch', make: 'ubiquiti', model: 'usw-24-poe' },
      }),
      line(3, {
        kind: 'item',
        id: 'cccccccc-cccc-4ccc-8ccc-000000000004',
        name: 'AP',
        status: 'planned',
        item: { type: 'access_point', make: '', model: '' },
      }),
      line(4, {
        kind: 'drop',
        id: 'cccccccc-cccc-4ccc-8ccc-000000000005',
        name: 'CBL-0001',
        status: 'active',
        drop: { cableType: 'cat6', lengthValue: 30, lengthUnit: 'm' },
      }),
      line(5, {
        kind: 'drop',
        id: 'cccccccc-cccc-4ccc-8ccc-000000000006',
        name: 'CBL-0002',
        status: 'active',
        drop: { cableType: 'cat6', lengthValue: 18, lengthUnit: 'm' },
      }),
      line(6, {
        kind: 'drop',
        id: 'cccccccc-cccc-4ccc-8ccc-000000000007',
        name: 'CBL-0003',
        status: 'active',
        drop: { cableType: 'cat6', lengthValue: null, lengthUnit: 'm' },
      }),
      line(7, {
        kind: 'checklist',
        id: 'cccccccc-cccc-4ccc-8ccc-000000000008',
        name: 'Handover',
        status: '',
        checklist: { done: 1, na: 0, total: 4 },
      }),
    ]);
    expect(rows).toEqual([
      { label: 'Ubiquiti USW-24-PoE', count: 3, detail: 'Switch' },
      { label: 'Access point', count: 1, detail: 'Access point' },
      { label: 'Cat6', count: 3, detail: '48 m of cable, 1 run unmeasured' },
    ]);
  });

  it('is empty for an order with no lines, and names a cable type it does not know as given', () => {
    expect(materialList([])).toEqual([]);
    const rows = materialList([
      line(0, {
        kind: 'drop',
        id: 'cccccccc-cccc-4ccc-8ccc-000000000009',
        name: 'CBL-0009',
        status: 'active',
        drop: { cableType: 'coax', lengthValue: null, lengthUnit: 'ft' },
      }),
    ]);
    expect(rows).toEqual([{ label: 'coax', count: 1, detail: '1 run unmeasured' }]);
  });
});

describe('workOrderSubtitle', () => {
  const order = {
    id: ORDER,
    propertyId: ORDER,
    title: 'Fit-out',
    state: 'planned' as const,
    scheduledOn: '2026-10-01',
    assignee: 'Ana',
    notes: '',
    userId: null,
    username: 'randy',
    displayName: 'Randy N',
    createdAt: AT,
    updatedAt: AT,
    completedAt: null,
    closeReason: '',
    ticketRef: '',
    ticketUrl: '',
    done: 0,
    total: 1,
    signedOffAt: null,
  };

  it('says an order is signed off beside its state, and nothing while it is not', () => {
    expect(workOrderSubtitle(order)).toBe('Planned · 2026-10-01 · Ana · by Randy N');
    expect(workOrderSubtitle({ ...order, state: 'done', signedOffAt: AT })).toBe(
      'Done · Signed off · 2026-10-01 · Ana · by Randy N',
    );
    expect(workOrderSubtitle({ ...order, ticketRef: 'HALO-4821' })).toBe(
      'Planned · Ticket HALO-4821 · 2026-10-01 · Ana · by Randy N',
    );
  });
});

describe('PSA ticket reference helpers and validation', () => {
  it('accepts safe http(s) ticket URLs and rejects unsafe schemes or embedded credentials', () => {
    expect(isSafeHttpUrl('https://psa.example/tickets/4821')).toBe(true);
    const plainScheme = 'http:';
    expect(isSafeHttpUrl(`${plainScheme}//tickets.local/123`)).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,hi')).toBe(false);
    expect(isSafeHttpUrl('ftp://psa.example/1')).toBe(false);
    expect(isSafeHttpUrl('https://user:pass@psa.example/1')).toBe(false);
    expect(isSafeHttpUrl('not a url')).toBe(false);
    expect(ticketDisplayLabel('HALO-4821', 'https://psa.example/4821')).toBe('HALO-4821');
    expect(ticketDisplayLabel('', 'https://psa.example/4821')).toBe('Open ticket');
    expect(ticketDisplayLabel('', '')).toBe('');
  });

  it('trims ticket fields and enforces URL safety and max lengths on work orders and notes', () => {
    expect(
      z.parse(workOrderInputSchema, {
        title: 'Swap UPS',
        ticketRef: '  INC-42  ',
        ticketUrl: '  https://psa.example/42  ',
      }),
    ).toMatchObject({ ticketRef: 'INC-42', ticketUrl: 'https://psa.example/42' });
    expect(
      z.safeParse(workOrderInputSchema, { title: 'Swap UPS', ticketUrl: 'javascript:alert(1)' })
        .success,
    ).toBe(false);
    expect(
      z.safeParse(noteInputSchema, {
        body: 'Patched port 5',
        ticketRef: 'X'.repeat(TICKET_REF_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      z.safeParse(noteInputSchema, {
        body: 'Patched port 5',
        ticketUrl: `https://psa.example/${'a'.repeat(TICKET_URL_MAX_LENGTH)}`,
      }).success,
    ).toBe(false);
  });
});

describe('work-order close gate helpers', () => {
  const BEFORE = '2026-09-15T08:00:00.000Z';
  const AFTER = '2026-09-15T10:00:00.000Z';

  it('classifies each line as verified, edited, complete, or pending against orderCreatedAt', () => {
    const untouchedItem = line(0, {
      ...SWITCH,
      id: 'cccccccc-cccc-4ccc-8ccc-000000000010',
      name: 'SW-old',
      updatedAt: BEFORE,
      verifiedAt: BEFORE,
    });
    const editedItem = line(1, {
      ...SWITCH,
      id: 'cccccccc-cccc-4ccc-8ccc-000000000011',
      name: 'SW-edited',
      updatedAt: AFTER,
      verifiedAt: null,
    });
    const verifiedDrop = line(2, {
      kind: 'drop',
      id: 'cccccccc-cccc-4ccc-8ccc-000000000012',
      name: 'DR-1',
      status: 'active',
      drop: { cableType: 'cat6', lengthValue: 10, lengthUnit: 'm' },
      updatedAt: BEFORE,
      verifiedAt: AT,
    });
    const openList = line(3, {
      kind: 'checklist',
      id: 'cccccccc-cccc-4ccc-8ccc-000000000013',
      name: 'Open list',
      status: '',
      checklist: { done: 1, na: 0, total: 3 },
    });
    const doneList = line(4, {
      kind: 'checklist',
      id: 'cccccccc-cccc-4ccc-8ccc-000000000014',
      name: 'Done list',
      status: '',
      checklist: { done: 3, na: 1, total: 3 },
    });

    expect(lineCloseStatus(untouchedItem, AT)).toBe('pending');
    expect(lineCloseStatus(editedItem, AT)).toBe('edited');
    expect(lineCloseStatus(verifiedDrop, AT)).toBe('verified');
    expect(lineCloseStatus(openList, AT)).toBe('pending');
    expect(lineCloseStatus(doneList, AT)).toBe('complete');

    expect(canVerifyWorkOrderLine(untouchedItem)).toBe(true);
    expect(canVerifyWorkOrderLine(verifiedDrop)).toBe(true);
    expect(canVerifyWorkOrderLine(openList)).toBe(false);

    const all = [untouchedItem, editedItem, verifiedDrop, openList, doneList];
    expect(unaddressedWorkOrderLines(all, AT).map((entry) => entry.id)).toEqual([
      untouchedItem.id,
      openList.id,
    ]);
    // Checklists cannot be bypassed via verifyLineIds; only items and drops can.
    expect(
      remainingUnaddressedLines(all, AT, new Set([untouchedItem.id, openList.id])).map(
        (entry) => entry.id,
      ),
    ).toEqual([openList.id]);
  });
});
