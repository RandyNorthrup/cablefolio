// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  IMPORT_BATCH_MAX_ROWS,
  IMPORT_CHUNK_ROWS,
  IMPORT_REF_MAX_LENGTH,
} from '../../shared/constants.ts';
import { foldHeader } from '../../shared/import-origin.ts';
import { localTodayIso } from '../../shared/item-swap.ts';
import {
  type BatchSource,
  type ImportRowKind,
  type MigrationOutcome,
  type migrationRowSchema,
} from '../../shared/schemas/import-batch.ts';
import { type ByteSource, openZip, ZipError, type ZipRefusal } from '../../shared/zip.ts';
import { cellOf, decodeText } from './csv.ts';
import { type Loose } from './loose-json.ts';
import type { PasswordFile } from './passwords.ts';

// A migration as the browser sends it: the rows an export was read into, in the
// order the Worker must meet them — a client before its properties, a property
// before its devices, a device before the login tied to it — each naming itself
// and its parent by a ref, then the files. The plan is built from the file
// without sending anything, so the person sees what the export holds before a
// single row leaves the browser; the sender then sends it a chunk at a time and
// reports how far it has got. Positions are the plan's own, so a chunk sent
// twice after a lost reply is recognized by the Worker and not imported twice,
// and a migration cut off part-way can carry on from the chunk it stopped at.

/** The ways another tool's records come in, each its own page (`/imports/new/<kind>`). */
export const MIGRATION_KINDS = ['passwords', 'itglue', 'hudu', 'netbox', 'cloud', 'psa'] as const;
export type MigrationKind = (typeof MIGRATION_KINDS)[number];
export const migrationKindSchema = z.enum(MIGRATION_KINDS);

/** Convert a folded CSV row map to a `Loose` object so CSV and JSON share one mapper. */
export function csvRowToLoose(row: ReadonlyMap<string, string>): Loose {
  const out: Record<string, string> = {};
  for (const [key, value] of row.entries()) {
    out[key] = value;
  }
  return out;
}

/** Pick the first non-blank scalar property from `record` matching any folded header alias. */
export function pickLooseField(record: Loose, ...keys: readonly string[]): string {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      map.set(foldHeader(key), String(value));
    }
  }
  return cellOf(map, ...keys).trim();
}

/** One file picked by the user for a multi-format migration or snapshot import. */
export interface ExportFile {
  readonly name: string;
  readonly source: ByteSource;
}

/** Trim `value` and bound it to at most `max` characters so schema caps never fail on long exports. */
export function trimTo(value: string, max: number): string {
  return value.trim().slice(0, max);
}

/** Strip an optional `/prefix` CIDR suffix (`10.0.1.5/24` → `10.0.1.5`). */
export function stripCidr(raw: string): string {
  const trimmed = raw.trim();
  const slash = trimmed.indexOf('/');
  return slash === -1 ? trimmed : trimmed.slice(0, slash).trim();
}

/**
 * Unpack ZIP archives (via hardened `openZip`) and dispatch CSV/JSON entries
 * and loose files to callbacks, collecting any archive entry refusals.
 */
export async function walkExportFiles(
  files: readonly ExportFile[],
  handlers: {
    readonly refused: ZipRefusal[];
    readonly onCsv: (name: string, text: string) => void;
    readonly onJson: (name: string, text: string) => void;
    readonly onOther?: (name: string, text: string) => void;
  },
): Promise<void> {
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.zip')) {
      let archive;
      try {
        archive = await openZip(file.source);
      } catch (error) {
        throw new Error(
          error instanceof ZipError
            ? `${file.name}: ${error.message}`
            : `${file.name} is not a ZIP archive`,
          { cause: error },
        );
      }
      handlers.refused.push(...archive.refused);
      for (const entry of archive.entries) {
        const entryLower = entry.name.toLowerCase();
        if (!entryLower.endsWith('.csv') && !entryLower.endsWith('.json')) {
          continue;
        }
        const { text } = decodeText(await archive.read(entry));
        if (entryLower.endsWith('.csv')) {
          handlers.onCsv(entry.name, text);
        } else {
          handlers.onJson(entry.name, text);
        }
      }
      continue;
    }
    const { text } = decodeText(await file.source.read(0, file.source.size));
    const trimmed = text.trimStart();
    if (
      lower.endsWith('.json') ||
      (!lower.endsWith('.csv') && (trimmed.startsWith('{') || trimmed.startsWith('[')))
    ) {
      handlers.onJson(file.name, text);
    } else if (lower.endsWith('.csv')) {
      handlers.onCsv(file.name, text);
    } else {
      handlers.onOther?.(file.name, text);
    }
  }
}

