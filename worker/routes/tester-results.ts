// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { cableIdKey } from '../../shared/cable-id.ts';
import {
  type CableReading,
  type CableReadingInput,
  cableReadingInputSchema,
  describeReadingFigures,
  latestReading,
  READING_RESULT_LABELS,
  readingWhen,
} from '../../shared/schemas/cable-reading.ts';
import {
  type ImportSkip,
  type PropertyImportResult,
  type PropertyImportRow,
  propertyImportRowSchema,
} from '../../shared/schemas/import.ts';
import { reconcileTesterRuns } from '../../shared/tester-export.ts';
import {
  type CellRead,
  detectDateOrder,
  lengthUnitOf,
  readDecibels,
  readLength,
  readTesterWhen,
  readVerdict,
  readWiremap,
  type TesterDateOrder,
} from '../../shared/tester-results.ts';
import { nodePaths, walkRooms } from '../../shared/tree.ts';
import { createReadings, listReadingsByProperty, type NewReading } from '../db/cable-readings.ts';
import { insertQueueRows, type NewQueueRow } from '../db/imports.ts';
import { logChange } from './history.ts';
import { firstIssue, openBatch, skippedRow } from './import.ts';
import type { LengthUnit } from '../../shared/cable.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { ClientTree, PropertyTree } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Tester results into a property: the rows of a Fluke LinkWare, LinkWare Live,
// or NetAlly Link-Live export, mapped in the browser like any property import
// (src/import/property-mapping.ts), each read here into one reading on the run
// whose cable ID it names — the exact ID first, then the same ID in the
// tester's own spelling ("cbl 7" for "CBL-0007") when that names one run alone.
// A row that names no run, says something this cannot read, or repeats a test
// already recorded (the same run at the same tester time, or with no time the
// same day and the same figures) is left out with the reason. Numeric dates are
// read in the order the request names; a request that names none (a script; the
// app always does) is read in the order the file's own dates settle, and
// failing that each ambiguous date is left out with the reason. A preview reads
// every row the same way and writes nothing; the import writes the readings in
// one batch, each run rolling its verdict up as a typed reading does, with a
// history row on each run and one on the property.

/** A row's reading: the run it goes on and what it records, or why it cannot be one. */
type RowReading =
  { readonly drop: CableDrop; readonly input: CableReadingInput } | { readonly reason: string };

/** What the person chose about the file, beyond its rows. */
export interface TesterImportOptions {
  /** Read every row and write nothing. */
  readonly preview: boolean;
  /** Month or day first in a numeric date; null when the request did not say. */
  readonly dateOrder: TesterDateOrder | null;
  /** Where the file came from, for the batch a written import lands in. */
  readonly fileName: string;
  readonly asOf: string | undefined;
}

function cell(row: PropertyImportRow, key: string): string {
  return (row[key] ?? '').trim();
}

function push(map: Map<string, CableDrop[]>, key: string, drop: CableDrop): void {
  map.set(key, [...(map.get(key) ?? []), drop]);
}

/** The property's runs by cable ID: exact, case-folded, and by matching key (shared/cable-id.ts). */
class Runs {
  private readonly exact = new Map<string, CableDrop>();
  private readonly folded = new Map<string, CableDrop[]>();
  private readonly keyed = new Map<string, CableDrop[]>();

  constructor(branch: PropertyTree) {
    walkRooms(branch.rooms, branch.property.id, (room) => {
      for (const drop of room.drops) {
        if (drop.cableId === '') {
          continue;
        }
        this.exact.set(drop.cableId, drop);
        push(this.folded, drop.cableId.toLowerCase(), drop);
        push(this.keyed, cableIdKey(drop.cableId), drop);
      }
    });
  }

