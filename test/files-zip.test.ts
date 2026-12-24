// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { FILES_ZIP_MAX_BYTES, HTTP_STATUS } from '../shared/constants.ts';
import { readZipStored, zipEntryText } from '../shared/zip.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { addRoom, attachmentForm, createSite, photoForm, type Site } from './site.ts';
import type { Attachment, PropertyFiles } from '../shared/schemas/attachment.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { Photo } from '../shared/schemas/photo.ts';

// A property's photos and files as one zip, against the real Worker and R2: the
// archive streams every current photo and file foldered Room/Rack/Device as the
// map nests them, with safe and unique names and a contents list; an archived
// photo stays out, a file whose bytes are gone is listed as missing; the
// download is audited; a property past the ceiling is refused with the figures
// before anything is sent; and the client scope holds as on any other route.

const WIDTH = 640;
const HEIGHT = 480;
const THUMB_EDGE = 160;
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const SCOPED_PASSWORD = 'zip-scope-phrase-3';

let cookie = '';
let api: ApiClient;
let site: Site;

async function photo(path: string, caption: string): Promise<Photo> {
  const { photo: made } = await api<{ photo: Photo }>(
    path,
    {
      method: 'POST',
      body: photoForm(jpegHeader(WIDTH, HEIGHT), jpegHeader(THUMB_EDGE, THUMB_EDGE), caption),
    },
    HTTP_STATUS.CREATED,
  );
  return made;
}

async function file(path: string, filename: string, title: string): Promise<Attachment> {
  const { attachment } = await api<{ attachment: Attachment }>(
    path,
    { method: 'POST', body: attachmentForm(PDF, filename, 'manual', title, 'application/pdf') },
    HTTP_STATUS.CREATED,
  );
  return attachment;
}

async function download(propertyId: string, as = cookie): Promise<Response> {
  return await call(`/api/properties/${propertyId}/files.zip`, { cookie: as });
}

/** A download's archive, read back entry by entry. */
async function archived(response: Response): Promise<ReturnType<typeof readZipStored>> {
  const bytes = await response.arrayBuffer();
  return readZipStored(new Uint8Array(bytes));
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, {
    client: 'Zip Co',
    property: 'Depot: North/East',
    room: 'Closet',
    rack: 'Rack A',
    item: 'Core switch',
  });
});

