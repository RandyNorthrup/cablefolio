// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { FILES_ZIP_MAX_BYTES, FILES_ZIP_MAX_FILES } from '../../shared/constants.ts';
import { type CsvCell, csvFile } from '../../shared/csv.ts';
import { LABEL_PATH_SEPARATOR } from '../../shared/labels.ts';
import { plural } from '../../shared/plural.ts';
import { safeFileName } from '../../shared/report.ts';
import { formatFileSize, type PropertyFiles } from '../../shared/schemas/attachment.ts';
import { nodePaths } from '../../shared/tree.ts';
import { listStoredAttachmentsUnder, type StoredAttachment } from '../db/attachments.ts';
import { listStoredPhotosUnder, type StoredPhoto } from '../db/photos.ts';
import { getProperty } from '../db/properties.ts';
import { clientTree } from '../db/tree.ts';
import { notFound, tooLarge } from '../http/errors.ts';
import { ArchiveNames } from '../office/zip-names.ts';
import { type ZipStreamEntry, zipStoredStream } from '../office/zip.ts';
import { audit } from './audit.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// A property's photos and files as one zip:
//   GET /api/properties/:id/files      what the zip would hold: counts and bytes
//   GET /api/properties/:id/files.zip  the zip itself
// Every current photo and file under the property — on the property, its
// rooms, racks, devices, and runs; not archived ones, not a plan's earlier
// revisions — foldered Room/Rack/Device/file as the map nests them, with
// safe, de-duplicated names (worker/office/zip-names.ts), and a
// Contents.csv listing each with where it hangs, its caption or title, and
// when it was taken or added. The archive is stored, not compressed (photos
// and PDFs are compressed already), and streamed straight from R2 a file at
// a time (worker/office/zip.ts), so it never sits in the Worker's memory.
// The files' recorded sizes are summed before anything is sent: past
// FILES_ZIP_MAX_BYTES or FILES_ZIP_MAX_FILES the request is refused with the
// figures, never cut short. A file whose bytes are gone from storage is left
// out and marked so in the contents list. Any signed-in account that can read
// the property may download it (the client scope places the path like any
// other), and each download is an `export_downloaded` audit row.

export const filesZipRoutes = new Hono<AppEnv>();

/** The list of everything in the archive, at its top, written last. */
const CONTENTS_NAME = 'Contents.csv';
const CONTENTS_HEADER = [
  'Path in the zip',
  'Kind',
  'Where',
  'Caption or title',
  'Taken or added',
  'Size (bytes)',
  'Status',
];
const INCLUDED = 'Included';
const MISSING = 'Missing from storage; not in the zip';
/** A path's client and property, above the folders of the archive. */
const ABOVE_FOLDERS = 2;

/** One photo or file of the property, placed in the archive. */
interface ArchiveFile {
  readonly kind: 'Photo' | 'File';
  readonly key: string;
  /** Its path in the zip. */
  readonly path: string;
  /** "Closet › Rack A › Core switch", or the property's name for one on the property. */
  readonly where: string;
  readonly label: string;
  /** When it was taken (a photo with EXIF) or added. */
  readonly when: string;
  readonly sizeBytes: number;
}

/** A photo's name: its caption (or "Photo") and its day, with the type its bytes were stored as. */
function photoName(stored: StoredPhoto): string {
  const { photo } = stored;
  const day = (photo.takenAt ?? photo.createdAt).slice(0, 'YYYY-MM-DD'.length);
  const extension = stored.r2Key.slice(stored.r2Key.lastIndexOf('.'));
  return `${photo.caption === '' ? 'Photo' : photo.caption} ${day}${extension}`;
}

/** The node's path below the property, and where it is in words. */
function placeOf(paths: ReadonlyMap<string, PathEntry[]>, nodeId: string): PathEntry[] {
  const path = paths.get(nodeId);
  if (path === undefined) {
    throw new Error(`A photo or file hangs off ${nodeId}, which the property's tree does not hold`);
  }
  return path;
}

function whereOf(path: readonly PathEntry[]): string {
  const below = path.slice(ABOVE_FOLDERS);
  return (below.length === 0 ? path.slice(-1) : below)
    .map((entry) => entry.name)
    .join(LABEL_PATH_SEPARATOR);
}