  find(raw: string): { readonly drop: CableDrop } | { readonly reason: string } {
    if (raw === '') {
      return { reason: 'No cable ID; every reading names its run' };
    }
    const exact = this.exact.get(raw);
    if (exact !== undefined) {
      return { drop: exact };
    }
    for (const matches of [this.folded.get(raw.toLowerCase()), this.keyed.get(cableIdKey(raw))]) {
      const [only] = matches ?? [];
      if (only !== undefined && matches?.length === 1) {
        return { drop: only };
      }
      if (matches !== undefined && matches.length > 1) {
        return {
          reason: `${String(matches.length)} runs have a cable ID like "${raw}" (${matches
            .map((match) => match.cableId)
            .join(', ')}); use the exact one`,
        };
      }
    }
    return { reason: `No run with cable ID "${raw}" in this property` };
  }
}

/** The values of several cells, or the first reason one of them gives. */
function firstReason(reads: readonly CellRead<unknown>[]): string | null {
  for (const read of reads) {
    if ('reason' in read) {
      return read.reason;
    }
  }
  return null;
}

/** "DSX-8000 S/N 1234567": the tester's model and serial, as much as the row gives. */
function testerOf(row: PropertyImportRow): string {
  const serial = cell(row, 'testerSerial');
  return [cell(row, 'testerModel'), serial === '' ? '' : `S/N ${serial}`]
    .filter((part) => part !== '')
    .join(' ');
}

