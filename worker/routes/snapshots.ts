// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  HTTP_STATUS,
  PHOTO_UPLOADS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
  SIGNATURE_MAX_BYTES,
  SIGNATURE_UPLOAD_OVERHEAD_BYTES,
} from '../../shared/constants.ts';
import { type CsvCell, csvFile } from '../../shared/csv.ts';
import { showValue } from '../../shared/history.ts';
import { TABLE_HEADERS } from '../../shared/report.ts';
import { canManageUsers, isPortalAccount } from '../../shared/roles.ts';
import {
  SNAPSHOT_EXCLUSIONS,
  SNAPSHOT_PURPOSE_LABELS,
  SNAPSHOT_SIGNOFF_FIELDS,
  snapshotFileName,
  snapshotInputSchema,
  type SnapshotFileEntry,
  type SnapshotManifest,
  snapshotSignoffFieldsSchema,
} from '../../shared/schemas/snapshot.ts';
import { walkRooms } from '../../shared/tree.ts';
import { sha256BytesHex } from '../crypto/hex.ts';
import { listChecklists } from '../db/checklists.ts';
import { listConnectionsByClient } from '../db/connections.ts';
import { newId } from '../db/ids.ts';
import { getOrganization } from '../db/organizations.ts';
import { getProperty } from '../db/properties.ts';
import { getReportSettings } from '../db/report-settings.ts';
import { listSignoffsUnder, type StoredSignoff } from '../db/signoffs.ts';
import {
  createSnapshot,
  deleteUnsignedSnapshot,
  getSnapshot,
  listSnapshots,
  signOffSnapshot,
  snapshotArchiveKey,
  snapshotSignatureKey,
} from '../db/snapshots.ts';
import { nowIso } from '../db/time.ts';
import { clientTree } from '../db/tree.ts';
import { conflict, forbidden, invalid, notFound, tooLarge } from '../http/errors.ts';
import { assertOrganizationAcceptsUpload } from '../http/plan.ts';
import { PDF_QUOTA, perAccountQuota } from '../http/quota.ts';
import { serveObject } from '../http/serve-object.ts';
import { parseFormBody, parseJsonBody } from '../http/validate.ts';
import { docxDocument } from '../office/docx.ts';
import { zipStored } from '../office/zip.ts';
import { imageContentTypeOf, imageDataUri } from '../photos/image-keys.ts';
import { inspectImage } from '../photos/inspect.ts';
import { reportBlocks } from '../report/blocks.ts';
import { logoDataUri } from '../report/branding.ts';
import { loadReport, PORTAL_REPORT } from '../report/data.ts';
import { buildReportHtml } from '../report/html.ts';
import { REPORT_CSP } from '../report/page.ts';
import { renderPdf } from '../report/pdf.ts';
import { renderAttestationHtml } from '../snapshots/attestation.ts';
import { audit } from './audit.ts';
import { placedEquipmentRows, scheduleRows } from './csv.ts';
import { logChange } from './history.ts';
import type { PhotoContentType } from '../../shared/schemas/photo.ts';
import type { PropertyTree } from '../../shared/schemas/responses.ts';
import type { ZipEntry } from '../../shared/zip.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Point-in-time sealed property snapshots and client sign-offs for auditors and
// cyber-insurers (migration 0137, SaaS Business tier):
//   GET    /api/properties/:id/snapshots    list snapshots (staff + client portal)
//   POST   /api/properties/:id/snapshots    freeze a new immutable ZIP archive (managers, Business)
//   GET    /api/snapshots/:id               read snapshot metadata & manifest (staff + portal)
//   GET    /api/snapshots/:id/download.zip  download immutable R2 bytes with SHA-256 header
//   GET    /api/snapshots/:id/attestation   printable script-free HTML certificate (REPORT_CSP)
//   GET    /api/snapshots/:id/verify        re-hash live R2 bytes & confirm signature binding
//   GET    /api/snapshots/:id/signature     drawn signature image bytes (staff + portal)
//   POST   /api/snapshots/:id/signoff       record client sign-off (staff or client portal)
//   DELETE /api/snapshots/:id               delete an UNSIGNED snapshot (managers; 409 if signed)
//
// Snapshots always load `PORTAL_REPORT` (client audience), so credentials,
// vault entries, access codes, internal technician notes, work orders, and
// cost-only vendor invoices are never packed into an auditor/insurer archive.