/** A row as the plan holds it: what the Worker's schema reads, before its defaults. */
export type PlanRow = z.input<typeof migrationRowSchema>;

/** A file of the export to send after the rows, on the record its parent names. */
export interface PlanFile {
  readonly parent: string;
  readonly name: string;
  readonly size: number;
  readonly read: () => Promise<Uint8Array>;
}

export interface MigrationPlan {
  readonly source: BatchSource;
  readonly fileName: string;
  /** The day the export describes, as the file says it; the person may correct it. */
  readonly asOf: string;
  readonly rows: readonly PlanRow[];
  readonly files: readonly PlanFile[];
  /** What the file holds that the plan could not use, in words. */
  readonly warnings: readonly string[];
  /** Entries of an archive the reader left out, with the reason. */
  readonly refused: readonly ZipRefusal[];
}

/**
 * Whether the server would stop the plan part of the way in. It counts the rows
 * alone: files are sent on their own and do not count toward the limit.
 */
export function pastRowLimit({ rows }: Pick<MigrationPlan, 'rows' | 'files'>): boolean {
  return rows.length > IMPORT_BATCH_MAX_ROWS;
}

/** How many rows of each kind a plan sends, for the preview. */
export function planCounts(plan: MigrationPlan): Partial<Record<ImportRowKind, number>> {
  const counts: Partial<Record<ImportRowKind, number>> = {};
  for (const row of plan.rows) {
    counts[row.kind] = (counts[row.kind] ?? 0) + 1;
  }
  if (plan.files.length > 0) {
    counts.attachment = plan.files.length;
  }
  return counts;
}

/** A ref kept within the Worker's bound, so a long export key never refuses its row. */
export function refOf(...parts: readonly string[]): string {
  return parts.join(':').slice(0, IMPORT_REF_MAX_LENGTH);
}

/**
 * The rows an export's planner builds, with what the IT Glue and Hudu planners
 * both need: a row made the first time something asks for it (a property for
 * the unplaced devices, a sorting room), and the facts with no field of their
 * own as a note.
 */
export class PlanRows {
  readonly rows: PlanRow[] = [];
  private readonly made = new Set<string>();

  /** The row `ref` names, made by `make` the first time it is asked for; its ref. */
  protected once(ref: string, make: (ref: string) => PlanRow): string {
    if (!this.made.has(ref)) {
      this.made.add(ref);
      this.rows.push(make(ref));
    }
    return ref;
  }

  /** "Label: value" lines as one note under `parent`, the empty ones left out; none when all are. */
  note(parent: string, lines: readonly (readonly [string, string])[]): void {
    const text = lines
      .filter(([, value]) => value.trim() !== '')
      .map(([label, value]) => `${label}: ${value.trim()}`)
      .join('\n');
    if (text !== '') {
      this.rows.push({ kind: 'note', parent, text });
    }
  }
}

/** The day a file says it describes: its modified date, or today. */
export function dayOf(modified: number | Date | undefined): string {
  const moment = modified === undefined ? new Date() : new Date(modified);
  // The reader's own day: taken in UTC, a file saved in the evening said tomorrow.
  return localTodayIso(Number.isNaN(moment.getTime()) ? new Date() : moment);
}

/** Options for a password export's plan. */
export interface PasswordPlanOptions {
  readonly source: BatchSource;
  readonly fileName: string;
  readonly asOf: string;
  /**
   * File each login under the client the export names, matched by name (an
   * account-wide batch), with the chosen client for the logins that name
   * none; else every login goes to the chosen client (a batch into it).
   */
  readonly byClient: boolean;
  /** The chosen client's name, for an account-wide batch's logins that name no client. */
  readonly clientName: string;
}