/** Every file of the archive with its place and name, photos first, each in the order it was added. */
function planArchive(
  paths: ReadonlyMap<string, PathEntry[]>,
  photos: readonly StoredPhoto[],
  attachments: readonly StoredAttachment[],
): ArchiveFile[] {
  const names = new ArchiveNames();
  names.reserve(CONTENTS_NAME);
  const files: ArchiveFile[] = [];
  for (const stored of photos) {
    const path = placeOf(paths, stored.photo.nodeId);
    const folder = names.folderOf(path.slice(ABOVE_FOLDERS));
    files.push({
      kind: 'Photo',
      key: stored.r2Key,
      path: names.fileIn(folder, photoName(stored), 'Photo'),
      where: whereOf(path),
      label: stored.photo.caption,
      when: stored.photo.takenAt ?? stored.photo.createdAt,
      sizeBytes: stored.photo.sizeBytes,
    });
  }
  for (const stored of attachments) {
    const { attachment } = stored;
    const path = placeOf(paths, attachment.nodeId);
    const folder = names.folderOf(path.slice(ABOVE_FOLDERS));
    files.push({
      kind: 'File',
      key: stored.r2Key,
      path: names.fileIn(folder, attachment.filename, 'File'),
      where: whereOf(path),
      label: attachment.title,
      when: attachment.createdAt,
      sizeBytes: attachment.sizeBytes,
    });
  }
  return files;
}

/** The property, its photos and files placed in the archive, and their totals; 404 when it is not there. */
async function propertyFiles(
  c: Context<AppEnv>,
): Promise<{ property: Property; files: ArchiveFile[]; summary: PropertyFiles }> {
  const property = await getProperty(c.env.DB, c.req.param('id') ?? '');
  const tree = property === null ? null : await clientTree(c.env.DB, property.clientId);
  if (property === null || tree === null) {
    throw notFound('Property');
  }
  // One past the ceiling of each, so a property over it is told so without reading every row.
  const photos = await listStoredPhotosUnder(
    c.env.DB,
    'property',
    property.id,
    FILES_ZIP_MAX_FILES + 1,
  );
  const attachments = await listStoredAttachmentsUnder(
    c.env.DB,
    'property',
    property.id,
    FILES_ZIP_MAX_FILES + 1,
  );
  const files = planArchive(nodePaths(tree), photos, attachments);
  const summary: PropertyFiles = {
    photos: photos.length,
    files: attachments.length,
    bytes: files.reduce((total, file) => total + file.sizeBytes, 0),
  };
  return { property, files, summary };
}

filesZipRoutes.get('/properties/:id/files', async (c) => {
  const { summary } = await propertyFiles(c);
  return c.json(summary);
});

/** The archive's entries: each file read from storage as the zip reaches it, then the contents list. */
async function* archiveEntries(
  bucket: R2Bucket,
  files: readonly ArchiveFile[],
  made: Date,
): AsyncGenerator<ZipStreamEntry> {
  const rows: CsvCell[][] = [];
  for (const file of files) {
    const object = await bucket.get(file.key);
    rows.push([
      file.path,
      file.kind,
      file.where,
      file.label,
      file.when,
      file.sizeBytes,
      object === null ? MISSING : INCLUDED,
    ]);
    if (object !== null) {
      yield { name: file.path, modified: new Date(file.when), data: object.body };
    }
  }
  yield {
    name: CONTENTS_NAME,
    modified: made,
    data: new TextEncoder().encode(csvFile(CONTENTS_HEADER, rows)),
  };
}

filesZipRoutes.get('/properties/:id/files.zip', async (c) => {
  const { property, files, summary } = await propertyFiles(c);
  if (files.length === 0) {
    throw notFound('Photos or files under this property');
  }
  if (files.length > FILES_ZIP_MAX_FILES || summary.bytes > FILES_ZIP_MAX_BYTES) {
    throw tooLarge(
      `${property.name} has ${plural(files.length, 'photo or file', 'photos and files')} (${formatFileSize(summary.bytes)}); ` +
        `one zip carries at most ${String(FILES_ZIP_MAX_FILES)} of them and ${formatFileSize(FILES_ZIP_MAX_BYTES)}`,
    );
  }
  await audit(c, 'export_downloaded', {
    detail: `Photos and files of ${property.name}: ${plural(files.length, 'file', 'files')}, ${formatFileSize(summary.bytes)}`,
  });
  c.header('Content-Type', 'application/zip');
  c.header(
    'Content-Disposition',
    `attachment; filename="${safeFileName(property.name, 'property')}-files.zip"`,
  );
  return c.body(zipStoredStream(archiveEntries(c.env.PHOTOS, files, new Date())));
});
