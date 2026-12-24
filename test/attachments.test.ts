// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TITLE_MAX_LENGTH,
  ATTACHMENT_UPLOADS_PER_HOUR,
  AUDIO_MAX_BYTES,
  HTTP_STATUS,
  VIDEO_MAX_BYTES,
  DEFAULT_ORGANIZATION_ID,
} from '../shared/constants.ts';
import { recordAttempt } from '../worker/db/login-attempts.ts';
import { nowSeconds } from '../worker/db/time.ts';
import {
  type ApiClient,
  apiClient,
  call,
  login,
  objectKeys,
  ORGANIZATION_FOLDER,
} from './helpers.ts';
import { isoMediaHeader, jpegHeader, pngHeader, wavHeader } from './images.ts';
import {
  attachmentForm,
  createSite,
  createUserSession,
  DEVICE,
  nodeHistory,
  photoForm,
  type Site,
} from './site.ts';
import type { Attachment } from '../shared/schemas/attachment.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Photo } from '../shared/schemas/photo.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';
import type { ExportBody } from '../worker/db/export.ts';

// Files on a node against the real Worker with the local D1 and R2: upload
// of each accepted kind of file, the refusals (too large, not a kind the
// app stores), listing, the bytes behind the session, title and kind
// edits, archive with a reason, restore, delete for good (managers,
// archived files only), the cascade that archives a node's files with the
// node, the history and export rows, search, and the hourly quota.

const USER_PASSWORD = 'attach-phrase-one-1';
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const TEXT = new TextEncoder().encode('port 1: uplink\nport 2: AP lobby\n');
const CSV = new TextEncoder().encode('port,label\n1,uplink\n');
const JSON_TEXT = new TextEncoder().encode('{"hostname":"core-sw"}');
const BINARY = Uint8Array.from([0x00, 0xff, 0xfe, 0x80, 0x01]);
const HTML = new TextEncoder().encode('<!doctype html><script>alert(1)</script>');
/** A memo's leading bytes; enough for the sniffing and no more. */
const MP4 = isoMediaHeader('isom');
const WAV = wavHeader();

let cookie = '';
let api: ApiClient;
let site: Site;
let dropId = '';
let userCookie = '';

async function upload(
  path: string,
  body: FormData,
  expected: number = HTTP_STATUS.CREATED,
): Promise<Attachment> {
  const reply = await api<{ attachment: Attachment }>(path, { method: 'POST', body }, expected);
  return reply.attachment;
}

async function archive(id: string, reason: string, expected: number = HTTP_STATUS.OK) {
  return await api<{ attachment: Attachment }>(
    `/api/attachments/${id}/archive`,
    { method: 'POST', json: { reason } },
    expected,
  );
}

async function listed(path: string): Promise<string[]> {
  const { attachments } = await api<{ attachments: Attachment[] }>(path);
  return attachments.map((entry) => entry.id);
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Files Co', item: 'Core switch' });
  const { drop } = await api<{ drop: CableDrop }>(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-01',
        lengthValue: 45,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: null,
      },
    },
    HTTP_STATUS.CREATED,
  );
  dropId = drop.id;
  userCookie = await createUserSession(api, 'filer', USER_PASSWORD);
});

