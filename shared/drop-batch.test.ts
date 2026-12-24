// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { dropBatchRows, previewLabels } from './drop-batch.ts';
import type { DropBatchInput } from './schemas/drop-batch.ts';

const PANEL = '77777777-7777-4777-8777-777777777777';

const batch: DropBatchInput = {
  pattern: 'PP1-{n}',
  start: 1,
  count: 3,
  padding: 0,
  cableType: 'cat6',
  terminationType: 'rj45_keystone',
  lengthUnit: 'ft',
  fromNode: null,
  color: null,
  status: 'active',
};

describe('dropBatchRows', () => {
  it('counts from the start, padded, and fills the fields a single run would carry', () => {
    const rows = dropBatchRows({ ...batch, start: 9, padding: 3 });
    expect(rows.map((row) => row.label)).toEqual(['PP1-009', 'PP1-010', 'PP1-011']);
    expect(rows[0]).toEqual({
      cableId: '',
      label: 'PP1-009',
      lengthValue: null,
      lengthUnit: 'ft',
      cableType: 'cat6',
      terminationType: 'rj45_keystone',
      fromLocationText: '',
      fromNode: null,
      toNode: null,
      color: null,
      status: 'active',
      testedOn: null,
      testResult: '',
      measuredLength: null,
    });
  });

  it('advances the landing port with each run and writes it where the pattern asks', () => {
    const rows = dropBatchRows({
      ...batch,
      pattern: 'A-{port}',
      padding: 2,
      fromNode: { type: 'item', id: PANEL, port: 7 },
      color: 'green',
      status: 'spare',
    });
    expect(rows.map((row) => row.label)).toEqual(['A-07', 'A-08', 'A-09']);
    expect(rows.map((row) => row.fromNode?.port)).toEqual([7, 8, 9]);
    expect(rows.every((row) => row.fromNode?.id === PANEL && row.color === 'green')).toBe(true);
    expect(rows.every((row) => row.status === 'spare')).toBe(true);
  });

  it('keeps the origin still when it has no port, and writes nothing for {port}', () => {
    const rows = dropBatchRows({
      ...batch,
      pattern: 'R{n}{port}',
      fromNode: { type: 'rack', id: PANEL, port: null },
    });
    expect(rows.map((row) => row.label)).toEqual(['R1', 'R2', 'R3']);
    expect(rows.map((row) => row.fromNode)).toEqual(
      Array.from({ length: 3 }, () => ({ type: 'rack', id: PANEL, port: null })),
    );
  });
});

describe('previewLabels', () => {
  it('shows the first few labels and the last when there are more', () => {
    expect(previewLabels({ ...batch, count: 8 }, 3)).toEqual({
      first: ['PP1-1', 'PP1-2', 'PP1-3'],
      last: 'PP1-8',
    });
    expect(previewLabels({ ...batch, count: 3 }, 3)).toEqual({
      first: ['PP1-1', 'PP1-2', 'PP1-3'],
      last: null,
    });
    expect(previewLabels({ ...batch, count: 1 }, 3)).toEqual({ first: ['PP1-1'], last: null });
  });
});
