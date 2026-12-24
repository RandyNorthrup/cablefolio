// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  HTTP_STATUS,
  IMPORT_BATCH_LIST_MAX,
  IMPORT_BATCH_MAX_ROWS,
  IMPORT_DECIDE_MAX,
  IMPORT_REVIEW_PAGE_SIZE,
  IMPORTS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
} from '../../shared/constants.ts';
import {
  COMPETITOR_LABELS,
  competitorOfRef,
  competitorOfSource,
} from '../../shared/import-origin.ts';
import { plural } from '../../shared/plural.ts';
import {
  CLIENT_MIGRATION_SOURCES,
  EXPORT_SOURCES,
  type ImportBatchPage,
  importBatchInputSchema,
  importDecisionSchema,
  type ImportDecisionResult,
  importReviewFilterSchema,
  MIGRATION_SOURCES,
  type MigrationChunkResult,
  migrationChunkSchema,
  type MigrationOutcome,
  migrationRowSchema,
  PASSWORD_SOURCES,
} from '../../shared/schemas/import-batch.ts';
import {
  batchCounts,
  batchView,
  type BatchRecord,
  getBatch,
  insertQueueRows,
  listBatches,
  listQueueRows,
  type NewQueueRow,
  pendingRows,
  rowsAtPositions,
} from '../db/imports.ts';
import { invalid, notFound } from '../http/errors.ts';
import { assertRequestFeature } from '../http/plan.ts';
import { perAccountQuota } from '../http/quota.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { decideRows } from './import-decide.ts';
import { importedFile } from './import-files.ts';
import { IngestContext, ingestRow } from './import-kinds.ts';
import { assertImportOrigin, describeOrigin, firstIssue, openBatch, skippedRow } from './import.ts';
import { clientOr404 } from './vault.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The import review queue and the migrations that fill it:
//   POST /api/imports                    start an account-wide migration (one
//                                        that makes clients of its own: a full
//                                        export or a PSA snapshot)
//   POST /api/clients/:id/imports        start a migration into one client (a
//                                        password export or a cloud snapshot)
//   GET  /api/imports                    every batch, newest first
//   GET  /api/clients/:id/imports        one client's batches
//   GET  /api/imports/:id                a batch and a page of its rows
//                                        (?filter=pending|accepted|rejected|
//                                        same|skipped|all, ?offset=)
//   POST /api/imports/:id/rows           one chunk of a migration's rows
//   POST /api/imports/:id/files          one file of a migration, its
//                                        bytes as the body
//   POST /api/imports/:id/decide         accept or reject rows, or every
//                                        pending row, IMPORT_DECIDE_MAX at a time
// Every batch is one organization's (0124): it is found, listed, filled, and
// decided only in that organization, and another organization's batch answers
// the 404 a missing one does (the tenant guard places it by its own
// organization, worker/db/ownership.ts, and every read here names it too). An
// account-wide batch belongs to no client, so an account limited to one client
// never sees it; the two account-wide routes are refused to such an account
// outright (worker/http/client-scope.ts). None of these routes opens to an API
// token (worker/auth/api-token.ts): a migration carries passwords, and a
// decision verifies records in a person's name. The device and property imports
// that land here as well keep their own routes (import.ts, property-import.ts).

export const importBatchRoutes = new Hono<AppEnv>();

// What a migration's importer is, read on the Worker from what the import
// carries rather than taken from the source it names (IT Glue and Hudu are a
// paid plan's). Each route takes only the importers that use it, a chunk only
// rows that importer makes, and a row that names IT Glue's or Hudu's own ids
// (`itglue:…`, `hudu:…`, which their importers write to tie rows together) only
// in that product's import, so an export sent as another importer's rows is
// refused rather than imported under that name.
const EXPORTS: ReadonlySet<string> = new Set<string>(EXPORT_SOURCES);
const PASSWORDS: ReadonlySet<string> = new Set<string>(PASSWORD_SOURCES);
/** The importers that fill a batch through these routes, and those of them that go into one client. */
const MIGRATIONS: ReadonlySet<string> = new Set<string>(MIGRATION_SOURCES);
const CLIENT_MIGRATIONS: ReadonlySet<string> = new Set<string>(CLIENT_MIGRATION_SOURCES);
/** What a password export makes: logins, and the clients an account-wide one files them under. */
const PASSWORD_ROW_KINDS: ReadonlySet<string> = new Set(['client', 'vault']);
/** The fields of a migration row that name another row, or a record of the export. */
const REF_FIELDS = ['ref', 'parent', 'link'] as const;

/**
 * The importers a route starts: an account-wide one takes any migration; one
 * into a client takes a password export or a cloud snapshot, whose rows
 * belong to that client. Then the plan: an IT Glue, Hudu, or Passportal
 * importer is `competitor_imports`; every other one is every plan's.
 */