describe('file upload', () => {
  it('stores a PDF under a key the client never sees, with who added it and when', async () => {
    const before = Date.now();
    const attachment = await upload(
      `/api/items/${site.item}/attachments`,
      attachmentForm(PDF, 'Switch manual.pdf', 'manual', '  Core switch manual  '),
    );
    expect(attachment).toMatchObject({
      nodeType: 'item',
      nodeId: site.item,
      kind: 'manual',
      title: 'Core switch manual',
      filename: 'Switch manual.pdf',
      contentType: 'application/pdf',
      sizeBytes: PDF.byteLength,
      username: 'tester',
      displayName: '',
      archivedAt: null,
      archivedBy: null,
      archivedByUsername: '',
      archiveReason: '',
      nodeName: '',
      path: [],
    });
    expect(attachment.userId).not.toBeNull();
    expect(Date.parse(attachment.createdAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(JSON.stringify(attachment)).not.toContain('r2Key');
    expect(await objectKeys(`attachments/item/${site.item}/${attachment.id}`)).toEqual([
      `attachments/item/${site.item}/${attachment.id}.pdf`,
    ]);
    expect(await listed(`/api/items/${site.item}/attachments`)).toContain(attachment.id);
    expect(await nodeHistory(api, 'items', site.item)).toContain(
      'attachment_added: Manual added (Core switch manual)',
    );
  });

  it('accepts each kind of file by its bytes or its extension, never by the declared type', async () => {
    const cases: readonly [Uint8Array, string, string, string][] = [
      [jpegHeader(320, 240), 'jack.heic', 'image/jpeg', 'jpg'],
      [pngHeader(4, 4), 'faceplate', 'image/png', 'png'],
      [TEXT, 'ports.txt', 'text/plain', 'txt'],
      [TEXT, 'switch.log', 'text/plain', 'log'],
      [CSV, 'ports.csv', 'text/csv', 'csv'],
      [JSON_TEXT, 'backup.json', 'application/json', 'json'],
      [BINARY, 'D-01.flw', 'application/octet-stream', 'flw'],
      [TEXT, 'running.cfg', 'application/octet-stream', 'cfg'],
      [BINARY, 'router.conf', 'application/octet-stream', 'conf'],
    ];
    for (const [bytes, filename, contentType, extension] of cases) {
      const attachment = await upload(
        `/api/drops/${dropId}/attachments`,
        attachmentForm(bytes, filename, 'test', undefined, 'text/html'),
      );
      expect([attachment.filename, attachment.contentType]).toEqual([filename, contentType]);
      expect(await objectKeys(`attachments/drop/${dropId}/${attachment.id}`)).toEqual([
        `attachments/drop/${dropId}/${attachment.id}.${extension}`,
      ]);
    }
  });

  it('refuses an oversized file with 413 and anything it does not store with 415', async () => {
    const huge = new Uint8Array(ATTACHMENT_MAX_BYTES + 1);
    huge.set(PDF);
    const tooLarge = await call(`/api/rooms/${site.room}/attachments`, {
      method: 'POST',
      body: attachmentForm(huge, 'huge.pdf', 'manual'),
      cookie,
    });
    expect(tooLarge.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(await tooLarge.json()).toMatchObject({ error: API_ERROR.PAYLOAD_TOO_LARGE });

    for (const [bytes, filename] of [
      [HTML, 'page.html'],
      [HTML, 'page.svg'],
      [HTML, 'fake.pdf'],
      [BINARY, 'notes.txt'],
      [BINARY, 'firmware.bin'],
    ] as const) {
      const refused = await call(`/api/rooms/${site.room}/attachments`, {
        method: 'POST',
        body: attachmentForm(bytes, filename, 'other'),
        cookie,
      });
      expect([filename, refused.status]).toEqual([filename, HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE]);
      expect(await refused.json()).toMatchObject({ error: API_ERROR.UNSUPPORTED_MEDIA_TYPE });
    }
    expect(await objectKeys(`attachments/room/${site.room}/`)).toEqual([]);
  });

  it('rejects a missing file, a bad kind, a long title, a non-multipart body, and an unknown node', async () => {
    const noFile = await call(`/api/rooms/${site.room}/attachments`, {
      method: 'POST',
      body: attachmentForm(null, 'x', 'manual'),
      cookie,
    });
    expect(noFile.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await noFile.json()).toMatchObject({ message: 'The file is missing' });
    await upload(
      `/api/rooms/${site.room}/attachments`,
      attachmentForm(PDF, 'a.pdf', 'photo'),
      HTTP_STATUS.BAD_REQUEST,
    );
    await upload(
      `/api/rooms/${site.room}/attachments`,
      attachmentForm(PDF, 'a.pdf'),
      HTTP_STATUS.BAD_REQUEST,
    );
    await upload(
      `/api/rooms/${site.room}/attachments`,
      attachmentForm(PDF, 'a.pdf', 'manual', 'x'.repeat(ATTACHMENT_TITLE_MAX_LENGTH + 1)),
      HTTP_STATUS.BAD_REQUEST,
    );
    const json = await call(`/api/rooms/${site.room}/attachments`, {
      method: 'POST',
      json: { file: 'nope' },
      cookie,
    });
    expect(json.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const missing = await call(`/api/racks/${crypto.randomUUID()}/attachments`, {
      method: 'POST',
      body: attachmentForm(PDF, 'a.pdf', 'manual'),
      cookie,
    });
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await objectKeys(`attachments/room/${site.room}/`)).toEqual([]);
  });

  it('hangs a file off every kind of node, the client and a property included', async () => {
    for (const [segment, id] of [
      ['clients', site.client],
      ['properties', site.property],
      ['racks', site.rack],
    ] as const) {
      const attachment = await upload(
        `/api/${segment}/${id}/attachments`,
        attachmentForm(PDF, `${segment}.pdf`, 'plan'),
      );
      expect(attachment.nodeId).toBe(id);
      expect(await listed(`/api/${segment}/${id}/attachments`)).toEqual([attachment.id]);
    }
  });
});

describe('file bytes', () => {
  it('serves a PDF inline and a text file as a named download, privately, with an ETag', async () => {
    const pdf = await upload(
      `/api/items/${site.item}/attachments`,
      attachmentForm(PDF, 'manual.pdf', 'manual'),
    );
    const inline = await call(`/api/attachments/${pdf.id}/file`, { cookie });
    expect(inline.status).toBe(HTTP_STATUS.OK);
    expect(inline.headers.get('Content-Type')).toBe('application/pdf');
    expect(inline.headers.get('Content-Disposition')).toBe('inline; filename="manual.pdf"');
    expect(inline.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(inline.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await inline.arrayBuffer())).toEqual(PDF);

    const text = await upload(
      `/api/items/${site.item}/attachments`,
      attachmentForm(TEXT, 'Schéma réseau.txt', 'config'),
    );
    const download = await call(`/api/attachments/${text.id}/file`, { cookie });
    expect(download.headers.get('Content-Type')).toBe('text/plain');
    expect(download.headers.get('Content-Disposition')).toBe(
      `attachment; filename="Sch_ma r_seau.txt"; filename*=UTF-8''Sch%C3%A9ma%20r%C3%A9seau.txt`,
    );
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(TEXT);

    const etag = inline.headers.get('ETag');
    expect(etag).not.toBeNull();
    const again = await call(`/api/attachments/${pdf.id}/file`, {
      cookie,
      headers: { 'If-None-Match': etag ?? '' },
    });
    expect(again.status).toBe(HTTP_STATUS.NOT_MODIFIED);
  });

  it('requires the session for the bytes, and 404s an unknown file', async () => {
    const attachment = await upload(
      `/api/items/${site.item}/attachments`,
      attachmentForm(PDF, 'manual.pdf', 'manual'),
    );
    const anonymous = await call(`/api/attachments/${attachment.id}/file`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const unknown = await call(`/api/attachments/${crypto.randomUUID()}/file`, { cookie });
    expect(unknown.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

describe('video and audio memos', () => {
  it('stores a memo by its bytes, keeps its run time, and names it in the history', async () => {
    const video = await upload(
      `/api/items/${site.item}/attachments`,
      // The browser says it is a plain download; the bytes say it is a video.
      attachmentForm(MP4, 'riser.mp4', 'video', 'Riser walk-through', undefined, '42'),
    );
    expect(video).toMatchObject({
      kind: 'video',
      contentType: 'video/mp4',
      durationSeconds: 42,
      title: 'Riser walk-through',
    });
    expect(await objectKeys(`attachments/item/${site.item}/${video.id}`)).toEqual([
      `attachments/item/${site.item}/${video.id}.mp4`,
    ]);
    expect(await nodeHistory(api, 'items', site.item)).toContain(
      'attachment_added: Video memo added (Riser walk-through) · 0:42',
    );

    // An audio memo whose length the browser could not read is filed with
    // none rather than refused or given one.
    const audio = await upload(
      `/api/items/${site.item}/attachments`,
      attachmentForm(WAV, 'note.wav', 'audio', '', undefined, ''),
    );
    expect(audio).toMatchObject({ kind: 'audio', contentType: 'audio/wav', durationSeconds: null });

    // A memo is served inline, under the type its bytes are, so it plays in
    // the Files section rather than downloading.
    const played = await call(`/api/attachments/${video.id}/file`, { cookie });
    expect(played.headers.get('Content-Type')).toBe('video/mp4');
    expect(played.headers.get('Content-Disposition')).toBe('inline; filename="riser.mp4"');
    expect(played.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('refuses a kind its bytes do not support, both ways round', async () => {
    const asAudio = await call(`/api/items/${site.item}/attachments`, {
      cookie,
      method: 'POST',
      body: attachmentForm(MP4, 'riser.mp4', 'audio'),
    });
    expect(asAudio.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await asAudio.json()).toMatchObject({ message: expect.stringContaining('video memo') });

    const notMedia = await call(`/api/items/${site.item}/attachments`, {
      cookie,
      method: 'POST',
      body: attachmentForm(PDF, 'manual.pdf', 'video'),
    });
    expect(notMedia.status).toBe(HTTP_STATUS.BAD_REQUEST);

    // And a recording may not be filed as a plain file, which would cap and
    // list it as one.
    const asManual = await call(`/api/items/${site.item}/attachments`, {
      cookie,
      method: 'POST',
      body: attachmentForm(WAV, 'note.wav', 'manual'),
    });
    expect(asManual.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('caps a memo at its own kind’s ceiling, not the file one', async () => {
    // A "video" past the video ceiling is refused…
    const huge = new Uint8Array(VIDEO_MAX_BYTES + 1);
    huge.set(MP4);
    const refused = await call(`/api/items/${site.item}/attachments`, {
      cookie,
      method: 'POST',
      body: attachmentForm(huge, 'long.mp4', 'video'),
    });
    expect(refused.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);

    // …and one past the *audio* ceiling is refused as audio while the same
    // size would pass as video, which is what "per-kind cap" means.
    const overAudio = new Uint8Array(AUDIO_MAX_BYTES + 1);
    overAudio.set(WAV);
    const tooLoud = await call(`/api/items/${site.item}/attachments`, {
      cookie,
      method: 'POST',
      body: attachmentForm(overAudio, 'long.wav', 'audio'),
    });
    expect(tooLoud.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    const asVideo = new Uint8Array(AUDIO_MAX_BYTES + 1);
    asVideo.set(MP4);
    const accepted = await upload(
      `/api/items/${site.item}/attachments`,
      attachmentForm(asVideo, 'long.mp4', 'video'),
    );
    expect(accepted.sizeBytes).toBe(AUDIO_MAX_BYTES + 1);
  });

  it('refuses a run time that is not whole seconds', async () => {
    for (const duration of ['-1', '1.5', 'a while']) {
      const reply = await call(`/api/items/${site.item}/attachments`, {
        cookie,
        method: 'POST',
        body: attachmentForm(WAV, 'note.wav', 'audio', '', undefined, duration),
      });
      expect({ duration, status: reply.status }).toEqual({
        duration,
        status: HTTP_STATUS.BAD_REQUEST,
      });
    }
  });
});

describe('file title and kind', () => {
  it('changes either or both, recording the change, and refuses anything else', async () => {
    const attachment = await upload(
      `/api/racks/${site.rack}/attachments`,
      attachmentForm(PDF, 'rack.pdf', 'other'),
    );
    const { attachment: updated } = await api<{ attachment: Attachment }>(
      `/api/attachments/${attachment.id}`,
      { method: 'PATCH', json: { title: 'Elevation', kind: 'plan' } },
    );
    expect([updated.title, updated.kind, updated.filename]).toEqual([
      'Elevation',
      'plan',
      'rack.pdf',
    ]);
    const { attachment: titled } = await api<{ attachment: Attachment }>(
      `/api/attachments/${attachment.id}`,
      { method: 'PATCH', json: { title: 'Rack elevation' } },
    );
    expect([titled.title, titled.kind]).toEqual(['Rack elevation', 'plan']);
    expect(await nodeHistory(api, 'racks', site.rack)).toContain(
      'attachment_edited: File changed (Elevation): Title, Kind',
    );
    await api(
      `/api/attachments/${attachment.id}`,
      { method: 'PATCH', json: { filename: 'x.pdf' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `/api/attachments/${attachment.id}`,
      { method: 'PATCH', json: { kind: 'photo' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `/api/attachments/${crypto.randomUUID()}`,
      { method: 'PATCH', json: { title: 'gone' } },
      HTTP_STATUS.NOT_FOUND,
    );
  });
});

describe('file archive', () => {
  it('records who, when, why, and the node with its path; the file moves to the archived list', async () => {
    const own = await createSite(api, { client: 'Archive Files Co', room: 'Comms room' });
    const attachment = await upload(
      `/api/rooms/${own.room}/attachments`,
      attachmentForm(PDF, 'old-plan.pdf', 'plan', 'Old plan'),
    );
    const { attachment: archived } = await archive(attachment.id, '  Superseded in May  ');
    expect(archived).toMatchObject({
      id: attachment.id,
      archivedByUsername: 'tester',
      archiveReason: 'Superseded in May',
      nodeName: 'Comms room',
      path: [
        { type: 'client', id: own.client, name: 'Archive Files Co' },
        { type: 'property', id: own.property, name: 'Studio' },
        { type: 'room', id: own.room, name: 'Comms room' },
      ],
    });
    expect(archived.archivedBy).not.toBeNull();
    expect(await listed(`/api/rooms/${own.room}/attachments`)).toEqual([]);
    expect(await listed(`/api/rooms/${own.room}/attachments?archived=1`)).toEqual([attachment.id]);
    expect(await objectKeys(`attachments/room/${own.room}/${attachment.id}`)).toHaveLength(1);
    expect(await nodeHistory(api, 'rooms', own.room)).toContain(
      'attachment_archived: File archived (Old plan): Superseded in May',
    );
    // The report names current files only, never their bytes.
    await upload(`/api/rooms/${own.room}/attachments`, attachmentForm(PDF, 'new.pdf', 'plan'));
    const reply = await call(`/api/properties/${own.property}/report`, { cookie });
    const report = await reply.text();
    expect(report).toContain('new.pdf (Plan)');
    expect(report).not.toContain('Old plan');
    expect(report).not.toContain('/api/attachments');
    // The archived file still serves with the session.
    const file = await call(`/api/attachments/${attachment.id}/file`, { cookie });
    expect(file.status).toBe(HTTP_STATUS.OK);
    // Archiving twice, or without a reason, is refused.
    await archive(attachment.id, 'Again', HTTP_STATUS.CONFLICT);
    const second = await upload(
      `/api/rooms/${own.room}/attachments`,
      attachmentForm(TEXT, 'x.txt', 'other'),
    );
    await archive(second.id, ' '.repeat(3), HTTP_STATUS.BAD_REQUEST);
    expect(await listed(`/api/rooms/${own.room}/attachments`)).toContain(second.id);
    await archive(crypto.randomUUID(), 'Nothing there', HTTP_STATUS.NOT_FOUND);
  });

  it('restores an archived file while its node exists, and refuses once it is gone', async () => {
    const own = await createSite(api, { client: 'Restore Files Co' });
    const attachment = await upload(
      `/api/racks/${own.rack}/attachments`,
      attachmentForm(PDF, 'front.pdf', 'plan', 'Front'),
    );
    await api(
      `/api/attachments/${attachment.id}/restore`,
      { method: 'POST' },
      HTTP_STATUS.CONFLICT,
    );
    await archive(attachment.id, 'Mistake');
    const { attachment: restored } = await api<{ attachment: Attachment }>(
      `/api/attachments/${attachment.id}/restore`,
      { method: 'POST' },
    );
    expect(restored).toMatchObject({
      archivedAt: null,
      archivedBy: null,
      archivedByUsername: '',
      archiveReason: '',
      nodeName: '',
      path: [],
    });
    expect(await listed(`/api/racks/${own.rack}/attachments`)).toEqual([attachment.id]);
    expect(await nodeHistory(api, 'racks', own.rack)).toContain(
      'attachment_restored: File restored (Front)',
    );
    await api(`/api/racks/${own.rack}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const gone = await call(`/api/attachments/${attachment.id}/restore`, {
      method: 'POST',
      cookie,
    });
    expect(gone.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await gone.json()).toMatchObject({ error: API_ERROR.CONFLICT });
  });

  it('deletes for good only an archived file, and only for a manager', async () => {
    const attachment = await upload(
      `/api/rooms/${site.room}/attachments`,
      attachmentForm(PDF, 'gone.pdf', 'other'),
    );
    const current = await call(`/api/attachments/${attachment.id}`, { method: 'DELETE', cookie });
    expect(current.status).toBe(HTTP_STATUS.CONFLICT);
    await archive(attachment.id, 'Wrong file');
    const asUser = await call(`/api/attachments/${attachment.id}`, {
      method: 'DELETE',
      cookie: userCookie,
    });
    expect(asUser.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await objectKeys(`attachments/room/${site.room}/${attachment.id}`)).toHaveLength(1);
    await api(`/api/attachments/${attachment.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`attachments/room/${site.room}/${attachment.id}`)).toEqual([]);
    expect(await listed(`/api/rooms/${site.room}/attachments?archived=1`)).not.toContain(
      attachment.id,
    );
    expect(await nodeHistory(api, 'rooms', site.room)).toContain(
      'attachment_removed: File deleted for good (gone.pdf)',
    );
    await api(`/api/attachments/${attachment.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('lets a user upload, archive, and restore, which needs no special role', async () => {
    const asUser = apiClient(userCookie);
    const { attachment } = await asUser<{ attachment: Attachment }>(
      `/api/rooms/${site.room}/attachments`,
      { method: 'POST', body: attachmentForm(PDF, 'mine.pdf', 'other') },
      HTTP_STATUS.CREATED,
    );
    expect(attachment.username).toBe('filer');
    const { attachment: archived } = await asUser<{ attachment: Attachment }>(
      `/api/attachments/${attachment.id}/archive`,
      { method: 'POST', json: { reason: 'Superseded' } },
    );
    expect(archived.archivedByUsername).toBe('filer');
    await asUser(`/api/attachments/${attachment.id}/restore`, { method: 'POST' });
    expect(await listed(`/api/rooms/${site.room}/attachments`)).toContain(attachment.id);
  });
});

/** One unplaced item with independently stored file, photo and note evidence. */
async function inventoryEvidence(
  propertyId: string,
  name: string,
): Promise<{ itemId: string; attachmentId: string; photoId: string }> {
  const { item } = await api<{
    item: { id: string; roomId: string | null; rackId: string | null };
  }>(
    `/api/properties/${propertyId}/items`,
    { method: 'POST', json: { ...DEVICE, name, type: 'switch', details: {} } },
    HTTP_STATUS.CREATED,
  );
  expect(item).toMatchObject({ roomId: null, rackId: null });
  const file = await upload(
    `/api/items/${item.id}/attachments`,
    attachmentForm(TEXT, 'inventory.txt', 'config', 'Inventory file', 'text/plain'),
  );
  const imageEdge = 64;
  const image = pngHeader(imageEdge, imageEdge);
  const { photo } = await api<{ photo: Photo }>(
    `/api/items/${item.id}/photos`,
    { method: 'POST', body: photoForm(image, image, 'Inventory photo', 'image/png') },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/items/${item.id}/notes`,
    { method: 'POST', json: { body: 'Inventory note' } },
    HTTP_STATUS.CREATED,
  );
  return { itemId: item.id, attachmentId: file.id, photoId: photo.id };
}

describe('cascade', () => {
  it('archives unplaced inventory media and deletes its notes while preserving other inventory', async () => {
    const retained = await createSite(api, { client: 'Unrelated inventory' });
    const survivor = await inventoryEvidence(retained.property, 'Surviving inventory');
    for (const scope of ['properties', 'clients'] as const) {
      const own = await createSite(api, { client: `Unplaced cascade ${scope}` });
      const target = await inventoryEvidence(own.property, `Unplaced ${scope}`);
      const protectedInventory = [survivor];
      if (scope === 'properties') {
        const { property: sibling } = await api<{ property: { id: string } }>(
          `/api/clients/${own.client}/properties`,
          {
            method: 'POST',
            json: {
              name: 'Sibling warehouse',
              addressLine1: '',
              addressLine2: '',
              city: '',
              region: '',
              postalCode: '',
            },
          },
          HTTP_STATUS.CREATED,
        );
        protectedInventory.push(await inventoryEvidence(sibling.id, 'Sibling inventory'));
      }
      const counts = await api<{ items: number; photos: number }>(
        `/api/${scope}/${scope === 'clients' ? own.client : own.property}/counts`,
      );
      const beforeKeys = await objectKeys(`attachments/item/${target.itemId}/`);
      await api(
        `/api/${scope}/${scope === 'clients' ? own.client : own.property}`,
        { method: 'DELETE' },
        HTTP_STATUS.NO_CONTENT,
      );
      for (const [table, id] of [
        ['photos', target.photoId],
        ['attachments', target.attachmentId],
      ] as const) {
        const row = await env.DB.prepare(
          `SELECT archived_at, node_name, path FROM ${table} WHERE id = ?1`,
        )
          .bind(id)
          .first<{ archived_at: string | null; node_name: string; path: string }>();
        expect(row?.archived_at, `${table} must archive unplaced inventory`).not.toBeNull();
        expect(row?.node_name).toBe(`Unplaced ${scope}`);
        expect(JSON.parse(row?.path ?? '[]')).toEqual(
          expect.arrayContaining([expect.objectContaining({ type: 'item', id: target.itemId })]),
        );
      }
      expect(counts).toMatchObject({ items: 2, photos: 1 });
      const notes = await env.DB.prepare('SELECT count(*) AS n FROM notes WHERE node_id = ?1')
        .bind(target.itemId)
        .first<{ n: number }>();
      expect(notes?.n).toBe(0);
      expect(await objectKeys(`attachments/item/${target.itemId}/`)).toEqual(beforeKeys);
      for (const kept of protectedInventory) {
        const survivingFile = await env.DB.prepare(
          'SELECT archived_at FROM attachments WHERE id = ?1',
        )
          .bind(kept.attachmentId)
          .first<{ archived_at: string | null }>();
        const survivingPhoto = await env.DB.prepare('SELECT archived_at FROM photos WHERE id = ?1')
          .bind(kept.photoId)
          .first<{ archived_at: string | null }>();
        expect(survivingFile).toEqual({ archived_at: null });
        expect(survivingPhoto).toEqual({ archived_at: null });
        const survivingNotes = await api<{ notes: { body: string }[] }>(
          `/api/items/${kept.itemId}/notes`,
        );
        expect(survivingNotes.notes.map((note) => note.body)).toEqual(['Inventory note']);
      }
    }
  });

  it('archives the files beneath a deleted node, bytes kept, with the node’s name and path', async () => {
    const own = await createSite(api, { client: 'Cascade Files Co', item: 'Edge switch' });
    const itemFile = await upload(
      `/api/items/${own.item}/attachments`,
      attachmentForm(PDF, 'edge.pdf', 'manual'),
    );
    const rackFile = await upload(
      `/api/racks/${own.rack}/attachments`,
      attachmentForm(PDF, 'rack.pdf', 'plan'),
    );
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${own.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-09',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const dropFile = await upload(
      `/api/drops/${drop.id}/attachments`,
      attachmentForm(BINARY, 'D-09.flw', 'test'),
    );

    await api(`/api/items/${own.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`attachments/item/${own.item}/`)).toHaveLength(1);
    const item = await env.DB.prepare(
      'SELECT archived_by_username, archive_reason, node_name, path FROM attachments WHERE id = ?1',
    )
      .bind(itemFile.id)
      .first<{
        archived_by_username: string;
        archive_reason: string;
        node_name: string;
        path: string;
      }>();
    expect(item).toMatchObject({
      archived_by_username: 'tester',
      archive_reason: 'Device "Edge switch" deleted',
      node_name: 'Edge switch',
    });
    expect(JSON.parse(item?.path ?? '[]')).toMatchObject([
      { type: 'client', id: own.client },
      { type: 'property', id: own.property },
      { type: 'room', id: own.room },
      { type: 'rack', id: own.rack },
      { type: 'item', id: own.item, name: 'Edge switch' },
    ]);

    // A drop's own delete archives its files too, in the same batch.
    await api(`/api/drops/${drop.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const dropRow = await env.DB.prepare(
      'SELECT archive_reason, node_name FROM attachments WHERE id = ?1',
    )
      .bind(dropFile.id)
      .first<{ archive_reason: string; node_name: string }>();
    expect(dropRow).toEqual({ archive_reason: 'Cable run "D-09" deleted', node_name: 'D-09' });
    expect(await objectKeys(`attachments/drop/${drop.id}/`)).toHaveLength(1);

    // The room takes the rack's file with it; an unknown rack has no list.
    await api(`/api/rooms/${own.room}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/racks/${own.rack}/attachments`, {}, HTTP_STATUS.NOT_FOUND);
    const rack = await env.DB.prepare('SELECT archive_reason FROM attachments WHERE id = ?1')
      .bind(rackFile.id)
      .first<{ archive_reason: string }>();
    expect(rack).toEqual({ archive_reason: 'Room "Closet" deleted' });
  });
});

describe('files elsewhere', () => {
  it('appear in the export as rows with their keys, never bytes', async () => {
    const attachment = await upload(
      `/api/items/${site.item}/attachments`,
      attachmentForm(PDF, 'exported.pdf', 'invoice', 'Invoice 42'),
    );
    const body = await api<ExportBody>('/api/export');
    const row = body.tables.attachments.find((entry) => entry['id'] === attachment.id);
    expect(row).toEqual({
      id: attachment.id,
      nodeType: 'item',
      nodeId: site.item,
      kind: 'invoice',
      title: 'Invoice 42',
      filename: 'exported.pdf',
      r2Key: `${ORGANIZATION_FOLDER}attachments/item/${site.item}/${attachment.id}.pdf`,
      contentType: 'application/pdf',
      sizeBytes: PDF.byteLength,
      // An invoice is not a memo, so it carries no run time — and the export
      // says so rather than leaving the column out.
      durationSeconds: null,
      // An invoice replaces no plan revision, and the export says so.
      supersedesAttachmentId: null,
      userId: attachment.userId,
      username: 'tester',
      displayName: '',
      nodeName: '',
      path: [],
      archivedAt: null,
      archivedBy: null,
      archivedByUsername: '',
      archiveReason: '',
      createdAt: attachment.createdAt,
    });
    expect(JSON.stringify(body)).not.toContain('%PDF');
  });

  it('are found by title or file name, naming the node, current ones only', async () => {
    const own = await createSite(api, { client: 'Search Files Co', item: 'Lobby switch' });
    const attachment = await upload(
      `/api/items/${own.item}/attachments`,
      attachmentForm(PDF, 'ubnt-usw-24-datasheet.pdf', 'manual', 'Datasheet'),
    );
    const byTitle = await api<SearchResponse>('/api/search?q=datasheet');
    expect(byTitle.results.map((hit) => [hit.type, hit.name, hit.matched])).toEqual([
      ['item', 'Lobby switch', 'File Datasheet'],
    ]);
    const byName = await api<SearchResponse>('/api/search?q=usw-24');
    expect(byName.results.map((hit) => hit.matched)).toEqual(['File ubnt-usw-24-datasheet.pdf']);
    await archive(attachment.id, 'Old model');
    const afterArchive = await api<SearchResponse>('/api/search?q=datasheet');
    expect(afterArchive.results).toEqual([]);
  });

  it('are refused past the hourly upload quota', async () => {
    const { userId } = await api<{ userId: string }>('/api/auth/session');
    const now = nowSeconds();
    for (let index = 0; index < ATTACHMENT_UPLOADS_PER_HOUR; index += 1) {
      await recordAttempt(
        env.DB,
        {
          kind: 'attachment_upload',
          ip: 'test',
          subject: userId,
          success: true,
          organizationId: DEFAULT_ORGANIZATION_ID,
        },
        now,
      );
    }
    const refused = await call(`/api/items/${site.item}/attachments`, {
      method: 'POST',
      body: attachmentForm(PDF, 'late.pdf', 'other'),
      cookie,
    });
    expect(refused.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(refused.headers.get('Retry-After')).toMatch(/^\d+$/u);
    expect(await refused.json()).toMatchObject({ error: API_ERROR.RATE_LIMITED });
    await env.DB.prepare("DELETE FROM login_attempts WHERE kind = 'attachment_upload'").run();
  });
});

/** Upload the sheet that replaces `id`, and read back the revision it became. */
async function revise(id: string, name: string): Promise<Attachment> {
  const { attachment } = await api<{ attachment: Attachment }>(
    `/api/attachments/${id}/revision`,
    { method: 'POST', body: attachmentForm(pngHeader(800, 600), name, 'plan') },
    HTTP_STATUS.CREATED,
  );
  return attachment;
}

// A plan image can be reissued. A revision is the same attachment row with one
// column saying which sheet it replaces; the head of the chain is the current
// plan, the pins carry over to it, and the sheets it replaced stay listed under
// it and still open.
describe('plan revisions', () => {
  let planSite: Site;

  beforeAll(async () => {
    planSite = await createSite(api, { client: 'Revisions Co', room: 'Plan room' });
  });

  async function uploadPlanImage(name: string): Promise<Attachment> {
    const { attachment } = await api<{ attachment: Attachment }>(
      `/api/rooms/${planSite.room}/attachments`,
      { method: 'POST', body: attachmentForm(pngHeader(800, 600), name, 'plan') },
      HTTP_STATUS.CREATED,
    );
    return attachment;
  }

  it('carries the pins over, lists only the current sheet, and keeps the old one openable', async () => {
    const sheetA = await uploadPlanImage('sheet-a.png');
    await api(
      `/api/attachments/${sheetA.id}/pins/rack/${planSite.rack}`,
      { method: 'PUT', json: { x: 0.25, y: 0.75 } },
      HTTP_STATUS.OK,
    );
    const sheetB = await revise(sheetA.id, 'sheet-b.png');
    expect(sheetB.supersedesAttachmentId).toBe(sheetA.id);

    // The pins are on the new sheet at the same place, and the old sheet keeps
    // the pins it had: nothing was moved off it.
    const carried = await api<{ pins: { nodeId: string; x: number; y: number }[] }>(
      `/api/attachments/${sheetB.id}/pins`,
    );
    expect(carried.pins).toHaveLength(1);
    expect(carried.pins[0]).toMatchObject({ nodeId: planSite.rack, x: 0.25, y: 0.75 });
    const older = await api<{ pins: unknown[] }>(`/api/attachments/${sheetA.id}/pins`);
    expect(older.pins).toHaveLength(1);

    // The room's file list shows the current sheet alone.
    const listed = await api<{ attachments: Attachment[] }>(
      `/api/rooms/${planSite.room}/attachments`,
    );
    const ids = listed.attachments.map((entry) => entry.id);
    expect(ids).toContain(sheetB.id);
    expect(ids).not.toContain(sheetA.id);

    // The sheet it replaced reads under it, newest first, and still opens.
    const revisions = await api<{ revisions: Attachment[] }>(
      `/api/attachments/${sheetB.id}/revisions`,
    );
    expect(revisions.revisions.map((entry) => entry.id)).toEqual([sheetA.id]);
    const bytes = await call(`/api/attachments/${sheetA.id}/file`, { cookie });
    expect(bytes.status).toBe(HTTP_STATUS.OK);

    // A third revision chains behind both, newest first.
    const sheetC = await revise(sheetB.id, 'sheet-c.png');
    const chain = await api<{ revisions: Attachment[] }>(`/api/attachments/${sheetC.id}/revisions`);
    expect(chain.revisions.map((entry) => entry.id)).toEqual([sheetB.id, sheetA.id]);
  });

  it('moves a floor’s underlay onto the new revision, so the drawing keeps its picture', async () => {
    const sheet = await uploadPlanImage('underlay-a.png');
    const { floor } = await api<{ floor: { id: string } }>(
      `/api/properties/${planSite.property}/floors`,
      { method: 'POST', json: {} },
      HTTP_STATUS.CREATED,
    );
    await api(
      `/api/floors/${floor.id}`,
      { method: 'PATCH', json: { underlayAttachmentId: sheet.id } },
      HTTP_STATUS.OK,
    );
    const next = await revise(sheet.id, 'underlay-b.png');
    const after = await api<{ floors: { id: string; underlayAttachmentId: string | null }[] }>(
      `/api/properties/${planSite.property}/floors`,
    );
    expect(after.floors.find((entry) => entry.id === floor.id)?.underlayAttachmentId).toBe(next.id);
  });

  it('refuses a revision of anything but the current plan', async () => {
    const manual = await api<{ attachment: Attachment }>(
      `/api/rooms/${planSite.room}/attachments`,
      { method: 'POST', body: attachmentForm(PDF, 'switch.pdf', 'manual') },
      HTTP_STATUS.CREATED,
    );
    const notAPlan = await call(`/api/attachments/${manual.attachment.id}/revision`, {
      method: 'POST',
      body: attachmentForm(pngHeader(800, 600), 'nope.png', 'plan'),
      cookie,
    });
    expect(notAPlan.status).toBe(HTTP_STATUS.BAD_REQUEST);

    // A sheet that has already been replaced cannot take another revision:
    // the new one would fork the chain and no single sheet would be current.
    const first = await uploadPlanImage('fork-a.png');
    await revise(first.id, 'fork-b.png');
    const forked = await call(`/api/attachments/${first.id}/revision`, {
      method: 'POST',
      body: attachmentForm(pngHeader(800, 600), 'fork-c.png', 'plan'),
      cookie,
    });
    expect(forked.status).toBe(HTTP_STATUS.CONFLICT);

    // And a revision of a plan is a plan: a PDF filed as the new sheet is refused.
    const current = await uploadPlanImage('kind-a.png');
    const wrongKind = await call(`/api/attachments/${current.id}/revision`, {
      method: 'POST',
      body: attachmentForm(PDF, 'sheet.pdf', 'manual'),
      cookie,
    });
    expect(wrongKind.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });
});
