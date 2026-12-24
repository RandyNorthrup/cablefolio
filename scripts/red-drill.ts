// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Red drill: prove that a feature's tests fail when the feature is broken.
//
// Each plant in scripts/red-drill.json names a source file, one exact fragment
// of it, what to replace that fragment with (a defect a real bug could
// produce), and the tests that should catch it. The script proves a green
// baseline, then for each plant writes the defect, requires the named failed
// assertion, and restores the original bytes, and at the end proves green
// again. Tests staying green is a failed drill: either the tests do not cover
// the behavior or the plant is harmless, and both need a look. The owner's
// certification rule is that every feature carries a red drill.
//
// The baseline and the restored run are one Vitest run per project over every
// selected plant's test files, read per plant (reportFor), rather than two
// Vitest starts per plant: a start costs seconds, and the drill has hundreds
// of plants. Each restore is checked byte for byte as it happens.
//
//   node scripts/red-drill.ts                  every plant
//   node scripts/red-drill.ts --gap 22         the plants for one gap
//   node scripts/red-drill.ts --changed <ref>  the plants a change since <ref> can affect
//   node scripts/red-drill.ts --shard 2/6      the second of six shares of the plants
//   node scripts/red-drill.ts --list           the plants, without running them
//   node scripts/red-drill.ts --record         collect assertion evidence; always exits 1
//
// The script refuses to touch a file with uncommitted changes, so a drill
// can never eat work in progress, and it restores the file whether the
// tests pass, fail, or throw.

import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BYTES_PER_MEBIBYTE } from '../shared/constants.ts';
import {
  expectedFailureObserved,
  loadPlants,
  parsePlants,
  passingRun,
  type Plant,
  plantedSource,
  plantsAffected,
  plantsInShard,
  readListedFiles,
  readTestReport,
  reportFor,
  type TestReport,
} from './red-drill-plants.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const MANIFEST = path.join(ROOT, 'scripts', 'red-drill.json');
const MANIFEST_PATH = 'scripts/red-drill.json';
/** Vitest's own entry, run under this Node: no shell, so no quoting of arguments. */
const VITEST = path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const RED = 1;
const GREEN = 0;
/** A vitest run's output with its stack traces; the default 1 MiB truncates it. */
const OUTPUT_BUFFER_MEBIBYTES = 64;
const OUTPUT_BUFFER_BYTES = OUTPUT_BUFFER_MEBIBYTES * BYTES_PER_MEBIBYTE;
/** How long one plant’s tests may take: ten minutes. A defect that makes a loop endless would hold up the rest. */
const PLANT_RUN_LIMIT_MS = 600_000;
/** What Node calls a process it ended because its time was up. */
const TIMED_OUT = 'ETIMEDOUT';

interface Outcome {
  readonly plant: Plant;
  /** The tests went red with the defect in place, and green again once it was gone. */
  readonly red: boolean;
  readonly summary: string;
}

/** One Vitest run over one or many plants' test files; no report when Vitest wrote none. */
interface Batch {
  readonly status: number | null;
  readonly report: TestReport | undefined;
}

interface Finished {
  readonly status: number | null;
  readonly output: string;
}

/** How both programs are started: in the repository, with room for their output. */
const SPAWN_OPTIONS = {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: OUTPUT_BUFFER_BYTES,
} as const;