export const snapshotRoutes = new Hono<AppEnv>();

const ZIP_CONTENT_TYPE = 'application/zip';
const SIGNATURE_CACHE_CONTROL = 'private, max-age=31536000, immutable';
const MANIFEST_SCHEMA_VERSION = 1;
const JSON_INDENT = 2;
const EXTENSION_BY_TYPE: Readonly<Record<PhotoContentType, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const CHECKLIST_CSV_HEADER = [
  'Checklist',
  'Template',
  'Resolved steps',
  'N/A steps',
  'Total steps',
  'Completed at (UTC)',
  'Signed off at (UTC)',
  'Due on',
];
const SIGNOFF_CSV_HEADER = [
  'Sign-off ID',
  'Record type',
  'Record ID',
  'Signer',
  'Role',
  'Method',
  'Signed at (UTC)',
  'Status',
  'Reopened at (UTC)',
  'Signature file',
];
const CONTENTS_CSV_HEADER = ['Path', 'Size (bytes)', 'SHA-256'];

const utf8 = new TextEncoder();

function encodeUtf8(text: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(utf8.encode(text));
}

function readFormText(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function countPropertyTree(
  property: PropertyTree,
  photoMap: ReadonlyMap<string, readonly unknown[]>,
  connectionCount: number,
  checklistCount: number,
  signoffCount: number,
) {
  let rooms = 0;
  let racks = 0;
  let items = 0;
  let drops = 0;
  walkRooms(property.rooms, property.property.id, (room) => {
    rooms += 1;
    racks += room.racks.length;
    items += room.items.length;
    for (const rack of room.racks) {
      items += rack.items.length;
    }
    drops += room.drops.length;
  });
  let photos = 0;
  for (const list of photoMap.values()) {
    photos += list.length;
  }
  return {
    rooms,
    racks,
    items,
    drops,
    connections: connectionCount,
    checklists: checklistCount,
    signoffs: signoffCount,
    photos,
  };
}

function itemIdsOfProperty(property: PropertyTree): Set<string> {
  const ids = new Set<string>();
  walkRooms(property.rooms, property.property.id, (room) => {
    for (const item of room.items) {
      ids.add(item.id);
    }
    for (const rack of room.racks) {
      for (const item of rack.items) {
        ids.add(item.id);
      }
    }
  });
  return ids;
}

/**
 * The checklists' customer sign-offs, as the client's own portal shows them
 * (worker/http/portal.ts): why a manager re-opened one is the team's to know.
 */
async function packSignoffs(
  bucket: R2Bucket,
  signoffs: readonly StoredSignoff[],
): Promise<{ rows: CsvCell[][]; files: ZipEntry[] }> {
  const rows: CsvCell[][] = [];
  const files: ZipEntry[] = [];
  for (const entry of signoffs) {
    const { signoff, imageKey } = entry;
    let filePath = '';
    if (imageKey !== null) {
      const object = await bucket.get(imageKey);
      if (object !== null) {
        const contentType = imageContentTypeOf(imageKey, 'The signature');
        filePath = `signatures/${signoff.id}.${EXTENSION_BY_TYPE[contentType]}`;
        files.push({ name: filePath, data: new Uint8Array(await object.arrayBuffer()) });
      }
    }
    rows.push([
      signoff.id,
      'Checklist',
      signoff.checklistId ?? '',
      signoff.signerName,
      signoff.signerRole,
      signoff.method,
      signoff.signedAt,
      signoff.reopenedAt === null ? 'Standing' : 'Reopened',
      signoff.reopenedAt ?? '',
      filePath,
    ]);
  }
  return { rows, files };
}

async function loadSnapshotOrThrow(c: Context<AppEnv>) {
  const id = z.parse(z.string(), c.req.param('id'));
  const stored = await getSnapshot(c.env.DB, id);
  if (stored === null) {
    throw notFound('Snapshot');
  }
  return stored;
}

snapshotRoutes.get('/properties/:id/snapshots', async (c) => {
  const propertyId = z.parse(z.string(), c.req.param('id'));
  const property = await getProperty(c.env.DB, propertyId);
  if (property === null) {
    throw notFound('Property');
  }
  const snapshots = await listSnapshots(c.env.DB, propertyId);
  return c.json({ snapshots });
});

// Freezing one renders the report's PDF, so it spends the same hourly allowance.
snapshotRoutes.post('/properties/:id/snapshots', perAccountQuota(PDF_QUOTA), async (c) => {
  const user = c.get('user');
  if (!canManageUsers(user.role)) {
    throw forbidden('Only an admin or the owner can freeze a point-in-time snapshot');
  }
  const propertyId = z.parse(z.string(), c.req.param('id'));
  const input = await parseJsonBody(c, snapshotInputSchema);
  const organizationId = c.get('organizationId');
  const tiers = c.get('config').tiers;

  const report = await loadReport(
    c.env.DB,
    c.env.PHOTOS,
    'property',
    propertyId,
    c.env.APP_NAME,
    PORTAL_REPORT,
    tiers,
  );
  if (report === null) {
    throw notFound('Property');
  }
  const propertyTree = report.properties[0];
  if (propertyTree === undefined) {
    throw notFound('Property');
  }
  const fullTree = await clientTree(c.env.DB, report.client.id);
  if (fullTree === null) {
    throw notFound('Client');
  }

  const [organization, checklists, allSignoffs, connections] = await Promise.all([
    getOrganization(c.env.DB, organizationId),
    listChecklists(c.env.DB, propertyId),
    listSignoffsUnder(c.env.DB, 'property', propertyId),
    listConnectionsByClient(c.env.DB, report.client.id),
  ]);

  // Work orders are the team's own, so the client who may download this
  // archive gets the sign-offs of its checklists alone.
  const signoffs = allSignoffs.filter(({ signoff }) => signoff.checklistId !== null);

  const html = buildReportHtml(report);
  const docx = docxDocument(reportBlocks(report));
  const pdfOutcome = await renderPdf(c.env.BROWSER, html);

  const checklistRows: CsvCell[][] = checklists.map((list) => [
    list.name,
    list.templateName,
    list.done,
    list.na,
    list.total,
    list.completedAt ?? '',
    list.signedOffAt ?? '',
    list.dueOn ?? '',
  ]);
  const packedSignoffs = await packSignoffs(c.env.PHOTOS, signoffs);

  const coreEntries: ZipEntry[] = [
    { name: 'As-built-report.html', data: encodeUtf8(html) },
    { name: 'As-built-report.docx', data: docx },
  ];
  if (pdfOutcome.ok) {
    coreEntries.push({ name: 'As-built-report.pdf', data: new Uint8Array(pdfOutcome.pdf) });
  }
  coreEntries.push(
    {
      name: 'Equipment-matrix.csv',
      data: encodeUtf8(csvFile(TABLE_HEADERS.equipment, placedEquipmentRows(propertyTree))),
    },
    {
      name: 'Cable-schedule.csv',
      data: encodeUtf8(csvFile(TABLE_HEADERS.drops, scheduleRows(fullTree, propertyTree))),
    },
    {
      name: 'Checklist-status.csv',
      data: encodeUtf8(csvFile(CHECKLIST_CSV_HEADER, checklistRows)),
    },
    {
      name: 'Sign-offs.csv',
      data: encodeUtf8(csvFile(SIGNOFF_CSV_HEADER, packedSignoffs.rows)),
    },
    ...packedSignoffs.files,
  );

  const fileEntries: SnapshotFileEntry[] = await Promise.all(
    coreEntries.map(async (entry) => ({
      path: entry.name,
      sizeBytes: entry.data.byteLength,
      sha256: await sha256BytesHex(entry.data),
    })),
  );

  const contentsCsv = encodeUtf8(
    csvFile(
      CONTENTS_CSV_HEADER,
      fileEntries.map((entry): CsvCell[] => [entry.path, entry.sizeBytes, entry.sha256]),
    ),
  );
  const contentsEntry: SnapshotFileEntry = {
    path: 'Contents.csv',
    sizeBytes: contentsCsv.byteLength,
    sha256: await sha256BytesHex(contentsCsv),
  };
  const allHashedFiles = [...fileEntries, contentsEntry];

  const propertyItemIds = itemIdsOfProperty(propertyTree);
  const propertyConnections = connections.filter(
    (link) => propertyItemIds.has(link.a.itemId) || propertyItemIds.has(link.b.itemId),
  );

  const snapshotId = newId();
  const capturedAt = nowIso();
  const manifest: SnapshotManifest = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    snapshotId,
    propertyId,
    propertyName: propertyTree.property.name,
    clientName: report.client.name,
    organizationName: organization?.name ?? c.env.APP_NAME,
    label: input.label,
    purpose: input.purpose,
    notes: input.notes,
    capturedAt,
    createdByUsername: user.username,
    pdfIncluded: pdfOutcome.ok,
    pdfNote: pdfOutcome.ok ? '' : pdfOutcome.message,
    counts: countPropertyTree(
      propertyTree,
      report.photos,
      propertyConnections.length,
      checklists.length,
      signoffs.length,
    ),
    exclusions: [...SNAPSHOT_EXCLUSIONS],
    files: allHashedFiles,
  };

  const manifestBytes = encodeUtf8(`${JSON.stringify(manifest, null, JSON_INDENT)}\n`);
  const zipEntries: ZipEntry[] = [
    ...coreEntries,
    { name: 'Contents.csv', data: contentsCsv },
    { name: 'manifest.json', data: manifestBytes },
  ];
  const zipBytes = zipStored(zipEntries);
  const archiveSha256 = await sha256BytesHex(zipBytes);

  await assertOrganizationAcceptsUpload(c.env.DB, organizationId, tiers, zipBytes.byteLength);

  const r2Key = snapshotArchiveKey(organizationId, propertyId, snapshotId);
  await c.env.PHOTOS.put(r2Key, zipBytes, {
    httpMetadata: { contentType: ZIP_CONTENT_TYPE },
  });

  let snapshot;
  try {
    snapshot = await createSnapshot(c.env.DB, {
      id: snapshotId,
      propertyId,
      label: input.label,
      purpose: input.purpose,
      notes: input.notes,
      capturedAt,
      r2Key,
      sizeBytes: zipBytes.byteLength,
      archiveSha256,
      fileCount: zipEntries.length,
      manifest,
      createdBy: user.id,
      createdByUsername: user.username,
    });
  } catch (error_) {
    await c.env.PHOTOS.delete(r2Key);
    throw error_;
  }

  const purposeText = SNAPSHOT_PURPOSE_LABELS[input.purpose];
  await logChange(c, {
    action: 'updated',
    type: 'property',
    id: propertyId,
    summary: showValue(`Sealed audit snapshot “${input.label}” (${purposeText})`),
  });
  await audit(c, 'snapshot_created', {
    subjectId: snapshot.id,
    detail: `${input.label} (${purposeText}) · SHA-256 ${archiveSha256}`,
  });

  return c.json({ snapshot }, HTTP_STATUS.CREATED);
});