/** The ref a client of a password export is known by, folded so "Acme" and "ACME " are one. */
function clientRef(name: string): string {
  return refOf('client', name.trim().toLowerCase());
}

/** A password export as rows: one vault row per login, under its client. */
export function passwordPlan(file: PasswordFile, options: PasswordPlanOptions): MigrationPlan {
  const rows: PlanRow[] = [];
  const clients = new Set<string>();
  const parentOf = (name: string): string => {
    if (!options.byClient) {
      return '';
    }
    const client = name.trim() === '' ? options.clientName : name;
    const ref = clientRef(client);
    if (!clients.has(ref)) {
      clients.add(ref);
      rows.push({ kind: 'client', ref, name: client.trim() });
    }
    return ref;
  };
  for (const entry of file.entries) {
    rows.push({
      kind: 'vault',
      parent: parentOf(entry.client),
      label: entry.label,
      category: entry.category,
      username: entry.username,
      password: entry.password,
      totpSeed: entry.totpSeed,
      notes: entry.notes,
    });
  }
  return {
    source: options.source,
    fileName: options.fileName,
    asOf: options.asOf,
    rows,
    files: [],
    warnings: [...new Set(file.entries.flatMap((entry) => entry.warnings))],
    refused: [],
  };
}

/** How far a sending migration has got. */
export interface SendProgress {
  readonly sent: number;
  readonly total: number;
  readonly created: number;
  readonly proposed: number;
  readonly same: number;
  readonly skipped: number;
}

/** The two requests a migration is sent with (src/api/imports.ts). */
export interface MigrationTransport {
  sendRows: (offset: number, rows: readonly PlanRow[]) => Promise<readonly MigrationOutcome[]>;
  sendFile: (file: PlanFile, position: number) => Promise<MigrationOutcome>;
}

/** Retries a chunk gets after a failure that is not the Worker's verdict (a lost connection). */
const CHUNK_ATTEMPTS = 3;

function tally(progress: SendProgress, outcomes: readonly MigrationOutcome[]): SendProgress {
  const count = (action: MigrationOutcome['action']) =>
    outcomes.filter((outcome) => outcome.action === action).length;
  return {
    ...progress,
    sent: progress.sent + outcomes.length,
    created: progress.created + count('create'),
    proposed: progress.proposed + count('change'),
    same: progress.same + count('same'),
    skipped: progress.skipped + count('skip'),
  };
}

async function withRetry<T>(
  attempt: () => Promise<T>,
  retryable: (error: unknown) => boolean,
): Promise<T> {
  let last: unknown;
  for (let tries = 0; tries < CHUNK_ATTEMPTS; tries += 1) {
    try {
      return await attempt();
    } catch (error) {
      last = error;
      if (!retryable(error)) {
        break;
      }
    }
  }
  throw last;
}

/**
 * Send a plan's rows a chunk at a time, then its files one at a time,
 * starting `from` a position already sent (a migration carried on after it
 * was cut off). A failure the Worker did not decide — a dropped connection —
 * is tried again; anything else stops the send with the error, and the
 * progress so far says where to carry on from.
 */
export async function sendPlan(
  plan: MigrationPlan,
  transport: MigrationTransport,
  onProgress: (progress: SendProgress) => void,
  retryable: (error: unknown) => boolean,
  from = 0,
): Promise<SendProgress> {
  const total = plan.rows.length + plan.files.length;
  let progress: SendProgress = { sent: from, total, created: 0, proposed: 0, same: 0, skipped: 0 };
  onProgress(progress);
  for (let offset = from; offset < plan.rows.length; offset += IMPORT_CHUNK_ROWS) {
    const chunk = plan.rows.slice(offset, offset + IMPORT_CHUNK_ROWS);
    const outcomes = await withRetry(
      async () => await transport.sendRows(offset, chunk),
      retryable,
    );
    progress = tally(progress, outcomes);
    onProgress(progress);
  }
  const firstFile = Math.max(from - plan.rows.length, 0);
  for (const [index, file] of plan.files.entries()) {
    if (index < firstFile) {
      continue;
    }
    const outcome = await withRetry(
      async () => await transport.sendFile(file, plan.rows.length + index),
      retryable,
    );
    progress = tally(progress, [outcome]);
    onProgress(progress);
  }
  return progress;
}