function finished(result: SpawnSyncReturns<string>): Finished {
  const error: NodeJS.ErrnoException | undefined = result.error;
  if (error !== undefined && error.code !== TIMED_OUT) {
    throw error;
  }
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

function runGit(args: readonly string[]): Finished {
  return finished(spawnSync('git', args, SPAWN_OPTIONS));
}

function runNode(args: readonly string[], timeout?: number): Finished {
  return finished(spawnSync(process.execPath, args, { ...SPAWN_OPTIONS, timeout }));
}

function refuseIfDirty(file: string): void {
  const tracked = runGit(['ls-files', '--error-unmatch', '--', file]);
  if (tracked.status !== GREEN) {
    throw new Error(`${file} must be tracked before a drill can modify it`);
  }
  const status = runGit(['status', '--porcelain', '--', file]);
  if (status.status !== GREEN || status.output.trim() !== '') {
    throw new Error(`${file} has uncommitted changes; commit or stash them before a drill`);
  }
}

function restore(file: string, source: string, planted: string): void {
  if (readFileSync(file, 'utf8') !== planted) {
    throw new Error(`${file} changed during the drill; preserving the newer content for review`);
  }
  writeFileSync(file, source);
  if (readFileSync(file, 'utf8') !== source) {
    throw new Error(`could not restore the original bytes of ${file}`);
  }
}

function vitest(
  project: string,
  files: readonly string[],
  reportFile: string,
  timeout?: number,
): Batch {
  const result = runNode(
    [
      VITEST,
      'run',
      '--project',
      project,
      ...files,
      '--reporter=json',
      `--outputFile=${reportFile}`,
    ],
    timeout,
  );
  writeFileSync(reportFile.replace(/\.json$/u, '.log'), result.output);
  try {
    return { status: result.status, report: readTestReport(reportFile) };
  } catch {
    return { status: result.status, report: undefined };
  }
}

/** One run per project over the test files of every plant given. */
function batches(plants: readonly Plant[], evidence: string, phase: string): Map<string, Batch> {
  const files = new Map<string, Set<string>>();
  for (const plant of plants) {
    const set = files.get(plant.project) ?? new Set<string>();
    for (const test of plant.tests) {
      set.add(test);
    }
    files.set(plant.project, set);
  }
  return new Map(
    [...files].map(([project, set]) => [
      project,
      vitest(project, [...set], path.join(evidence, `${phase}-${project}.json`)),
    ]),
  );
}

/**
 * The plant's own files passed in the batch. A failing exit with every suite
 * passed is an error no test owns (an unhandled rejection, a crashed worker),
 * so it counts against every plant in the batch.
 */
function passedIn(batch: Batch | undefined, plant: Plant): boolean {
  if (batch?.report === undefined) {
    return false;
  }
  const unowned =
    batch.status !== GREEN && batch.report.testResults.every((suite) => suite.status === 'passed');
  const own = reportFor(batch.report, plant.tests);
  return !unowned && passingRun(own.status, own.report, plant);
}

function drill(
  plant: Plant,
  evidence: string,
  record: boolean,
  baseline: Batch | undefined,
): Outcome {
  const file = realpathSync(path.join(ROOT, plant.file));
  const relative = path.relative(realpathSync(ROOT), file);
  if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`${plant.file} resolves outside the repository`);
  }
  refuseIfDirty(relative);
  const source = readFileSync(file, 'utf8');
  if (source.split(plant.find).length !== 2) {
    throw new Error(`${plant.file} no longer contains the fragment for "${plant.label}"`);
  }
  if (!record && plant.expectedFailure === undefined) {
    throw new Error(`No expected assertion is recorded for "${plant.label}"`);
  }
  mkdirSync(evidence, { recursive: true });
  if (!passedIn(baseline, plant)) {
    return {
      plant,
      red: false,
      summary: `baseline failed or tests were not discovered; ${evidence}`,
    };
  }
  const planted = plantedSource(source, plant);
  writeFileSync(file, planted);
  let result: Batch;
  try {
    result = vitest(
      plant.project,
      plant.tests,
      path.join(evidence, 'mutated.json'),
      PLANT_RUN_LIMIT_MS,
    );
  } finally {
    restore(file, source, planted);
  }
  const { report } = result;
  if (report === undefined) {
    return {
      plant,
      red: false,
      summary: `the mutated run ended without a report, or ran out of time; ${evidence}`,
    };
  }
  const red = !record && expectedFailureObserved(result.status, report, plant);
  const failures = report.testResults
    .flatMap((suite) => suite.assertionResults)
    .filter((assertion) => assertion.status === 'failed')
    .map((assertion) => ({ test: assertion.fullName, messages: assertion.failureMessages }));
  writeFileSync(
    path.join(evidence, 'outcome.json'),
    JSON.stringify(
      {
        label: plant.label,
        gap: plant.gap,
        red,
        failures,
        baselineExit: baseline?.status,
        mutatedExit: result.status,
      },
      null,
      2,
    ),
  );
  return {
    plant,
    red,
    summary: `${String(report.numFailedTests)} failed assertions; ${evidence}`,
  };
}