snapshotRoutes.get('/snapshots/:id', async (c) => {
  const stored = await loadSnapshotOrThrow(c);
  return c.json({ snapshot: stored.snapshot });
});

snapshotRoutes.get('/snapshots/:id/download.zip', async (c) => {
  const stored = await loadSnapshotOrThrow(c);
  const object = await c.env.PHOTOS.get(stored.r2Key);
  if (object === null) {
    throw notFound('Snapshot archive');
  }
  const filename = snapshotFileName(stored.snapshot.label, stored.snapshot.capturedAt);
  await audit(c, 'export_downloaded', {
    subjectId: stored.snapshot.id,
    detail: `Audit snapshot ZIP: ${stored.snapshot.label} (${stored.snapshot.archiveSha256})`,
  });
  return new Response(object.body, {
    status: HTTP_STATUS.OK,
    headers: {
      'Content-Type': ZIP_CONTENT_TYPE,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(object.size),
      ETag: `"${stored.snapshot.archiveSha256}"`,
      'X-Content-SHA256': stored.snapshot.archiveSha256,
      'Cache-Control': 'private, no-store',
    },
  });
});

snapshotRoutes.get('/snapshots/:id/attestation', async (c) => {
  const stored = await loadSnapshotOrThrow(c);
  const organizationId = c.get('organizationId');
  const [settings, sigUri] = await Promise.all([
    getReportSettings(c.env.DB, organizationId),
    imageDataUri(c.env.PHOTOS, stored.signatureKey, 'The signature'),
  ]);
  const brandingLogo = await logoDataUri(c.env.PHOTOS, settings.logoKey);
  const page = renderAttestationHtml(
    stored.snapshot,
    c.env.APP_NAME,
    {
      company: settings.company,
      cover: settings.cover,
      footer: settings.footer,
      logoDataUri: brandingLogo,
    },
    sigUri,
  );
  c.header('Content-Security-Policy', REPORT_CSP);
  c.header('Content-Disposition', 'inline');
  c.header('Cache-Control', 'private, no-store');
  return c.html(page);
});