describe('a property’s photos and files as a zip', () => {
  it('streams every current photo and file, foldered as the map nests them, with a contents list', async () => {
    const twin = await addRoom(api, site.property, 'closet');
    const front = await photo(`/api/items/${site.item}/photos`, 'Rack front');
    await photo(`/api/items/${site.item}/photos`, 'Rack front');
    await photo(`/api/rooms/${twin.id}/photos`, '');
    const gone = await photo(`/api/racks/${site.rack}/photos`, 'Archived one');
    await api(`/api/photos/${gone.id}/archive`, { method: 'POST', json: { reason: 'Blurred' } });
    await file(`/api/properties/${site.property}/attachments`, 'Handover: final?.pdf', 'Handover');
    await file(`/api/items/${site.item}/attachments`, 'manual.pdf', '');

    const summary = await api<PropertyFiles>(`/api/properties/${site.property}/files`);
    expect(summary).toEqual({
      photos: 3,
      files: 2,
      bytes: summary.bytes,
    });
    expect(summary.bytes).toBeGreaterThan(PDF.length * 2);

    const response = await download(site.property);
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toBe('application/zip');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="Depot-North-East-files.zip"',
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const entries = await archived(response);
    const day = front.createdAt.slice(0, 10);
    expect(entries.map((entry) => entry.name)).toEqual([
      `Closet/Rack A/Core switch/Rack front ${day}.jpg`,
      `Closet/Rack A/Core switch/Rack front ${day} (2).jpg`,
      `closet (2)/Photo ${day}.jpg`,
      'Handover final.pdf',
      'Closet/Rack A/Core switch/manual.pdf',
      'Contents.csv',
    ]);
    // The bytes are the stored ones, and the archived photo is not among them.
    expect(new TextDecoder().decode(entries[3]?.data)).toBe(new TextDecoder().decode(PDF));
    expect(entries.some((entry) => entry.name.includes('Archived'))).toBe(false);
    const contents = zipEntryText(entries, 'Contents.csv') ?? '';
    expect(contents).toContain(
      `Closet/Rack A/Core switch/Rack front ${day}.jpg,Photo,Closet › Rack A › Core switch,Rack front,`,
    );
    expect(contents).toContain('Handover final.pdf,File,Depot: North/East,Handover,');
    expect(contents).not.toContain('Missing');

    // The download is an export, in the audit log.
    const { events } = await api<AuditList>('/api/audit?action=export_downloaded');
    expect(events[0]?.detail).toMatch(/^Photos and files of Depot: North\/East: 5 files, /u);
  });

  it('counts one file as one file in the audit log', async () => {
    const single = await createSite(api, { client: 'Zip Single Co', property: 'Kiosk' });
    await photo(`/api/rooms/${single.room}/photos`, 'Only');
    const response = await download(single.property);
    expect(response.status).toBe(HTTP_STATUS.OK);
    // Read to the end, so the stream is not left open behind the test.
    await response.arrayBuffer();
    const { events } = await api<AuditList>('/api/audit?action=export_downloaded');
    expect(events[0]?.detail).toMatch(/^Photos and files of Kiosk: 1 file, /u);
  });

  it('lists a file whose bytes are gone as missing, and leaves it out of the zip', async () => {
    const own = await createSite(api, { client: 'Zip Missing Co', property: 'Annex' });
    await photo(`/api/rooms/${own.room}/photos`, 'Kept');
    const lost = await file(`/api/rooms/${own.room}/attachments`, 'lost.pdf', '');
    const row = await env.DB.prepare('SELECT r2_key FROM attachments WHERE id = ?1')
      .bind(lost.id)
      .first<{ r2_key: string }>();
    await env.PHOTOS.delete(row?.r2_key ?? '');
    const entries = await archived(await download(own.property));
    expect(entries.map((entry) => entry.name.split('/').at(-1))).toEqual([
      expect.stringMatching(/^Kept \d{4}-\d{2}-\d{2}\.jpg$/u),
      'Contents.csv',
    ]);
    expect(zipEntryText(entries, 'Contents.csv')).toContain('Closet/lost.pdf,File,Closet,,');
    expect(zipEntryText(entries, 'Contents.csv')).toContain('Missing from storage; not in the zip');
  });

  it('refuses a property past the ceiling with its figures, and one with nothing to download', async () => {
    const big = await createSite(api, { client: 'Zip Big Co', property: 'Hangar' });
    const stored = await photo(`/api/rooms/${big.room}/photos`, 'Huge');
    // The recorded size is what the ceiling is checked against, before any byte is read.
    await env.DB.prepare('UPDATE photos SET size_bytes = ?2 WHERE id = ?1')
      .bind(stored.id, FILES_ZIP_MAX_BYTES + 1)
      .run();
    const refused = await download(big.property);
    expect(refused.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(await refused.json()).toMatchObject({
      error: 'payload_too_large',
      message: expect.stringMatching(
        /^Hangar has 1 photo or file \(.+ GB\); one zip carries at most 5000/u,
      ),
    });
    const empty = await createSite(api, { client: 'Zip Empty Co', property: 'Shed' });
    const nothing = await download(empty.property);
    expect(nothing.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await api<PropertyFiles>(`/api/properties/${empty.property}/files`)).toEqual({
      photos: 0,
      files: 0,
      bytes: 0,
    });
  });

  it('answers 401 without a session and 404 to an account limited to another client', async () => {
    const anonymous = await call(`/api/properties/${site.property}/files.zip`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const own = await createSite(api, { client: 'Zip Scoped Co', property: 'Mine' });
    await photo(`/api/rooms/${own.room}/photos`, 'Mine');
    const account = await addAccount(api, 'zipscoped', SCOPED_PASSWORD, 'user');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(account.id, own.client)
      .run();
    const scopedCookie = await signInAs('zipscoped', SCOPED_PASSWORD);
    const theirs = await download(site.property, scopedCookie);
    expect(theirs.status).toBe(HTTP_STATUS.NOT_FOUND);
    const mine = await download(own.property, scopedCookie);
    expect(mine.status).toBe(HTTP_STATUS.OK);
    expect(await archived(mine)).toHaveLength(2);
  });
});
