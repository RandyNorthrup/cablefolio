// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import * as z from 'zod/mini';

// The shape of scripts/red-drill.json: one planted defect per row, read by
// the drill (scripts/red-drill.ts) and checked by its test so a refactor
// that moves a fragment is caught long before a drill runs.

const VITEST_PROJECTS = [
  'client',
  'node',
  'worker',
  'worker-mail',
  'worker-maps',
  'site-worker',
] as const;

const plantSchema = z.object({
  /** The market-report gap the plant certifies. */
  gap: z.string().check(z.minLength(1)),
  label: z.string().check(z.minLength(1)),
  /** Repository-relative path of the file that gets the defect. */
  file: z.string().check(z.minLength(1)),
  /** An exact fragment of that file, replaced with `replace` for the drill. */
  find: z.string().check(z.minLength(1)),
  replace: z.string(),
  project: z.enum(VITEST_PROJECTS),
  /** The test files that should go red, run alone. */
  tests: z.array(z.string().check(z.minLength(1))).check(z.minLength(1)),
  /** The exact assertion and diagnostic the mutation is intended to break. */
  expectedFailure: z.optional(
    z.object({
      file: z.string().check(z.minLength(1)),
      test: z.string().check(z.minLength(1)),
      diagnostic: z.string().check(z.minLength(1)),
    }),
  ),
});
export type Plant = z.infer<typeof plantSchema>;

/**
 * The file with the plant's defect in it. The replacement is written as it
 * stands: a string given to `String.prototype.replace` would read $`, $&, $',
 * and $1 in it as patterns, so a plant whose code holds a template literal
 * ending in `$` (a regular expression's anchor) would plant something else.
 */
export function plantedSource(source: string, plant: Pick<Plant, 'find' | 'replace'>): string {
  return source.replace(plant.find, () => plant.replace);
}

/**
 * Files whose change can alter every plant's outcome: the drill itself, and
 * the lockfile, since a toolchain update can quietly break plants (Vitest 5
 * left eight naming tests that no longer existed, 2026-11-11). Vitest's own
 * forceRerunTriggers already widen `--changed` to every test for package.json
 * and its config.
 */
const EVERY_PLANT_TRIGGERS = new Set([
  'scripts/red-drill.ts',
  'scripts/red-drill-plants.ts',
  'package-lock.json',
]);

export interface Change {
  /** Repository-relative paths changed since the base commit. */
  readonly files: ReadonlySet<string>;
  /** `project:path` of each test file Vitest reports as affected by those changes. */
  readonly tests: ReadonlySet<string>;
  /** Each plant at the base commit, as JSON; undefined when the base has no manifest. */
  readonly previous: ReadonlySet<string> | undefined;
}

/**
 * The plants a change can affect: those whose file, tests, or manifest entry
 * changed, or whose tests import something that changed. A drill of only these
 * on each push keeps the full drill's guarantee for everything else, which
 * still runs before each release.
 */
export function plantsAffected(plants: readonly Plant[], change: Change): Plant[] {
  const { previous } = change;
  if (previous === undefined || [...change.files].some((file) => EVERY_PLANT_TRIGGERS.has(file))) {
    return [...plants];
  }
  return plants.filter(
    (plant) =>
      change.files.has(plant.file) ||
      !previous.has(JSON.stringify(plant)) ||
      plant.tests.some((test) => change.tests.has(`${plant.project}:${test}`)),
  );
}

/** One share of the plants, as `--shard 2/6` writes it. */
const SHARD = /^(?<place>[1-9]\d*)\/(?<count>[1-9]\d*)$/u;

/**
 * One share of the plants, dealt out like cards, so that neighbors in the
 * manifest, which tend to run the same slow tests, land in different shares.
 */
export function plantsInShard(plants: readonly Plant[], shard: string): Plant[] {
  const [, place = '', count = ''] = SHARD.exec(shard) ?? [];
  if (place === '' || Number(place) > Number(count)) {
    throw new Error(`--shard takes a share and the number of shares, like 2/6, not ${shard}`);
  }
  return plants.filter((_plant, index) => index % Number(count) === Number(place) - 1);
}

const plantsSchema = z.array(plantSchema).check(z.minLength(1));

export function parsePlants(manifest: string): Plant[] {
  return z.parse(plantsSchema, JSON.parse(manifest));
}

export function loadPlants(manifestPath: string): Plant[] {
  return parsePlants(readFileSync(manifestPath, 'utf8'));
}

const listedSchema = z.array(z.object({ file: z.string() }));