async function assertStartable(
  c: Context<AppEnv>,
  source: string,
  clientId: string | null,
): Promise<void> {
  if (!(clientId === null ? MIGRATIONS : CLIENT_MIGRATIONS).has(source)) {
    throw invalid(
      clientId === null
        ? 'An import of the whole account is a full export, a password export, or a cloud or PSA snapshot'
        : 'An import into one client is a password export or a cloud snapshot',
    );
  }
  await assertImportOrigin(c, source, []);
}

/**
 * A chunk of rows fits its batch: the batch is a migration's (a device or
 * spreadsheet import's batch takes no more rows), its plan still includes an
 * IT Glue, Hudu, or Passportal importer, a password export's rows are logins and their
 * clients, and a row naming a product's own ids belongs to that product's
 * import.
 */
async function assertChunkFits(
  c: Context<AppEnv>,
  batch: BatchRecord,
  rows: readonly unknown[],
): Promise<void> {
  if (!MIGRATIONS.has(batch.source)) {
    throw invalid('This import was sent whole; it takes no more rows');
  }
  const product = competitorOfSource(batch.source);
  if (product !== null) {
    await assertRequestFeature(c, 'competitor_imports');
  }
  for (const raw of rows) {
    if (typeof raw !== 'object' || raw === null) {
      continue;
    }
    const row = raw as Readonly<Record<string, unknown>>;
    const kind = row['kind'];
    if (PASSWORDS.has(batch.source) && typeof kind === 'string' && !PASSWORD_ROW_KINDS.has(kind)) {
      throw invalid(`A password export carries logins and their clients, not a ${kind}`);
    }
    for (const field of REF_FIELDS) {
      const value = row[field];
      const named = typeof value === 'string' ? competitorOfRef(value) : null;
      if (named !== null && named !== product) {
        throw invalid(
          `These rows come from an export of ${COMPETITOR_LABELS[named]}; start the import as one`,
        );
      }
    }
  }
}

const STARTS = ['/imports', '/clients/:id/imports'] as const;

for (const path of STARTS) {
  importBatchRoutes.post(
    path,
    perAccountQuota({
      kind: 'import',
      max: IMPORTS_PER_HOUR,
      windowSeconds: QUOTA_WINDOW_SECONDS,
      what: 'imports',
    }),
  );
}

/**
 * One of the organization's batches by the route's id; 404 when there is none,
 * it is another organization's, or (for a limited account) it is not its
 * client's.
 */
export async function batchOr404(c: Context<AppEnv>): Promise<BatchRecord> {
  const batch = await getBatch(c.env.DB, c.get('organizationId'), c.req.param('id') ?? '');
  if (batch === null) {
    throw notFound('Import');
  }
  return batch;
}

async function startBatch(c: Context<AppEnv>, clientId: string | null) {
  const input = await parseJsonBody(c, importBatchInputSchema);
  await assertStartable(c, input.source, clientId);
  const id = await openBatch(c, { clientId, propertyId: null, ...input });
  const batch = await batchView(c.env.DB, c.get('organizationId'), id);
  if (batch === null) {
    throw notFound('Import');
  }
  return c.json({ batch }, HTTP_STATUS.CREATED);
}

importBatchRoutes.post('/imports', async (c) => await startBatch(c, null));

importBatchRoutes.post(
  '/clients/:id/imports',
  async (c) => await startBatch(c, await clientOr404(c)),
);

importBatchRoutes.get('/imports', async (c) =>
  c.json({
    batches: await listBatches(c.env.DB, c.get('organizationId'), null, IMPORT_BATCH_LIST_MAX),
  }),
);

importBatchRoutes.get('/clients/:id/imports', async (c) =>
  c.json({
    batches: await listBatches(
      c.env.DB,
      c.get('organizationId'),
      await clientOr404(c),
      IMPORT_BATCH_LIST_MAX,
    ),
  }),
);

/** A non-negative whole number from the query, or the fallback. */
function offsetOf(raw: string | undefined): number {
  if (raw === undefined || raw === '') {
    return 0;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw invalid('An offset is a whole number from 0');
  }
  return value;
}

importBatchRoutes.get('/imports/:id', async (c) => {
  const batch = await batchOr404(c);
  const filter = z.parse(importReviewFilterSchema, c.req.query('filter') ?? 'pending');
  const offset = offsetOf(c.req.query('offset'));
  const view = await batchView(c.env.DB, c.get('organizationId'), batch.id);
  if (view === null) {
    throw notFound('Import');
  }
  const { rows, matching } = await listQueueRows(
    c.env.DB,
    batch.id,
    filter,
    offset,
    IMPORT_REVIEW_PAGE_SIZE,
  );
  const next = offset + rows.length;
  const body: ImportBatchPage = {
    batch: view,
    rows,
    matching,
    nextOffset: next < matching ? next : null,
  };
  return c.json(body);
});