snapshotRoutes.get('/snapshots/:id/verify', async (c) => {
  const stored = await loadSnapshotOrThrow(c);
  const { snapshot } = stored;
  const object = await c.env.PHOTOS.get(stored.r2Key);
  const signedOff = snapshot.signoff !== null;
  const signedSha256Matches =
    !signedOff || snapshot.signoff?.signedSha256 === snapshot.archiveSha256;
  const checkedAt = nowIso();
  if (object === null) {
    return c.json({
      snapshotId: snapshot.id,
      verified: false,
      objectPresent: false,
      expectedSha256: snapshot.archiveSha256,
      actualSha256: null,
      expectedBytes: snapshot.sizeBytes,
      actualBytes: null,
      signedOff,
      signedSha256Matches,
      checkedAt,
    });
  }
  const bytes = new Uint8Array(await object.arrayBuffer());
  const actualSha256 = await sha256BytesHex(bytes);
  const hashMatches = actualSha256 === snapshot.archiveSha256;
  const sizeMatches = bytes.byteLength === snapshot.sizeBytes;
  return c.json({
    snapshotId: snapshot.id,
    verified: hashMatches && sizeMatches && signedSha256Matches,
    objectPresent: true,
    expectedSha256: snapshot.archiveSha256,
    actualSha256,
    expectedBytes: snapshot.sizeBytes,
    actualBytes: bytes.byteLength,
    signedOff,
    signedSha256Matches,
    checkedAt,
  });
});

