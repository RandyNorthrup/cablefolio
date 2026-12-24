// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  expectedFailureObserved,
  loadPlants,
  passingRun,
  type Plant,
  plantedSource,
  plantsAffected,
  plantsInShard,
  reportFor,
  type TestReport,
} from './red-drill-plants.ts';

// The drill itself is slow (a test run per plant) and runs as its own CI
// job. This test is the fast half: every plant still points at a fragment
// that exists in its file and at tests that exist, so a refactor that moves
// a line is caught by `npm test` rather than by a drill that can no longer
// plant anything.

const ROOT = path.resolve(import.meta.dirname, '..');
const MANIFEST = path.join(ROOT, 'scripts', 'red-drill.json');

const PROOF_PLANT: Plant = {
  gap: 'proof',
  label: 'rejects the broken sum',
  file: 'shared/sum.ts',
  find: 'a + b',
  replace: 'a - b',
  project: 'node',
  tests: ['shared/sum.test.ts'],
  expectedFailure: {
    file: 'shared/sum.test.ts',
    test: 'sum adds two numbers',
    diagnostic: 'AssertionError: expected -1 to be 3',
  },
};

function proofReport(failed: boolean): TestReport {
  return {
    success: !failed,
    numTotalTests: 1,
    numPassedTests: failed ? 0 : 1,
    numFailedTests: failed ? 1 : 0,
    testResults: [
      {
        name: '/workspace/shared/sum.test.ts',
        status: failed ? 'failed' : 'passed',
        message: '',
        assertionResults: [
          {
            fullName: 'sum adds two numbers',
            status: failed ? 'failed' : 'passed',
            failureMessages: failed ? ['AssertionError: expected -1 to be 3'] : [],
          },
        ],
      },
    ],
  };
}

describe('red-drill evidence', () => {
  it('requires actual passing tests before and after a mutation', () => {
    expect(passingRun(0, proofReport(false), PROOF_PLANT)).toBe(true);
    expect(passingRun(1, proofReport(false), PROOF_PLANT)).toBe(false);
    expect(passingRun(null, proofReport(false), PROOF_PLANT)).toBe(false);
    expect(passingRun(0, proofReport(true), PROOF_PLANT)).toBe(false);
    expect(
      passingRun(0, { ...proofReport(false), numTotalTests: 0, numPassedTests: 0 }, PROOF_PLANT),
    ).toBe(false);
    expect(passingRun(0, { ...proofReport(false), testResults: [] }, PROOF_PLANT)).toBe(false);
    expect(
      passingRun(0, proofReport(false), {
        ...PROOF_PLANT,
        expectedFailure: {
          file: 'shared/sum.test.ts',
          test: 'a skipped assertion',
          diagnostic: 'AssertionError',
        },
      }),
    ).toBe(false);
  });

  it('reads a diagnostic through the color a matcher writes into it', () => {
    const escape = String.fromCodePoint(0x1b);
    const coloured = proofReport(true);
    const [suite] = coloured.testResults;
    const [assertion] = suite?.assertionResults ?? [];
    if (suite === undefined || assertion === undefined) {
      throw new Error('the proof report has one suite with one assertion');
    }
    assertion.failureMessages = [
      `AssertionError: ${escape}[31mexpected${escape}[39m -1 ${escape}[2mto be${escape}[22m 3`,
    ];
    expect(expectedFailureObserved(1, coloured, PROOF_PLANT)).toBe(true);
  });

  it('accepts only the named assertion and diagnostic with a failing exit', () => {
    expect(expectedFailureObserved(1, proofReport(true), PROOF_PLANT)).toBe(true);
    expect(expectedFailureObserved(0, proofReport(true), PROOF_PLANT)).toBe(false);
    expect(expectedFailureObserved(null, proofReport(true), PROOF_PLANT)).toBe(false);
    expect(expectedFailureObserved(2, proofReport(true), PROOF_PLANT)).toBe(false);
    expect(expectedFailureObserved(1, proofReport(false), PROOF_PLANT)).toBe(false);
    expect(
      expectedFailureObserved(1, proofReport(true), {
        ...PROOF_PLANT,
        expectedFailure: {
          file: 'shared/sum.test.ts',
          test: 'some other assertion',
          diagnostic: 'AssertionError',
        },
      }),
    ).toBe(false);
    expect(
      expectedFailureObserved(1, proofReport(true), {
        ...PROOF_PLANT,
        expectedFailure: {
          file: 'shared/sum.test.ts',
          test: 'sum adds two numbers',
          diagnostic: 'Cannot find module',
        },
      }),
    ).toBe(false);
  });

  it('plants the replacement as written, with no replacement patterns read in it', () => {
    // `$\`` inserts what comes before the match and `$&` the match itself.
    const source = 'route(`^/api/mcp$`);\n';
    const plant = { find: '`^/api/mcp$`', replace: "`^/api/mcp/never$` $& $' $1" };
    expect(plantedSource(source, plant)).toBe("route(`^/api/mcp/never$` $& $' $1);\n");
  });

  it('reads one plant out of a batch run, untouched by another file failing', () => {
    const batch = proofReport(false);
    const other = {
      name: '/workspace/shared/other.test.ts',
      status: 'failed',
      message: '',
      assertionResults: [{ fullName: 'other breaks', status: 'failed', failureMessages: ['x'] }],
    };
    batch.testResults.push(other);
    const own = reportFor({ ...batch, success: false, numFailedTests: 1 }, PROOF_PLANT.tests);
    expect(own).toEqual({ status: 0, report: proofReport(false) });
    expect(passingRun(own.status, own.report, PROOF_PLANT)).toBe(true);
    const failing = reportFor(proofReport(true), PROOF_PLANT.tests);
    expect(failing.status).toBe(1);
    expect(passingRun(failing.status, failing.report, PROOF_PLANT)).toBe(false);
    const absent = reportFor(proofReport(false), ['shared/missing.test.ts']);
    expect(passingRun(absent.status, absent.report, PROOF_PLANT)).toBe(false);
  });

  it('drills only the plants a change can affect, and every plant when the drill or lockfile changes', () => {
    const other: Plant = {
      ...PROOF_PLANT,
      label: 'rejects the broken product',
      file: 'shared/product.ts',
      tests: ['shared/product.test.ts'],
    };
    const plants = [PROOF_PLANT, other];
    const previous = new Set(plants.map((plant) => JSON.stringify(plant)));
    const none = { files: new Set<string>(), tests: new Set<string>(), previous };
    expect(plantsAffected(plants, none)).toEqual([]);
    expect(plantsAffected(plants, { ...none, files: new Set(['shared/sum.ts']) })).toEqual([
      PROOF_PLANT,
    ]);
    expect(
      plantsAffected(plants, { ...none, tests: new Set(['node:shared/product.test.ts']) }),
    ).toEqual([other]);
    expect(
      plantsAffected(plants, { ...none, tests: new Set(['client:shared/product.test.ts']) }),
    ).toEqual([]);
    const edited = { ...other, replace: 'a / b' };
    expect(plantsAffected([PROOF_PLANT, edited], none)).toEqual([edited]);
    for (const trigger of ['scripts/red-drill.ts', 'package-lock.json']) {
      expect(plantsAffected(plants, { ...none, files: new Set([trigger]) })).toEqual(plants);
    }
    expect(plantsAffected(plants, { ...none, previous: undefined })).toEqual(plants);
  });

  it('deals every plant into exactly one share, and refuses a share that is not there', () => {
    const plants = ['a', 'b', 'c', 'd', 'e'].map((label) => ({ ...PROOF_PLANT, label }));
    const shares = ['1/3', '2/3', '3/3'].map((shard) =>
      plantsInShard(plants, shard).map((plant) => plant.label),
    );
    expect(shares).toEqual([['a', 'd'], ['b', 'e'], ['c']]);
    for (const shard of ['4/3', '0/3', '3', '1/0', '']) {
      expect(() => plantsInShard(plants, shard)).toThrow('--shard takes');
    }
  });

  it('rejects startup failures, missing test files, empty runs, and absent expectations', () => {
    const report = proofReport(true);
    const suite = report.testResults[0];
    if (suite === undefined) {
      throw new Error('The fixture must contain one suite');
    }
    const startup = { ...report, testResults: [{ ...suite, message: 'Cannot find module' }] };
    expect(expectedFailureObserved(1, startup, PROOF_PLANT)).toBe(false);
    expect(expectedFailureObserved(1, { ...report, testResults: [] }, PROOF_PLANT)).toBe(false);
    expect(expectedFailureObserved(1, { ...report, numTotalTests: 0 }, PROOF_PLANT)).toBe(false);
    expect(
      expectedFailureObserved(1, report, { ...PROOF_PLANT, tests: ['shared/missing.test.ts'] }),
    ).toBe(false);
    const { expectedFailure: _expected, ...withoutExpectation } = PROOF_PLANT;
    expect(expectedFailureObserved(1, report, withoutExpectation)).toBe(false);
  });
});

