// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CABLE_TYPE_LABELS,
  type CableType,
  DROP_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
  TEST_RESULT_LABELS,
} from './cable.ts';
import { type CsvCell, csvFile } from './csv.ts';
import { nodeNamesOf } from './labels.ts';
import { walkRooms } from './tree.ts';
import type { CableDrop, DropOrigin } from './schemas/cable-drop.ts';
import type { PropertyTree } from './schemas/responses.ts';

// Planned cable ID export out to cable testers and run reconciliation back in.
// Uses the shared formula-safe UTF-8 BOM CSV writer in shared/csv.ts. Test
// limits name the standard only where a cable type has one (twisted-pair and
// optical fiber); blank for coax, speaker, or other types.

export const TESTER_EXPORT_FORMATS = ['linkware', 'linklive', 'generic'] as const;
export type TesterExportFormat = (typeof TESTER_EXPORT_FORMATS)[number];

export interface TesterExportProfile {
  readonly id: TesterExportFormat;
  readonly label: string;
  readonly hint: string;
  readonly headers: readonly string[];
}

export const TESTER_EXPORT_PROFILES: Readonly<Record<TesterExportFormat, TesterExportProfile>> = {
  linkware: {
    id: 'linkware',
    label: 'Fluke LinkWare PC / Live (CSV)',
    hint: 'Import into a LinkWare project via Cable IDs → Import from CSV before pushing to the tester.',
    headers: [
      'Cable ID',
      'Cable Type',
      'Test Limit',
      'Label',
      'Room',
      'From',
      'To',
      'Planned Length',
      'Status',
    ],
  },
  linklive: {
    id: 'linklive',
    label: 'NetAlly Link-Live (CSV)',
    hint: 'Use as a cable ID target list when loading LinkIQ or LinkRunner jobs.',
    headers: [
      'Cable ID',
      'Name',
      'Location',
      'Media',
      'Termination',
      'Near End',
      'Far End',
      'Planned Length',
      'Status',
    ],
  },
  generic: {
    id: 'generic',
    label: 'Generic Cable ID list (CSV)',
    hint: 'Works with any certifier, verifier, or spreadsheet check-off sheet.',
    headers: [
      'Cable ID',
      'Label',
      'Room',
      'Cable Type',
      'Termination',
      'From',
      'To',
      'Planned Length',
      'Last Test',
      'Status',
    ],
  },
};

const TEST_LIMITS: Readonly<Partial<Record<CableType, string>>> = {
  cat5e: 'TIA Cat 5e Perm. Link',
  cat6: 'TIA Cat 6 Perm. Link',
  cat6a: 'TIA Cat 6A Perm. Link',
  cat7: 'ISO Class F',
  fiber_om3: 'TIA OM3 Multimode Fiber',
  fiber_om4: 'TIA OM4 Multimode Fiber',
  fiber_os2: 'TIA OS2 Single-mode Fiber',
};

const MAX_SLUG_LENGTH = 60;

export type TesterExportScope = 'untested' | 'all';

export interface TesterExportRun {
  readonly id: string;
  readonly cableId: string;
  readonly label: string;
  readonly roomName: string;
  readonly cableTypeLabel: string;
  readonly testLimit: string;
  readonly terminationLabel: string;
  readonly fromText: string;
  readonly toText: string;
  readonly plannedLength: string;
  readonly lastTest: string;
  readonly statusLabel: string;
}

export interface UntestedRunRef {
  readonly id: string;
  readonly cableId: string;
  readonly label: string;
  readonly roomName: string;
}

export interface TesterReconciliation {
  /** Total runs in this property that have a cable ID. */
  readonly totalRuns: number;
  /** Distinct property runs referenced by a matched or already-recorded row in this file. */
  readonly matchedInFile: number;
  /** Runs in this property that lack a cable ID and therefore cannot be reconciled by ID. */
  readonly withoutCableId: number;
  /** Runs with a cable ID that still have no recorded verdict after applying this file. */
  readonly stillUntested: UntestedRunRef[];
}