/** What a migration row is called before it is read: its name, title, or label. */
function rawLabel(raw: unknown): string {
  if (typeof raw !== 'object' || raw === null) {
    return '';
  }
  for (const key of ['name', 'title', 'label']) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string') {
      return value;
    }
  }
  return '';
}

/** The ref a raw row names itself by, when it is a string. */
function rawRef(raw: unknown): string {
  if (typeof raw === 'object' && raw !== null && 'ref' in raw && typeof raw.ref === 'string') {
    return raw.ref.trim();
  }
  return '';
}

importBatchRoutes.post('/imports/:id/rows', async (c) => {
  const batch = await batchOr404(c);
  const { offset, rows } = await parseJsonBody(c, migrationChunkSchema);
  await assertChunkFits(c, batch, rows);
  if (offset + rows.length > IMPORT_BATCH_MAX_ROWS) {
    throw invalid(
      `An import holds at most ${String(IMPORT_BATCH_MAX_ROWS)} rows; import the rest as another`,
    );
  }
  // A chunk sent again (its reply lost) is answered from what it already did.
  const sent = await rowsAtPositions(c.env.DB, batch.id, offset, offset + rows.length);
  const already = new Map(sent.map((row) => [row.position, row]));
  const ctx = new IngestContext(c, batch);
  const outcomes: MigrationOutcome[] = [];
  for (const [index, raw] of rows.entries()) {
    const position = offset + index;
    const done = already.get(position);
    if (done !== undefined) {
      outcomes.push(done);
      continue;
    }
    const parsed = z.safeParse(migrationRowSchema, raw);
    let queued: NewQueueRow;
    if (parsed.success) {
      const row = parsed.data;
      const result = await ingestRow(ctx, row);
      queued = { position, ref: row.ref, ...result };
    } else {
      queued = skippedRow(position, 'note', rawLabel(raw), firstIssue(parsed.error), rawRef(raw));
    }
    // Each row is written as it is read, so a later row of this chunk finds it by its ref.
    await insertQueueRows(c.env.DB, batch.id, [queued]);
    ctx.remember(queued.ref, {
      kind: queued.kind,
      targetId: queued.targetId,
      action: queued.action,
      label: queued.label,
    });
    outcomes.push({
      position,
      action: queued.action,
      label: queued.label,
      detail: queued.detail,
    });
  }
  const body: MigrationChunkResult = { outcomes, counts: await batchCounts(c.env.DB, batch.id) };
  return c.json(body);
});

importBatchRoutes.post('/imports/:id/files', async (c) => {
  const batch = await batchOr404(c);
  // Only a full export brings files (an IT Glue export's attachments), and
  // only while the plan still includes it.
  if (!EXPORTS.has(batch.source)) {
    throw invalid('Only an IT Glue or Hudu export brings files');
  }
  await assertRequestFeature(c, 'competitor_imports');
  const outcome = await importedFile(c, batch);
  return c.json({ outcome, counts: await batchCounts(c.env.DB, batch.id) });
});

importBatchRoutes.post('/imports/:id/decide', async (c) => {
  const batch = await batchOr404(c);
  const decision = await parseJsonBody(c, importDecisionSchema);
  if (decision.rowIds === undefined && !decision.all) {
    throw invalid('Name the rows to decide, or decide every pending row');
  }
  const select =
    decision.rowIds === undefined
      ? decision.kind === undefined
        ? {}
        : { kind: decision.kind }
      : { ids: decision.rowIds };
  // Accepting walks the file forward, so a property is verified before what
  // was filed in it; rejecting walks backward, so what sits under a record is
  // removed before the record itself.
  const rows = await pendingRows(
    c.env.DB,
    batch.id,
    select,
    IMPORT_DECIDE_MAX,
    decision.decision === 'accept' ? 'forward' : 'backward',
  );
  const { decided, refused } = await decideRows(c, batch, decision.decision, rows);
  if (decided > 0) {
    await audit(c, 'import_decided', {
      detail: `${decision.decision === 'accept' ? 'Accepted' : 'Rejected'} ${plural(decided, 'row', 'rows')} of ${describeOrigin(batch)}`,
      subjectId: batch.id,
    });
  }
  const counts = await batchCounts(c.env.DB, batch.id);
  const kindCounts =
    decision.kind === undefined ? counts : await batchCounts(c.env.DB, batch.id, decision.kind);
  const body: ImportDecisionResult = {
    decided,
    refused,
    remaining: kindCounts.pending,
    counts,
  };
  return c.json(body);
});
