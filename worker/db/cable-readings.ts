// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type CableReading,
  type CableReadingInput,
  type ReadingRollup,
  readingRollup,
} from '../../shared/schemas/cable-reading.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// A run's tester readings: many per run, newest test first. Every change to a
// run's readings rolls the latest one up into the run's own
// `test_result`/`tested_on`/`measured_length`, so the dashboard's tested and
// failed gaps keep reading the run the way they always have.

interface ReadingRow {
  id: string;
  drop_id: string;
  tested_on: string | null;
  tested_at: string | null;
  result: string;
  wiremap: string;
  length_value: number | null;
  length_unit: string;
  next_db: number | null;
  attenuation_db: number | null;
  tester: string;
  calibrated_on: string | null;
  notes: string;
  created_at: string;
}

const COLUMNS =
  'id, drop_id, tested_on, tested_at, result, wiremap, length_value, length_unit, next_db, attenuation_db, tester, calibrated_on, notes, created_at';
/** Newest test first: by day, then the tester's clock on it, then when it was entered. */
const NEWEST_FIRST = 'ORDER BY tested_on DESC, tested_at DESC, created_at DESC';

function toReading(row: ReadingRow): CableReading {
  return {
    id: row.id,
    dropId: row.drop_id,
    testedOn: row.tested_on,
    testedAt: row.tested_at,
    result: row.result as CableReading['result'],
    wiremap: row.wiremap as CableReading['wiremap'],
    lengthValue: row.length_value,
    lengthUnit: row.length_unit as CableReading['lengthUnit'],
    nextDb: row.next_db,
    attenuationDb: row.attenuation_db,
    tester: row.tester,
    calibratedOn: row.calibrated_on,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

/** Every reading of a run, newest test first (by day, the tester's clock, then entry). */
export async function listReadingsByDrop(db: D1Database, dropId: string): Promise<CableReading[]> {
  const rows = await selectAll<ReadingRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM cable_readings WHERE drop_id = ?1 ${NEWEST_FIRST}`)
      .bind(dropId),
  );
  return rows.map((row) => toReading(row));
}

/**
 * Every reading of every run of a property, newest test first: what a tester
 * file's rows are checked against for repeats before any is written, in one
 * query rather than one per run.
 */
export async function listReadingsByProperty(
  db: D1Database,
  propertyId: string,
): Promise<CableReading[]> {
  const rows = await selectAll<ReadingRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM cable_readings
         WHERE drop_id IN (SELECT id FROM cable_drops WHERE property_id = ?1) ${NEWEST_FIRST}`,
      )
      .bind(propertyId),
  );
  return rows.map((row) => toReading(row));
}

/**
 * Roll the latest reading up into the run's own test fields, so a failed or
 * untested run is still counted from `cable_drops` alone. With no readings
 * left, the run keeps whatever was recorded by hand.
 */
export async function rollUpReadings(db: D1Database, dropId: string): Promise<void> {
  const rollup = readingRollup(await listReadingsByDrop(db, dropId));
  if (rollup === null) {
    return;
  }
  await rollupStatement(db, dropId, rollup).run();
}

function rollupStatement(
  db: D1Database,
  dropId: string,
  rollup: ReadingRollup,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE cable_drops SET test_result = ?1, tested_on = ?2, measured_length = ?3, updated_at = ?4
       WHERE id = ?5`,
    )
    .bind(rollup.testResult, rollup.testedOn, rollup.measuredLength, nowIso(), dropId);
}

function insertStatement(db: D1Database, reading: CableReading): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO cable_readings (${COLUMNS})
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
    )
    .bind(
      reading.id,
      reading.dropId,
      reading.testedOn,
      reading.testedAt,
      reading.result,
      reading.wiremap,
      reading.lengthValue,
      reading.lengthUnit,
      reading.nextDb,
      reading.attenuationDb,
      reading.tester,
      reading.calibratedOn,
      reading.notes,
      reading.createdAt,
    );
}

export async function createReading(
  db: D1Database,
  dropId: string,
  input: CableReadingInput,
  id: string = newId(),
): Promise<CableReading> {
  const reading: CableReading = { id, dropId, ...input, createdAt: nowIso() };
  await insertStatement(db, reading).run();
  await rollUpReadings(db, dropId);
  return reading;
}

/** One reading to add to a run, for `createReadings`. */
export interface NewReading {
  readonly dropId: string;
  readonly input: CableReadingInput;
}

/**
 * Add many readings at once (a tester's file): every insert and every touched
 * run's roll-up go in one D1 batch, a single transaction, so the file is
 * recorded whole or not at all, and each run rolls up once from the readings it
 * already had (`existing`, every reading of those runs) plus the new ones —
 * exactly the roll-up a typed reading gets. Returns the new readings in the
 * order given.
 */
export async function createReadings(
  db: D1Database,
  entries: readonly NewReading[],
  existing: readonly CableReading[],
): Promise<CableReading[]> {
  // Entered in the file's order a millisecond apart, so two tests of a run
  // that tie on day and time rank the way the file lists them, every time.
  const start = Date.parse(nowIso());
  const created = entries.map((entry, index): CableReading => ({
    id: newId(),
    dropId: entry.dropId,
    ...entry.input,
    createdAt: new Date(start + index).toISOString(),
  }));
  const byRun = new Map<string, CableReading[]>();
  for (const reading of [...existing, ...created]) {
    byRun.set(reading.dropId, [...(byRun.get(reading.dropId) ?? []), reading]);
  }
  const rollups: D1PreparedStatement[] = [];
  for (const dropId of new Set(created.map((reading) => reading.dropId))) {
    const rollup = readingRollup(byRun.get(dropId) ?? []);
    if (rollup !== null) {
      rollups.push(rollupStatement(db, dropId, rollup));
    }
  }
  if (created.length > 0) {
    await db.batch([...created.map((reading) => insertStatement(db, reading)), ...rollups]);
  }
  return created;
}

/**
 * Remove a reading and return it as it was, for the run's history row; null
 * when the run has no such reading. The run re-rolls up.
 */
export async function deleteReading(
  db: D1Database,
  dropId: string,
  id: string,
): Promise<CableReading | null> {
  const row = await selectOne<ReadingRow>(
    db
      .prepare(`DELETE FROM cable_readings WHERE id = ?1 AND drop_id = ?2 RETURNING ${COLUMNS}`)
      .bind(id, dropId),
  );
  if (row === null) {
    return null;
  }
  await rollUpReadings(db, dropId);
  return toReading(row);
}

/** The run a reading is on, or null when there is no such reading. */
export async function dropIdOfReading(db: D1Database, id: string): Promise<string | null> {
  const row = await selectOne<{ drop_id: string }>(
    db.prepare('SELECT drop_id FROM cable_readings WHERE id = ?1').bind(id),
  );
  return row?.drop_id ?? null;
}