/** The plants a change since `base` can affect (plantsAffected), by git and Vitest's module graph. */
function changedPlants(plants: Plant[], base: string, evidence: string): Plant[] {
  const diff = runGit(['diff', '--name-only', base, 'HEAD']);
  if (diff.status !== GREEN) {
    throw new Error(`git cannot compare ${base} with HEAD`);
  }
  const files = new Set(
    diff.output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  );
  const shown = runGit(['show', `${base}:${MANIFEST_PATH}`]);
  let previous: Set<string> | undefined;
  try {
    previous =
      shown.status === GREEN
        ? new Set(parsePlants(shown.output).map((plant) => JSON.stringify(plant)))
        : undefined;
  } catch {
    previous = undefined;
  }
  const tests = new Set<string>();
  for (const project of new Set(plants.map((plant) => plant.project))) {
    const listFile = path.join(evidence, `changed-${project}.json`);
    const listed = runNode([
      VITEST,
      'list',
      '--project',
      project,
      '--changed',
      base,
      '--filesOnly',
      `--json=${listFile}`,
    ]);
    if (listed.status !== GREEN) {
      throw new Error(`vitest could not list the tests in ${project} that ${base} affects`);
    }
    for (const listedFile of readListedFiles(listFile)) {
      tests.add(`${project}:${path.relative(ROOT, listedFile).replaceAll('\\', '/')}`);
    }
  }
  return plantsAffected(plants, { files, tests, previous });
}

function main(): number {
  const { values } = parseArgs({
    options: {
      changed: { type: 'string' },
      gap: { type: 'string' },
      list: { type: 'boolean', default: false },
      record: { type: 'boolean', default: false },
      shard: { type: 'string' },
    },
  });
  const temp = path.join(ROOT, 'temp');
  mkdirSync(temp, { recursive: true });
  const evidence = mkdtempSync(path.join(temp, 'red-drill-'));
  const matching = loadPlants(MANIFEST).filter(
    (plant) => values.gap === undefined || plant.gap === values.gap,
  );
  const all = values.shard === undefined ? matching : plantsInShard(matching, values.shard);
  const plants = values.changed === undefined ? all : changedPlants(all, values.changed, evidence);
  if (values.changed !== undefined) {
    console.info(
      `${String(plants.length)} of ${String(all.length)} plants affected since ${values.changed}`,
    );
    if (plants.length === 0) {
      return GREEN;
    }
  }
  if (plants.length === 0) {
    console.error('No plant matches');
    return RED;
  }
  if (values.list) {
    for (const plant of plants) {
      console.info(`gap ${plant.gap}\t${plant.file}\t${plant.label}`);
    }
    return GREEN;
  }
  console.info(`Evidence: ${evidence}`);
  const baseline = batches(plants, evidence, 'baseline');
  let outcomes: Outcome[] = [];
  for (const [index, plant] of plants.entries()) {
    process.stdout.write(`gap ${plant.gap}: ${plant.label} … `);
    const outcome = drill(
      plant,
      path.join(evidence, String(index)),
      values.record,
      baseline.get(plant.project),
    );
    outcomes.push(outcome);
    console.info(`${outcome.red ? 'RED' : 'NOT VERIFIED'} (${outcome.summary})`);
  }
  const restored = batches(
    outcomes.filter((outcome) => outcome.red).map((outcome) => outcome.plant),
    evidence,
    'restored',
  );
  outcomes = outcomes.map((outcome) =>
    !outcome.red || passedIn(restored.get(outcome.plant.project), outcome.plant)
      ? outcome
      : {
          ...outcome,
          red: false,
          summary: `its tests did not pass again after the restore; ${evidence}`,
        },
  );
  const green = outcomes.filter((outcome) => !outcome.red);
  console.info(
    `\n${String(outcomes.length - green.length)} of ${String(outcomes.length)} plants verified green → intended red → green.`,
  );
  for (const outcome of green) {
    console.info(
      `NOT VERIFIED: gap ${outcome.plant.gap}, ${outcome.plant.label} (${outcome.summary})`,
    );
  }
  return green.length === 0 ? GREEN : RED;
}

process.exitCode = main();
