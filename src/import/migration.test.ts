// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { IMPORT_BATCH_MAX_ROWS, IMPORT_CHUNK_ROWS } from '../../shared/constants.ts';
import {
  dayOf,
  type MigrationPlan,
  type MigrationTransport,
  pastRowLimit,
  planCounts,
  refOf,
  sendPlan,
  type SendProgress,
} from './migration.ts';
import type { MigrationOutcome } from '../../shared/schemas/import-batch.ts';

// Sending a migration: a chunk at a time in the plan's order, the files after,
// a lost connection tried again with the same positions so the Worker
// recognizes a repeat, a refusal stopping the send, and a send cut off carrying
// on from where it stopped.

const ROWS = IMPORT_CHUNK_ROWS + 5;

function plan(): MigrationPlan {
  return {
    source: 'hudu-export',
    fileName: 'hudu.zip',
    asOf: '2026-11-01',
    rows: Array.from({ length: ROWS }, (_, index) => ({
      kind: 'client',
      name: `Client ${String(index)}`,
    })),
    files: [
      {
        parent: '',
        name: 'a.txt',
        size: 1,
        read: async () => await Promise.resolve(new Uint8Array([97])),
      },
    ],
    warnings: [],
    refused: [],
  };
}

class Lost extends Error {}

function outcome(position: number, action: MigrationOutcome['action']): MigrationOutcome {
  return { position, action, label: '', detail: '' };
}

/** A send whose progress the test does not read. */
function ignoreProgress(): void {
  // Nothing to do.
}

function transport(failures: { rows?: number; file?: number } = {}) {
  const sent: number[] = [];
  let rowFailures = failures.rows ?? 0;
  let fileFailures = failures.file ?? 0;
  const value: MigrationTransport = {
    sendRows: async (offset, rows) => {
      if (rowFailures > 0) {
        rowFailures -= 1;
        throw new Lost('connection lost');
      }
      sent.push(offset);
      return await Promise.resolve(
        rows.map((_, index) => outcome(offset + index, index === 0 ? 'change' : 'create')),
      );
    },
    sendFile: async (_file, position) => {
      if (fileFailures > 0) {
        fileFailures -= 1;
        throw new Error('refused');
      }
      sent.push(position);
      return await Promise.resolve(outcome(position, 'skip'));
    },
  };
  return { value, sent };
}

const retryable = (error: unknown) => error instanceof Lost;

describe('sendPlan', () => {
  it('sends the rows a chunk at a time, then the files, and counts what became of them', async () => {
    const { value, sent } = transport();
    const seen: SendProgress[] = [];
    const done = await sendPlan(plan(), value, (progress) => seen.push(progress), retryable);
    expect(sent).toEqual([0, IMPORT_CHUNK_ROWS, ROWS]);
    expect(done).toEqual({
      sent: ROWS + 1,
      total: ROWS + 1,
      created: ROWS - 2,
      proposed: 2,
      same: 0,
      skipped: 1,
    });
    expect(seen.map((progress) => progress.sent)).toEqual([0, IMPORT_CHUNK_ROWS, ROWS, ROWS + 1]);
  });

  it('tries a chunk again after a lost connection, with the same positions', async () => {
    const { value, sent } = transport({ rows: 2 });
    await sendPlan(plan(), value, ignoreProgress, retryable);
    expect(sent).toEqual([0, IMPORT_CHUNK_ROWS, ROWS]);
  });

  it('stops on anything but a lost connection, and carries on from where it stopped', async () => {
    const failing = transport({ file: 1 });
    await expect(sendPlan(plan(), failing.value, ignoreProgress, retryable)).rejects.toThrow(
      'refused',
    );
    const resumed = transport();
    const done = await sendPlan(plan(), resumed.value, ignoreProgress, retryable, ROWS);
    expect(resumed.sent).toEqual([ROWS]);
    expect(done.sent).toBe(ROWS + 1);
  });
});

describe('plan helpers', () => {
  it('counts a plan by kind, bounds a ref, and reads a file’s day', () => {
    expect(planCounts(plan())).toEqual({ client: ROWS, attachment: 1 });
    expect(refOf('org', 'x'.repeat(300))).toHaveLength(200);
    expect(dayOf(new Date(2026, 9, 31, 23, 0))).toBe('2026-10-31');
    expect(dayOf(Number.NaN)).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  });

  it('holds a plan to the server’s limit by its rows, whatever files come with them', () => {
    const [row] = plan().rows;
    const [file] = plan().files;
    const rows = Array.from({ length: IMPORT_BATCH_MAX_ROWS }, () => row!);
    expect(pastRowLimit({ rows, files: [file!, file!] })).toBe(false);
    expect(pastRowLimit({ rows: [...rows, row!], files: [] })).toBe(true);
  });
});