/** The test files `vitest list --filesOnly --json=<file>` wrote. */
export function readListedFiles(file: string): string[] {
  return z.parse(listedSchema, JSON.parse(readFileSync(file, 'utf8'))).map((entry) => entry.file);
}

const assertionSchema = z.object({
  fullName: z.string(),
  status: z.string(),
  failureMessages: z.array(z.string()),
});
const testReportSchema = z.object({
  success: z.boolean(),
  numTotalTests: z.number(),
  numPassedTests: z.number(),
  numFailedTests: z.number(),
  testResults: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      message: z.string(),
      assertionResults: z.array(assertionSchema),
    }),
  ),
});
export type TestReport = z.infer<typeof testReportSchema>;

/** Validate Vitest's structured report; missing or malformed evidence fails closed. */
export function readTestReport(file: string): TestReport {
  return z.parse(testReportSchema, JSON.parse(readFileSync(file, 'utf8')));
}

function covers(suite: { name: string }, file: string): boolean {
  return suite.name.replaceAll('\\', '/').endsWith(`/${file}`);
}

/**
 * The part of a batch run that covers one plant's test files, read as if they
 * had run alone: one baseline and one restored run per project serve every
 * plant, instead of two Vitest starts per plant, and a failure elsewhere in
 * the batch does not count against a plant whose files all passed.
 */
export function reportFor(
  report: TestReport,
  files: readonly string[],
): { status: number; report: TestReport } {
  const suites = report.testResults.filter((suite) => files.some((file) => covers(suite, file)));
  const assertions = suites.flatMap((suite) => suite.assertionResults);
  const failed = assertions.filter((assertion) => assertion.status === 'failed').length;
  const passed = assertions.filter((assertion) => assertion.status === 'passed').length;
  const success = failed === 0 && suites.every((suite) => suite.status === 'passed');
  return {
    status: success ? 0 : 1,
    report: {
      success,
      numTotalTests: assertions.length,
      numPassedTests: passed,
      numFailedTests: failed,
      testResults: suites,
    },
  };
}

/** Test discovery and startup must succeed in every file the plant names. */
function discovered(report: TestReport, plant: Plant): boolean {
  return (
    report.numTotalTests > 0 &&
    plant.tests.every((file) =>
      report.testResults.some(
        (suite) => covers(suite, file) && suite.message === '' && suite.assertionResults.length > 0,
      ),
    )
  );
}

/** Baseline and restoration must execute the selected tests successfully. */
export function passingRun(status: number | null, report: TestReport, plant: Plant): boolean {
  const expected = plant.expectedFailure;
  return (
    status === 0 &&
    report.success &&
    report.numPassedTests > 0 &&
    report.numFailedTests === 0 &&
    discovered(report, plant) &&
    report.testResults.every((suite) => suite.status === 'passed') &&
    (expected === undefined ||
      report.testResults.some(
        (suite) =>
          covers(suite, expected.file) &&
          suite.assertionResults.some(
            (assertion) => assertion.fullName === expected.test && assertion.status === 'passed',
          ),
      ))
  );
}

/** The escape character that opens an ANSI color sequence (ESC [ … m). */
const ESCAPE_CODE_POINT = 0x1b;
/** ANSI color sequences, which a matcher writes into its message when the terminal is colored. */
const COLOUR_SEQUENCE = new RegExp(
  String.raw`${String.fromCodePoint(ESCAPE_CODE_POINT)}\[[0-9;]*m`,
  'gu',
);

/**
 * A failure message as the manifest quotes it: a matcher such as jest-dom's
 * colors its message when the runner's terminal supports color, so the same
 * assertion reads differently between a shell and CI. The comparison is on
 * the words alone.
 */
function withoutColour(message: string): string {
  return message.replaceAll(COLOUR_SEQUENCE, '');
}

/** Only the named failed assertion counts; an arbitrary process failure does not. */
export function expectedFailureObserved(
  status: number | null,
  report: TestReport,
  plant: Plant,
): boolean {
  const expected = plant.expectedFailure;
  return (
    status === 1 &&
    !report.success &&
    report.numFailedTests > 0 &&
    discovered(report, plant) &&
    expected !== undefined &&
    report.testResults.some(
      (suite) =>
        covers(suite, expected.file) &&
        suite.assertionResults.some(
          (assertion) =>
            assertion.status === 'failed' &&
            assertion.fullName === expected.test &&
            assertion.failureMessages.some((message) =>
              withoutColour(message).includes(expected.diagnostic),
            ),
        ),
    )
  );
}