snapshotRoutes.get('/snapshots/:id/signature', async (c) => {
  const stored = await loadSnapshotOrThrow(c);
  if (stored.signatureKey === null || stored.signatureContentType === null) {
    throw notFound('Signature');
  }
  return await serveObject(
    c,
    stored.signatureKey,
    stored.signatureContentType,
    SIGNATURE_CACHE_CONTROL,
    'The signature',
  );
});

snapshotRoutes.post(
  '/snapshots/:id/signoff',
  perAccountQuota({
    kind: 'photo_upload',
    max: PHOTO_UPLOADS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'photo and signature uploads',
  }),
  async (c) => {
    const contentLength = Number(c.req.header('Content-Length') ?? '0');
    if (contentLength > SIGNATURE_MAX_BYTES + SIGNATURE_UPLOAD_OVERHEAD_BYTES) {
      throw tooLarge('The signature upload exceeds the maximum allowed size');
    }
    const stored = await loadSnapshotOrThrow(c);
    if (stored.snapshot.signoff !== null) {
      throw conflict('This audit snapshot has already been signed off and locked');
    }
    const form = await parseFormBody(c);
    const fields = z.parse(snapshotSignoffFieldsSchema, {
      signerName: readFormText(form, SNAPSHOT_SIGNOFF_FIELDS.signerName),
      signerRole: readFormText(form, SNAPSHOT_SIGNOFF_FIELDS.signerRole),
      signerEmail: readFormText(form, SNAPSHOT_SIGNOFF_FIELDS.signerEmail),
      method: readFormText(form, SNAPSHOT_SIGNOFF_FIELDS.method),
      attestation: readFormText(form, SNAPSHOT_SIGNOFF_FIELDS.attestation),
    });
    const filePart = form.get(SNAPSHOT_SIGNOFF_FIELDS.file);
    if (fields.method === 'typed' && filePart !== null) {
      throw invalid('A typed signature must not include an image file');
    }
    if (fields.method === 'drawn' && !(filePart instanceof File)) {
      throw invalid('Draw the signature before signing off');
    }

    let signatureKey: string | null = null;
    let signatureContentType: PhotoContentType | null = null;
    if (filePart instanceof File) {
      const inspected = await inspectImage(filePart, SIGNATURE_MAX_BYTES, 'signature');
      signatureKey = snapshotSignatureKey(
        c.get('organizationId'),
        stored.snapshot.propertyId,
        stored.snapshot.id,
        inspected.contentType,
      );
      signatureContentType = inspected.contentType;
      await c.env.PHOTOS.put(signatureKey, inspected.bytes, {
        httpMetadata: { contentType: inspected.contentType },
      });
    }

    const user = c.get('user');
    const signedVia = isPortalAccount(user.role) ? 'portal' : 'staff';
    const updated = await signOffSnapshot(c.env.DB, stored.snapshot.id, {
      signerName: fields.signerName,
      signerRole: fields.signerRole,
      signerEmail: fields.signerEmail,
      method: fields.method,
      signatureKey,
      signatureContentType,
      attestation: fields.attestation,
      signedByUserId: user.id,
      signedByUsername: user.username,
      signedVia,
    });

    if (updated === null) {
      if (signatureKey !== null) {
        await c.env.PHOTOS.delete(signatureKey);
      }
      throw conflict('This audit snapshot has already been signed off and locked');
    }

    await logChange(c, {
      action: 'updated',
      type: 'property',
      id: updated.propertyId,
      summary: showValue(
        `Signed off snapshot “${updated.label}” — ${fields.signerName} (${signedVia})`,
      ),
    });
    await audit(c, 'snapshot_signed_off', {
      subjectId: updated.id,
      detail: `${updated.label} · ${fields.signerName} (${signedVia}) · SHA-256 ${updated.archiveSha256}`,
    });

    return c.json({ snapshot: updated });
  },
);

snapshotRoutes.delete('/snapshots/:id', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner can delete an unsigned snapshot');
  }
  const stored = await loadSnapshotOrThrow(c);
  if (stored.snapshot.signoff !== null) {
    throw conflict('Signed audit snapshots are locked and cannot be deleted');
  }
  const deleted = await deleteUnsignedSnapshot(c.env.DB, stored.snapshot.id);
  if (!deleted) {
    throw conflict('Signed audit snapshots are locked and cannot be deleted');
  }
  await c.env.PHOTOS.delete(stored.r2Key);
  await audit(c, 'snapshot_deleted', {
    subjectId: stored.snapshot.id,
    detail: `Deleted unsigned snapshot: ${stored.snapshot.label}`,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