function compareCableIds(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function endpointText(
  origin: DropOrigin | null,
  freeText: string,
  names: ReadonlyMap<string, string>,
): string {
  if (origin !== null) {
    const name = names.get(origin.id) ?? 'Unknown node';
    return origin.port === null ? name : `${name} port ${String(origin.port)}`;
  }
  return freeText.trim();
}

function needsTest(drop: CableDrop): boolean {
  return drop.testResult === '' || drop.testResult === 'fail';
}

/** Collect property cable runs ready to send out to a tester, sorted naturally by cable ID. */
export function collectTesterRuns(
  property: PropertyTree,
  scope: TesterExportScope,
): { readonly runs: readonly TesterExportRun[]; readonly totalWithId: number } {
  const names = nodeNamesOf(property);
  const all: TesterExportRun[] = [];
  let totalWithId = 0;
  walkRooms(property.rooms, property.property.id, (branch, context) => {
    const roomName = context.path.join(' › ');
    for (const drop of branch.drops) {
      const cableId = drop.cableId.trim();
      if (cableId === '') {
        continue;
      }
      totalWithId += 1;
      if (scope === 'untested' && !needsTest(drop)) {
        continue;
      }
      all.push({
        id: drop.id,
        cableId,
        label: drop.label,
        roomName,
        cableTypeLabel: CABLE_TYPE_LABELS[drop.cableType],
        testLimit: TEST_LIMITS[drop.cableType] ?? '',
        terminationLabel: TERMINATION_TYPE_LABELS[drop.terminationType],
        fromText: endpointText(drop.fromNode, drop.fromLocationText, names),
        toText: endpointText(drop.toNode, '', names),
        plannedLength:
          drop.lengthValue === null ? '' : `${String(drop.lengthValue)} ${drop.lengthUnit}`,
        lastTest: drop.testResult === '' ? 'Untested' : TEST_RESULT_LABELS[drop.testResult],
        statusLabel: DROP_STATUS_LABELS[drop.status],
      });
    }
  });
  all.sort((a, b) => compareCableIds(a.cableId, b.cableId) || a.label.localeCompare(b.label));
  return { runs: all, totalWithId };
}

function formatRunRow(format: TesterExportFormat, run: TesterExportRun): readonly CsvCell[] {
  switch (format) {
    case 'linkware': {
      return [
        run.cableId,
        run.cableTypeLabel,
        run.testLimit,
        run.label,
        run.roomName,
        run.fromText,
        run.toText,
        run.plannedLength,
        run.statusLabel,
      ];
    }
    case 'linklive': {
      return [
        run.cableId,
        run.label,
        run.roomName,
        run.cableTypeLabel,
        run.terminationLabel,
        run.fromText,
        run.toText,
        run.plannedLength,
        run.statusLabel,
      ];
    }
    case 'generic': {
      return [
        run.cableId,
        run.label,
        run.roomName,
        run.cableTypeLabel,
        run.terminationLabel,
        run.fromText,
        run.toText,
        run.plannedLength,
        run.lastTest,
        run.statusLabel,
      ];
    }
  }
}

/** Build a UTF-8 BOM, formula-safe CSV of planned cable IDs for a tester. */
export function buildTesterExportCsv(
  property: PropertyTree,
  format: TesterExportFormat,
  scope: TesterExportScope,
): { readonly csv: string; readonly count: number; readonly totalWithId: number } {
  const profile = TESTER_EXPORT_PROFILES[format];
  const { runs, totalWithId } = collectTesterRuns(property, scope);
  return {
    csv: csvFile(
      profile.headers,
      runs.map((run) => formatRunRow(format, run)),
    ),
    count: runs.length,
    totalWithId,
  };
}

/** Safe download filename: `<slug>-<format>-cable-ids.csv`. */
export function testerExportFileName(propertyName: string, format: TesterExportFormat): string {
  const slug = propertyName
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-|-$/gu, '')
    .slice(0, MAX_SLUG_LENGTH);
  return `${slug === '' ? 'property' : slug}-${format}-cable-ids.csv`;
}

/**
 * Reconcile a tester results file against every cable run of a property: count
 * runs with cable IDs, how many distinct runs the file covered (newly recorded
 * or already recorded), how many lack a cable ID, and which runs still have no
 * test result after applying the file.
 */
export function reconcileTesterRuns(
  property: PropertyTree,
  existingReadingDropIds: ReadonlySet<string>,
  fileMatchedDropIds: ReadonlySet<string>,
): TesterReconciliation {
  let totalRuns = 0;
  let matchedInFile = 0;
  let withoutCableId = 0;
  const stillUntested: UntestedRunRef[] = [];

  walkRooms(property.rooms, property.property.id, (branch, context) => {
    const roomName = context.path.join(' › ');
    for (const drop of branch.drops) {
      const cableId = drop.cableId.trim();
      if (cableId === '') {
        withoutCableId += 1;
        continue;
      }
      totalRuns += 1;
      const inFile = fileMatchedDropIds.has(drop.id);
      if (inFile) {
        matchedInFile += 1;
      }
      const alreadyTested = existingReadingDropIds.has(drop.id) || drop.testResult !== '';
      if (!inFile && !alreadyTested) {
        stillUntested.push({ id: drop.id, cableId, label: drop.label, roomName });
      }
    }
  });

  stillUntested.sort(
    (a, b) => compareCableIds(a.cableId, b.cableId) || a.label.localeCompare(b.label),
  );
  return { totalRuns, matchedInFile, withoutCableId, stillUntested };
}