describe('red-drill manifest', () => {
  const plants = loadPlants(MANIFEST);

  it('names an intended assertion in one of the declared test files for every plant', () => {
    for (const plant of plants) {
      expect(plant.expectedFailure).toBeDefined();
      expect(plant.tests).toContain(plant.expectedFailure?.file);
    }
  });

  it('names a fragment that exists in its file, exactly once, for every plant', () => {
    for (const plant of plants) {
      const source = readFileSync(path.join(ROOT, plant.file), 'utf8');
      const occurrences = source.split(plant.find).length - 1;
      expect({ plant: plant.label, occurrences }).toEqual({ plant: plant.label, occurrences: 1 });
    }
  });

  it('plants a defect that changes the file, and tests that exist', () => {
    for (const plant of plants) {
      expect(plant.replace).not.toBe(plant.find);
      const source = readFileSync(path.join(ROOT, plant.file), 'utf8');
      expect({
        plant: plant.label,
        planted: plantedSource(source, plant).includes(plant.replace),
      }).toEqual({
        plant: plant.label,
        planted: true,
      });
      for (const test of plant.tests) {
        expect({ test, exists: existsSync(path.join(ROOT, test)) }).toEqual({ test, exists: true });
      }
    }
  });

  it('carries a plant for every gap the milestone lists', () => {
    const gaps = new Set(plants.flatMap((plant) => plant.gap.split('/')));
    for (let gap = 1; gap <= 24; gap += 1) {
      expect({ gap, covered: gaps.has(String(gap)) }).toEqual({ gap, covered: true });
    }
  });

  it('refuses a manifest with a plant that names an unknown test project or no tests', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'red-drill-'));
    const manifest = path.join(dir, 'plants.json');
    const plant = { ...plants[0], project: 'browser' };
    writeFileSync(manifest, JSON.stringify([plant]));
    expect(() => loadPlants(manifest)).toThrow();
    writeFileSync(manifest, JSON.stringify([{ ...plants[0], tests: [] }]));
    expect(() => loadPlants(manifest)).toThrow();
    writeFileSync(manifest, JSON.stringify([plants[0]]));
    expect(loadPlants(manifest)).toHaveLength(1);
  });
});