/** The figures a reading has no field for, kept in its notes so nothing the tester said is lost. */
function notesOf(row: PropertyImportRow, returnLoss: number | null): string {
  const limit = cell(row, 'limit');
  const operator = cell(row, 'operator');
  return [
    limit === '' ? '' : `Limit ${limit}`,
    returnLoss === null ? '' : `Return loss ${String(returnLoss)} dB`,
    operator === '' ? '' : `Operator ${operator}`,
    cell(row, 'notes'),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** The unit a row's length is in when the length itself does not say: its own column, else feet. */
function unitOf(row: PropertyImportRow): CellRead<LengthUnit> {
  const written = cell(row, 'lengthUnit');
  if (written === '') {
    return { value: 'ft' };
  }
  const unit = lengthUnitOf(written);
  return unit === null ? { reason: `Unknown length unit "${written}"` } : { value: unit };
}

function readRow(row: PropertyImportRow, runs: Runs, order: TesterDateOrder | null): RowReading {
  const run = runs.find(cell(row, 'cableId'));
  if ('reason' in run) {
    return run;
  }
  const when = readTesterWhen(cell(row, 'testedAt'), cell(row, 'time'), order);
  const rawCalibrated = readTesterWhen(cell(row, 'calibratedOn'), '', order);
  const calibrated =
    'reason' in rawCalibrated
      ? { reason: `Calibration date: ${rawCalibrated.reason}` }
      : rawCalibrated;
  const result = readVerdict(cell(row, 'result'));
  const wiremap = readWiremap(cell(row, 'wiremap'));
  const unit = unitOf(row);
  const length = readLength(cell(row, 'lengthValue'), 'value' in unit ? unit.value : 'ft');
  const next = readDecibels(cell(row, 'nextDb'), 'NEXT margin');
  const loss = readDecibels(cell(row, 'attenuationDb'), 'Insertion loss');
  const returnLoss = readDecibels(cell(row, 'returnLossDb'), 'Return loss');
  const reason = firstReason([
    when,
    calibrated,
    result,
    wiremap,
    unit,
    length,
    next,
    loss,
    returnLoss,
  ]);
  if (
    reason !== null ||
    !('value' in when) ||
    !('value' in calibrated) ||
    !('value' in result) ||
    !('value' in wiremap) ||
    !('value' in length) ||
    !('value' in next) ||
    !('value' in loss) ||
    !('value' in returnLoss)
  ) {
    return { reason: reason ?? 'The row cannot be read' };
  }
  const input = z.safeParse(cableReadingInputSchema, {
    testedOn: when.value.day,
    testedAt: when.value.at,
    result: result.value,
    wiremap: wiremap.value,
    lengthValue: length.value?.value ?? null,
    lengthUnit: length.value?.unit ?? ('value' in unit ? unit.value : 'ft'),
    nextDb: next.value,
    attenuationDb: loss.value,
    tester: testerOf(row),
    calibratedOn: calibrated.value.day,
    notes: notesOf(row, returnLoss.value),
  });
  return input.success
    ? { drop: run.drop, input: input.data }
    : { reason: firstIssue(input.error) };
}

/** The facts two readings are compared on, to tell a test recorded twice from a second test. */
type TestFacts = Pick<
  CableReading,
  'testedOn' | 'testedAt' | 'result' | 'lengthValue' | 'lengthUnit' | 'nextDb' | 'attenuationDb'
>;

/**
 * Whether two readings of a run are the same test: the same tester time when
 * both have one; otherwise the same day and the same verdict and figures,
 * since a reading typed by hand or a file with dates only has nothing finer.
 */
function sameTest(a: TestFacts, b: TestFacts): boolean {
  if (a.testedAt !== null && b.testedAt !== null) {
    return a.testedAt === b.testedAt;
  }
  return (
    a.testedOn === b.testedOn &&
    a.result === b.result &&
    a.lengthValue === b.lengthValue &&
    a.lengthUnit === b.lengthUnit &&
    a.nextDb === b.nextDb &&
    a.attenuationDb === b.attenuationDb
  );
}

/** "CBL-0007 · Office 12": a run by its cable ID and its label. */
function runName(drop: CableDrop): string {
  return drop.cableId === drop.label ? drop.cableId : `${drop.cableId} · ${drop.label}`;
}

/** "Pass · 2026-10-01 14:03 · cal. 2026-06-01 · NEXT 4.2 dB": what a matched row records. */
function readingDetail(input: CableReadingInput): string {
  const figures = describeReadingFigures(input);
  const cal = input.calibratedOn === null ? '' : `cal. ${input.calibratedOn}`;
  return [READING_RESULT_LABELS[input.result], readingWhen(input), cal, figures]
    .filter((part) => part !== '')
    .join(' · ');
}

/** "3 tester readings imported; the latest is Pass on 2026-10-02": a run's history line. */
function runSummary(readings: readonly CableReading[]): string {
  const latest = latestReading(readings);
  const verdict =
    latest === null ? '' : `${READING_RESULT_LABELS[latest.result]} on ${readingWhen(latest)}`;
  return readings.length === 1
    ? `1 tester reading imported: ${verdict}`
    : `${String(readings.length)} tester readings imported; the latest is ${verdict}`;
}

/** The property's history line for the whole file. */
function fileSummary(readings: number, runs: number, skipped: number): string {
  const what = `${String(readings)} tester ${readings === 1 ? 'reading' : 'readings'} on ${String(runs)} ${runs === 1 ? 'run' : 'runs'} from a tester's file`;
  return skipped === 0
    ? what
    : `${what}; ${String(skipped)} ${skipped === 1 ? 'row' : 'rows'} skipped`;
}

/** The date cells of every row that is one, for settling the file's date order. */
function dateCells(rows: readonly unknown[]): string[] {
  return rows.flatMap((raw) => {
    const parsed = z.safeParse(propertyImportRowSchema, raw);
    return parsed.success ? [cell(parsed.data, 'testedAt'), cell(parsed.data, 'calibratedOn')] : [];
  });
}

/** Read every row of the file against the property; write the readings unless previewing. */
export async function importTesterResults(
  c: Context<AppEnv>,
  tree: ClientTree,
  branch: PropertyTree,
  rows: readonly unknown[],
  options: TesterImportOptions,
): Promise<PropertyImportResult> {
  const runs = new Runs(branch);
  const order = options.dateOrder ?? detectDateOrder(dateCells(rows));
  const existing = await listReadingsByProperty(c.env.DB, branch.property.id);
  const skipped: ImportSkip[] = [];
  const matched: PropertyImportResult['matched'] = [];
  const accepted: (NewReading & { readonly index: number })[] = [];
  const fileMatchedDropIds = new Set<string>();
  const existingReadingDropIds = new Set(existing.map((entry) => entry.dropId));
  // What the batch keeps of each row that made no reading.
  const queue: NewQueueRow[] = [];
  const skip = (index: number, label: string, reason: string, duplicate = false) => {
    skipped.push(duplicate ? { index, reason, duplicate: true } : { index, reason });
    queue.push(skippedRow(index, 'reading', label, reason));
  };
  for (const [index, raw] of rows.entries()) {
    const parsed = z.safeParse(propertyImportRowSchema, raw);
    if (!parsed.success) {
      skip(index, '', 'Not a row of text cells');
      continue;
    }
    const reading = readRow(parsed.data, runs, order);
    if ('reason' in reading) {
      skip(index, cell(parsed.data, 'cableId'), reading.reason);
      continue;
    }
    const { drop, input } = reading;
    fileMatchedDropIds.add(drop.id);
    const recorded = existing.find((other) => other.dropId === drop.id && sameTest(other, input));
    const repeated = accepted.find(
      (other) => other.dropId === drop.id && sameTest(other.input, input),
    );
    if (recorded !== undefined) {
      const reason = `Already recorded: ${drop.cableId} has a reading from ${readingWhen(input)}`;
      skipped.push({ index, duplicate: true, reason });
      queue.push({
        position: index,
        ref: '',
        kind: 'reading',
        action: 'same',
        targetId: recorded.id,
        label: runName(drop),
        detail: reason,
        changes: [],
        sealed: null,
      });
      continue;
    }
    if (repeated !== undefined) {
      skip(
        index,
        runName(drop),
        `Repeats row ${String(repeated.index + 1)}: the same test of ${drop.cableId}`,
        true,
      );
      continue;
    }
    accepted.push({ index, dropId: drop.id, input });
    matched.push({ index, id: drop.id, name: runName(drop), detail: readingDetail(input) });
  }
  const nodes = matched.map((row) => ({ id: row.id, name: row.name }));
  const reconciliation = reconcileTesterRuns(branch, existingReadingDropIds, fileMatchedDropIds);
  if (options.preview) {
    return {
      created: 0,
      skipped,
      nodes,
      preview: true,
      matched,
      reconciliation,
      batchId: null,
      proposed: 0,
    };
  }
  const batchId = await openBatch(c, {
    clientId: tree.client.id,
    propertyId: branch.property.id,
    source: 'tester',
    fileName: options.fileName,
    asOf: options.asOf,
  });
  const created = await createReadings(c.env.DB, accepted, existing);
  // `createReadings` answers in the order it was given, so each reading is its row's.
  for (const [at, reading] of created.entries()) {
    const row = matched[at];
    if (row !== undefined) {
      queue.push({
        position: row.index,
        ref: '',
        kind: 'reading',
        action: 'create',
        targetId: reading.id,
        label: row.name,
        detail: row.detail,
        changes: [],
        sealed: null,
      });
    }
  }
  await insertQueueRows(c.env.DB, batchId, queue);
  if (created.length > 0) {
    await logImport(c, tree, branch, created, skipped.length);
  }
  return {
    created: created.length,
    skipped,
    nodes,
    preview: false,
    matched,
    reconciliation,
    batchId,
    proposed: 0,
  };
}

/** One history row on each run that took readings, and one on the property for the file. */
async function logImport(
  c: Context<AppEnv>,
  tree: ClientTree,
  branch: PropertyTree,
  created: readonly CableReading[],
  skipped: number,
): Promise<void> {
  const paths = nodePaths(tree);
  const byRun = new Map<string, CableReading[]>();
  for (const reading of created) {
    byRun.set(reading.dropId, [...(byRun.get(reading.dropId) ?? []), reading]);
  }
  for (const [dropId, readings] of byRun) {
    await logChange(c, {
      action: 'readings_imported',
      type: 'drop',
      id: dropId,
      path: paths.get(dropId) ?? null,
      summary: runSummary(readings),
    });
  }
  await logChange(c, {
    action: 'readings_imported',
    type: 'property',
    id: branch.property.id,
    path: paths.get(branch.property.id) ?? null,
    summary: fileSummary(created.length, byRun.size, skipped),
  });
}
